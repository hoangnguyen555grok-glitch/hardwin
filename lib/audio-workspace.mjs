import { storeGeneratedAudio, cleanupExpiredGeneratedAudio } from "./tts-handoff.mjs";
import { loadKorvaTts, disposeKorvaTts } from "./korvatts-browser.mjs";

const MAX_TEXT_LENGTH = 5000;
const PIPER_MAX_TEXT_LENGTH = 500;
const AUDIO_API_BASE = "https://geed-audio-tts.geed-hardwin.workers.dev";
const TURNSTILE_SITE_KEY = "0x4AAAAAAGT9EV5DiOxVQMlW";
let turnstileScriptPromise = null;
const byId = id => document.getElementById(id);

let busy = false;
let activeAudioBlob = null;
let activeAudioUrl = null;
let activeFilename = "geed-phuong-linh.wav";
let activeVoiceLabel = "Phương Linh";
let engine = null;

function setStatus(message, state = "idle") {
  const status = byId("audioEngineStatus");
  if (!status) return;
  status.textContent = message;
  status.dataset.state = state;
  status.classList.toggle("connected", state === "success");
  status.classList.toggle("error", state === "error");
  status.classList.toggle("loading", state === "loading");
}

function updateTextCount() {
  const textarea = byId("audioSourceText");
  const count = byId("audioTextCount");
  if (!textarea || !count) return;
  const length = String(textarea.value || "").length;
  count.textContent = length.toLocaleString("vi-VN") + " / " + MAX_TEXT_LENGTH.toLocaleString("vi-VN");
}

function updateGenerateButton() {
  const text = String(byId("audioSourceText")?.value || "").trim();
  const button = byId("generateSpeech");
  const selected = byId("audioEngine")?.value || "local";
  const max = selected === "piper" ? PIPER_MAX_TEXT_LENGTH : MAX_TEXT_LENGTH;
  const labels = { local: "♫ Tạo giọng Phương Linh", edge: "♫ Tạo giọng cũ Edge TTS", piper: "♫ Tạo giọng dự phòng Piper" };
  if (button) {
    button.disabled = busy || text.length < 3 || text.length > max;
    if (!busy) button.textContent = labels[selected] || labels.local;
  }
  const edgeSettings = byId("edgeVoiceSettings");
  if (edgeSettings) edgeSettings.hidden = selected !== "edge";
  const localSettings = byId("localVoiceSettings");
  if (localSettings) localSettings.hidden = selected !== "local";
  const note = byId("audioProviderNote");
  if (note) note.textContent = selected === "edge"
    ? "Edge TTS dùng giọng Hoài My/Nam Minh."
    : selected === "piper"
      ? "Piper tối đa 500 ký tự/lượt."
      : "Phương Linh chạy trên thiết bị.";
}

function setBusy(value, label = "") {
  busy = value;
  const generate = byId("generateSpeech");
  if (generate && value) generate.textContent = label || "Đang tạo giọng nói…";
  const send = byId("sendAudioToEditor");
  if (send) send.disabled = value || !activeAudioBlob;
  const clear = byId("clearAudioText");
  if (clear) clear.disabled = value;
  updateGenerateButton();
}

function audioFilename(blob) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const extension = blob?.type === "audio/wav" || blob?.type === "audio/wave" ? "wav" : "mp3";
  return "geed-voice-" + stamp + "." + extension;
}

function showGeneratedAudio(blob, voiceLabel = "Phương Linh") {
  if (!(blob instanceof Blob) || !blob.size || !blob.type.startsWith("audio/")) {
    throw new Error("Mô hình không trả về file âm thanh hợp lệ.");
  }
  if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl);
  activeAudioBlob = blob;
  activeVoiceLabel = voiceLabel;
  activeFilename = audioFilename(blob);
  activeAudioUrl = URL.createObjectURL(blob);
  const player = byId("generatedAudioPlayer");
  if (player) { player.pause(); player.src = activeAudioUrl; player.load(); }
  if (byId("audioResult")) byId("audioResult").hidden = false;
  const isWav = blob.type === "audio/wav" || blob.type === "audio/wave";
  if (byId("audioResultFormat")) byId("audioResultFormat").textContent = isWav ? "WAV" : "MP3";
  if (byId("sendAudioToEditor")) byId("sendAudioToEditor").disabled = false;
  const sizeMb = (blob.size / 1024 / 1024).toFixed(2);
  setStatus("Đã tạo âm thanh " + activeVoiceLabel + " · " + sizeMb + " MB.", "success");
}

async function generateRemoteSpeech(provider) {
  if (busy) return;
  const text = String(byId("audioSourceText")?.value || "").trim();
  const max = provider === "ttsdotai" ? PIPER_MAX_TEXT_LENGTH : MAX_TEXT_LENGTH;
  if (text.length < 3 || text.length > max) {
    setStatus("Độ dài văn bản không hợp lệ.", "error");
    return;
  }
  const voice = provider === "edge" ? String(byId("audioVoice")?.value || "vi-VN-HoaiMyNeural") : "vi_VN-vivos-x_low";
  const label = provider === "edge" ? "Edge TTS" : "Piper VIVOS";
  setBusy(true, "Đang tạo " + label + "…");
  try {
    const token = await getTurnstileToken();
    const response = await fetch(AUDIO_API_BASE + "/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Turnstile-Token": token },
      body: JSON.stringify({ provider, text, voice, speed: Number(byId("audioSpeed")?.value || 1) }),
      cache: "no-store"
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || label + " HTTP " + response.status);
    }
    const blob = await response.blob();
    showGeneratedAudio(blob, label);
  } catch (error) {
    setStatus(error?.message || "Không tạo được âm thanh.", "error");
  } finally { setBusy(false); }
}

async function generateSpeech() {
  if (busy) return;
  const selectedEngine = byId("audioEngine")?.value || "local";
  if (selectedEngine === "edge") return generateRemoteSpeech("edge");
  if (selectedEngine === "piper") return generateRemoteSpeech("ttsdotai");
  const text = String(byId("audioSourceText")?.value || "").trim();
  if (text.length < 3 || text.length > MAX_TEXT_LENGTH) {
    setStatus("Văn bản cần 3–5000 ký tự.", "error");
    return;
  }
  setBusy(true, "Đang tạo giọng…");
  try {
    engine = await loadKorvaTts(progress => {
      if (progress?.message) setStatus(progress.message, "loading");
    });
    const blob = await engine.synthesize(text, {
      speed: Number(byId("audioSpeed")?.value || 1.05),
      steps: Number(byId("audioQuality")?.value || 8)
    });
    showGeneratedAudio(blob);
  } catch (error) {
    setStatus(error?.message || "Không thể tạo giọng nói.", "error");
  } finally { setBusy(false); }
}

function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!turnstileScriptPromise) {
    turnstileScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.onload = () => window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile load failed"));
      script.onerror = () => { turnstileScriptPromise = null; reject(new Error("Turnstile network error")); };
      document.head.appendChild(script);
    });
  }
  return turnstileScriptPromise;
}

async function getTurnstileToken() {
  const turnstile = await loadTurnstile();
  const overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.7)";
  const panel = document.createElement("div");
  panel.style.cssText = "background:#fff;padding:20px;border-radius:12px;max-width:360px";
  panel.innerHTML = "<div style='font-weight:700;margin-bottom:8px'>Xác minh để tạo giọng</div>";
  const container = document.createElement("div");
  panel.appendChild(container);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);
  let widgetId = null;
  try {
    return await new Promise((resolve, reject) => {
      widgetId = turnstile.render(container, {
        sitekey: TURNSTILE_SITE_KEY,
        callback: token => resolve(token),
        action: "tts",
        "error-callback": () => reject(new Error("Xác minh thất bại")),
        "expired-callback": () => reject(new Error("Mã hết hạn"))
      });
    });
  } finally {
    if (widgetId !== null) turnstile.remove(widgetId);
    overlay.remove();
  }
}

async function sendAudioToEditor() {
  if (!activeAudioBlob || busy) return;
  const button = byId("sendAudioToEditor");
  if (button) {
    button.disabled = true;
    button.textContent = "Đang chuyển âm thanh…";
  }
  try {
    const transferId = await storeGeneratedAudio(activeAudioBlob, activeFilename);
    sessionStorage.setItem("geedTtsAudioHandoff", transferId);
    if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
    activeAudioBlob = null;
    if (window.parent && window.parent !== window) {
      try {
        window.parent.postMessage({ type: "geed-tts-audio-handoff", transferId }, window.location.origin);
        return;
      } catch (_) {}
    }
    (window.top || window).location.assign("/?audioHandoff=1");
  } catch (error) {
    setStatus(error?.message || "Không thể chuyển âm thanh sang Edit.", "error");
    if (button) {
      button.disabled = false;
      button.textContent = "Đưa vào Edit →";
    }
  }
}

function showHub() {
  byId("voiceWorkspace").hidden = true;
  byId("musicWorkspace").hidden = true;
  byId("audioHub").hidden = false;
}
function showVoiceWorkspace() {
  byId("audioHub").hidden = true;
  byId("musicWorkspace").hidden = true;
  byId("voiceWorkspace").hidden = false;
  updateGenerateButton();
}
function showMusicWorkspace() {
  byId("audioHub").hidden = true;
  byId("voiceWorkspace").hidden = true;
  byId("musicWorkspace").hidden = false;
}

function initAudioWorkspace() {
  if (!byId("audioHub")) return;
  byId("audioSourceText").maxLength = MAX_TEXT_LENGTH;
  updateTextCount();
  updateGenerateButton();
  cleanupExpiredGeneratedAudio().catch(() => {});
  byId("openVoiceWorkspace")?.addEventListener("click", showVoiceWorkspace);
  byId("openMusicWorkspace")?.addEventListener("click", showMusicWorkspace);
  byId("backToAudioHubFromVoice")?.addEventListener("click", showHub);
  byId("backToAudioHub")?.addEventListener("click", showHub);
  byId("generateSpeech")?.addEventListener("click", generateSpeech);
  byId("sendAudioToEditor")?.addEventListener("click", sendAudioToEditor);
  byId("audioEngine")?.addEventListener("change", updateGenerateButton);
  byId("audioSourceText")?.addEventListener("input", () => { updateTextCount(); updateGenerateButton(); });
  byId("clearAudioText")?.addEventListener("click", () => {
    byId("audioSourceText").value = "";
    updateTextCount();
    updateGenerateButton();
  });
  if (new URLSearchParams(window.location.search).get("section") === "voice") showVoiceWorkspace();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initAudioWorkspace, { once: true });
  else initAudioWorkspace();
}
