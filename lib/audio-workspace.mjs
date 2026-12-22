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
  const labels = {
    local: "♫ Tạo giọng Phương Linh",
    edge: "♫ Tạo giọng cũ Edge TTS",
    piper: "♫ Tạo giọng dự phòng Piper"
  };
  if (button) {
    button.disabled = busy || text.length < 3 || text.length > max;
    if (!busy) button.textContent = labels[selected] || labels.local;
  }
  const edgeSettings = byId("edgeVoiceSettings");
  if (edgeSettings) edgeSettings.hidden = selected !== "edge";
  const localSettings = byId("localVoiceSettings");
  if (localSettings) localSettings.hidden = selected !== "local";
  const note = byId("audioProviderNote");
  if (note) {
    note.textContent = selected === "edge"
      ? "Hoài My / Nam Minh cần Cloudflare. Lỗi xác minh → tự chuyển Phương Linh. Nên mở /audio.html trực tiếp, tắt chặn quảng cáo."
      : selected === "piper"
        ? "Piper ≤500 ký tự + Cloudflare. Lỗi → tự chuyển Phương Linh trên máy."
        : "Phương Linh chạy trên máy — không cần Cloudflare, ổn định nhất.";
  }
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
  if (player) {
    player.pause();
    player.src = activeAudioUrl;
    player.load();
  }
  if (byId("audioResult")) byId("audioResult").hidden = false;
  const isWav = blob.type === "audio/wav" || blob.type === "audio/wave";
  if (byId("audioResultFormat")) byId("audioResultFormat").textContent = isWav ? "WAV" : "MP3";
  if (byId("sendAudioToEditor")) byId("sendAudioToEditor").disabled = false;
  const sizeMb = (blob.size / 1024 / 1024).toFixed(2);
  setStatus("Đã tạo âm thanh " + activeVoiceLabel + " · " + sizeMb + " MB (chỉ trong trình duyệt).", "success");
}

async function synthesizeLocal(text) {
  engine = await loadKorvaTts(progress => {
    if (progress?.message) setStatus(progress.message + " · Phương Linh.", "loading");
  });
  const blob = await engine.synthesize(text, {
    speed: Number(byId("audioSpeed")?.value || 1.05),
    steps: Number(byId("audioQuality")?.value || 8),
    onProgress: progress => {
      if (progress?.message) setStatus(progress.message + " · Phương Linh.", "loading");
    }
  });
  return blob;
}

async function fallbackToLocalVoice(text, reason) {
  setStatus((reason || "Cloud TTS lỗi") + " · Đang tạo Phương Linh trên máy (không cần Cloudflare)…", "loading");
  try {
    const blob = await synthesizeLocal(text);
    showGeneratedAudio(blob, "Phương Linh (dự phòng khi cloud lỗi)");
  } catch (error) {
    setStatus((reason ? reason + " · " : "") + (error?.message || "Không tạo được giọng dự phòng."), "error");
  }
}

function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!turnstileScriptPromise) {
    turnstileScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.onload = () => window.turnstile
        ? resolve(window.turnstile)
        : reject(new Error("Không tải được Cloudflare Turnstile."));
      script.onerror = () => {
        turnstileScriptPromise = null;
        reject(new Error("Không kết nối được dịch vụ xác minh bảo mật."));
      };
      document.head.appendChild(script);
    });
  }
  return turnstileScriptPromise;
}

async function getTurnstileToken() {
  const turnstile = await loadTurnstile();
  const overlay = document.createElement("div");
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(10,16,30,.72);";
  const panel = document.createElement("div");
  panel.style.cssText = "box-sizing:border-box;width:min(100%,360px);padding:22px;border-radius:16px;background:#fff;color:#172033;box-shadow:0 18px 60px rgba(0,0,0,.28);font:14px/1.5 system-ui,sans-serif;";
  const heading = document.createElement("div");
  heading.textContent = "Xác minh để tạo giọng cloud";
  heading.style.cssText = "font-size:17px;font-weight:700;margin-bottom:6px;";
  const description = document.createElement("p");
  description.textContent = "Hoàn thành Cloudflare bên dưới. Nếu lỗi: tắt chặn quảng cáo hoặc chọn giọng Phương Linh.";
  description.style.cssText = "margin:0 0 16px;color:#526078;";
  const container = document.createElement("div");
  container.style.cssText = "display:flex;justify-content:center;min-height:70px;width:100%;";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "Hủy · dùng Phương Linh";
  cancel.style.cssText = "display:block;margin:14px 0 0 auto;padding:9px 18px;border:1px solid #cbd5e1;border-radius:9px;background:#fff;color:#334155;font:inherit;cursor:pointer;";
  panel.append(heading, description, container, cancel);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);

  let widgetId = null;
  let timeout = null;
  try {
    return await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (cb, value) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        cb(value);
      };
      timeout = setTimeout(() => finish(reject, new Error("Xác minh bảo mật quá thời gian.")), 120000);
      cancel.addEventListener("click", () => finish(reject, new Error("Đã hủy xác minh cloud")), { once: true });
      try {
        widgetId = turnstile.render(container, {
          sitekey: TURNSTILE_SITE_KEY,
          size: "flexible",
          theme: "auto",
          action: "tts",
          callback: token => finish(resolve, token),
          "error-callback": code => finish(reject, new Error("Cloudflare xác minh lỗi" + (code ? " (" + code + ")" : "") + ". Tắt chặn quảng cáo hoặc dùng Phương Linh.")),
          "expired-callback": () => finish(reject, new Error("Mã xác minh hết hạn.")),
          "timeout-callback": () => finish(reject, new Error("Xác minh quá thời gian."))
        });
      } catch (error) {
        finish(reject, new Error("Không khởi tạo được Cloudflare: " + (error?.message || "lỗi")));
      }
    });
  } finally {
    if (timeout) clearTimeout(timeout);
    if (widgetId !== null) try { turnstile.remove(widgetId); } catch (_) {}
    overlay.remove();
  }
}

async function generateRemoteSpeech(provider) {
  if (busy) return;
  const text = String(byId("audioSourceText")?.value || "").trim();
  const max = provider === "ttsdotai" ? PIPER_MAX_TEXT_LENGTH : MAX_TEXT_LENGTH;
  if (text.length < 3 || text.length > max) {
    setStatus(provider === "ttsdotai" ? "Piper: 3–500 ký tự." : "Edge: 3–5000 ký tự.", "error");
    return;
  }
  const voice = provider === "edge" ? String(byId("audioVoice")?.value || "vi-VN-HoaiMyNeural") : "vi_VN-vivos-x_low";
  const label = provider === "edge"
    ? (voice === "vi-VN-NamMinhNeural" ? "Edge TTS · Nam Minh" : "Edge TTS · Hoài My")
    : "Piper VIVOS";

  if (window.top && window.top !== window) {
    setStatus(label + " cần trang Âm thanh toàn cửa sổ để Cloudflare. Đang chuyển…", "loading");
    try {
      sessionStorage.setItem("geedPendingRemoteTts", JSON.stringify({
        provider, text, voice, speed: Number(byId("audioSpeed")?.value || 1)
      }));
      window.top.location.assign("/audio.html?section=voice&remote=1");
    } catch (_) {
      setStatus("Không mở được trang toàn cửa sổ. Hãy chọn Phương Linh hoặc mở /audio.html.", "error");
    }
    return;
  }

  setBusy(true, "Đang xác minh và tạo " + label + "…");
  setStatus("Đang xác minh Cloudflare cho " + label + "…", "loading");
  try {
    const token = await getTurnstileToken();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 150000);
    let response;
    try {
      response = await fetch(AUDIO_API_BASE + "/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Turnstile-Token": token },
        body: JSON.stringify({
          provider,
          text,
          voice,
          speed: Number(byId("audioSpeed")?.value || 1)
        }),
        signal: controller.signal,
        cache: "no-store"
      });
    } finally { clearTimeout(timeout); }
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || (label + " HTTP " + response.status));
    }
    const blob = await response.blob();
    if (!blob.size || !String(blob.type || "").startsWith("audio/")) {
      throw new Error(label + " không trả về file âm thanh hợp lệ.");
    }
    showGeneratedAudio(blob, label);
  } catch (error) {
    const reason = error?.name === "AbortError" ? (label + " quá chậm") : (error?.message || ("Không tạo được " + label));
    await fallbackToLocalVoice(text, reason);
  } finally {
    setBusy(false);
  }
}

async function generateSpeech() {
  if (busy) return;
  const selectedEngine = byId("audioEngine")?.value || "local";
  if (selectedEngine === "edge") return generateRemoteSpeech("edge");
  if (selectedEngine === "piper") return generateRemoteSpeech("ttsdotai");
  const text = String(byId("audioSourceText")?.value || "").trim();
  if (text.length < 3) {
    setStatus("Văn bản cần ≥ 3 ký tự.", "error");
    byId("audioSourceText")?.focus();
    return;
  }
  if (text.length > MAX_TEXT_LENGTH) {
    setStatus("Tối đa 5.000 ký tự mỗi lượt.", "error");
    return;
  }
  setBusy(true, "Đang tạo Phương Linh…");
  setStatus("Đang tải mô hình tiếng Việt vào RAM trình duyệt (không gửi text lên server TTS).", "loading");
  try {
    const blob = await synthesizeLocal(text);
    showGeneratedAudio(blob);
  } catch (error) {
    setStatus(error?.message || "Không tạo được giọng trên trình duyệt này.", "error");
  } finally {
    setBusy(false);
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
  setStatus("Chọn bộ máy tạo giọng, rồi bấm tạo.", "idle");
  updateGenerateButton();
}
function showMusicWorkspace() {
  byId("audioHub").hidden = true;
  byId("voiceWorkspace").hidden = true;
  byId("musicWorkspace").hidden = false;
}

function initAudioWorkspace() {
  if (!byId("audioHub")) return;
  if (byId("audioSourceText")) byId("audioSourceText").maxLength = MAX_TEXT_LENGTH;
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
  byId("audioVoice")?.addEventListener("change", updateGenerateButton);
  byId("audioSourceText")?.addEventListener("input", () => {
    updateTextCount();
    updateGenerateButton();
  });
  byId("clearAudioText")?.addEventListener("click", () => {
    if (byId("audioSourceText")) byId("audioSourceText").value = "";
    updateTextCount();
    updateGenerateButton();
  });
  const params = new URLSearchParams(window.location.search);
  if (params.get("section") === "voice") showVoiceWorkspace();
  try {
    const pendingRaw = sessionStorage.getItem("geedPendingRemoteTts");
    if (pendingRaw && (params.get("remote") === "1" || params.get("section") === "voice")) {
      const pending = JSON.parse(pendingRaw);
      sessionStorage.removeItem("geedPendingRemoteTts");
      if (pending?.text && byId("audioSourceText")) {
        byId("audioSourceText").value = String(pending.text);
        updateTextCount();
        if (pending.provider === "edge" || pending.provider === "ttsdotai") {
          if (byId("audioEngine")) byId("audioEngine").value = pending.provider === "edge" ? "edge" : "piper";
          if (pending.provider === "edge" && byId("audioVoice") && pending.voice) {
            byId("audioVoice").value = pending.voice;
          }
          updateGenerateButton();
          setTimeout(() => generateRemoteSpeech(pending.provider === "edge" ? "edge" : "ttsdotai"), 500);
        }
      }
    }
  } catch (_) {}
  window.addEventListener("pagehide", () => {
    if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl);
    disposeKorvaTts().catch(() => {});
  }, { once: true });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initAudioWorkspace, { once: true });
  else initAudioWorkspace();
}
