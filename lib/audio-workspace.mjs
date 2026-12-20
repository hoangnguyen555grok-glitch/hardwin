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
    ? "Edge TTS dùng giọng Hoài My/Nam Minh. Đây là dịch vụ cộng đồng không chính thức; có thể bị Microsoft giới hạn hoặc trả lỗi 403."
    : selected === "piper"
      ? "Piper không tải model xuống máy; tối đa 500 ký tự/lượt. Văn bản được gửi tới TTS.ai sau khi bạn bấm tạo."
      : "Phương Linh chạy ngay trên thiết bị; lần đầu tải model vào RAM và có thể mất thời gian.";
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
  const seconds = isWav && blob.size > 44 ? ((blob.size - 44) / (44100 * 2)).toFixed(1) + " giây · " : "";
  setStatus("Đã tạo âm thanh " + activeVoiceLabel + " · " + seconds + sizeMb + " MB. Âm thanh chỉ đang nằm trong bộ nhớ trình duyệt.", "success");
}

async function generateRemoteSpeech(provider) {
  if (busy) return;
  const text = String(byId("audioSourceText")?.value || "").trim();
  const max = provider === "ttsdotai" ? PIPER_MAX_TEXT_LENGTH : MAX_TEXT_LENGTH;
  if (text.length < 3 || text.length > max) {
    setStatus(provider === "ttsdotai" ? "Piper nhận từ 3 đến 500 ký tự mỗi lượt." : "Edge TTS nhận từ 3 đến 5.000 ký tự mỗi lượt.", "error");
    return;
  }
  const voice = provider === "edge" ? String(byId("audioVoice")?.value || "vi-VN-HoaiMyNeural") : "vi_VN-vivos-x_low";
  const label = provider === "edge"
    ? (voice === "vi-VN-NamMinhNeural" ? "Edge TTS · Nam Minh" : "Edge TTS · Hoài My")
    : "Piper VIVOS";
  setBusy(true, "Đang xác minh và tạo " + label + "…");
  setStatus(provider === "edge"
    ? "Đang xác minh yêu cầu. Văn bản sẽ được gửi qua Worker tới dịch vụ Edge TTS của Microsoft; đây là tích hợp cộng đồng, có thể bị giới hạn."
    : "Đang xác minh yêu cầu. Văn bản sẽ được gửi tới TTS.ai để tạo giọng Piper.", "loading");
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
      throw new Error(payload.error || label + " phản hồi HTTP " + response.status + ".");
    }
    const blob = await response.blob();
    if (!blob.size || !blob.type.startsWith("audio/")) throw new Error(label + " không trả về file âm thanh hợp lệ.");
    showGeneratedAudio(blob, label);
  } catch (error) {
    setStatus(error?.name === "AbortError" ? label + " phản hồi quá chậm. Hãy thử lại." : (error?.message || "Không thể tạo " + label + "."), "error");
  } finally { setBusy(false); }
}

async function generateSpeech() {
  if (busy) return;
  const selectedEngine = byId("audioEngine")?.value || "local";
  if (selectedEngine === "edge") return generateRemoteSpeech("edge");
  if (selectedEngine === "piper") return generateRemoteSpeech("ttsdotai");
  const text = String(byId("audioSourceText")?.value || "").trim();
  if (text.length < 3) {
    setStatus("Văn bản cần có ít nhất 3 ký tự.", "error");
    byId("audioSourceText")?.focus();
    return;
  }
  if (text.length > MAX_TEXT_LENGTH) {
    setStatus("Văn bản vượt quá giới hạn 5.000 ký tự mỗi lượt.", "error");
    return;
  }

  setBusy(true, "Đang chuẩn bị mô hình…");
  setStatus("Đang tải bộ chạy ONNX và mô hình tiếng Việt mã nguồn mở vào RAM trình duyệt. Không có yêu cầu nào được gửi tới máy chủ TTS.", "loading");
  try {
    engine = await loadKorvaTts(progress => {
      if (progress?.message) setStatus(progress.message + " · Xử lý ngay trên thiết bị.", "loading");
    });
    const speed = Number(byId("audioSpeed")?.value || 1.05);
    const blob = await engine.synthesize(text, {
      speed,
      steps: Number(byId("audioQuality")?.value || 8),
      onProgress: progress => {
        if (progress?.message) setStatus(progress.message + " · Giọng Phương Linh.", "loading");
      }
    });
    showGeneratedAudio(blob);
  } catch (error) {
    console.error("KorvaTTS browser inference failed:", error);
    setStatus(error?.message || "Không thể tạo giọng nói trên trình duyệt này.", "error");
  } finally {
    setBusy(false);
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
        : reject(new Error("Không tải được xác minh bảo mật cho Piper."));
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

  // Use an accessible, visible managed challenge instead of an off-screen
  // invisible widget. Some mobile browsers/privacy settings fail invisible
  // challenges without giving the user a way to recover.
  const overlay = document.createElement("div");
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Xác minh bảo mật");
  overlay.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(10,16,30,.72);";
  const panel = document.createElement("div");
  panel.style.cssText = "box-sizing:border-box;width:min(100%,360px);padding:22px;border-radius:16px;background:#fff;color:#172033;box-shadow:0 18px 60px rgba(0,0,0,.28);font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;";
  const heading = document.createElement("div");
  heading.textContent = "Xác minh để tạo giọng nói";
  heading.style.cssText = "font-size:17px;font-weight:700;margin-bottom:6px;";
  const description = document.createElement("p");
  description.textContent = "Hoàn thành bước xác minh Cloudflare bên dưới. Đây không phải mật khẩu tài khoản Google.";
  description.style.cssText = "margin:0 0 16px;color:#526078;";
  const container = document.createElement("div");
  container.style.cssText = "display:flex;justify-content:center;min-height:70px;width:100%;";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "Hủy";
  cancel.style.cssText = "display:block;margin:14px 0 0 auto;padding:9px 18px;border:1px solid #cbd5e1;border-radius:9px;background:#fff;color:#334155;font:inherit;cursor:pointer;";
  panel.append(heading, description, container, cancel);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);

  let widgetId = null;
  let timeout = null;
  try {
    return await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        callback(value);
      };
      timeout = setTimeout(() => finish(reject, new Error("Xác minh bảo mật quá thời gian. Hãy thử lại; nếu vẫn lỗi, kiểm tra mạng hoặc trình chặn nội dung.")), 120000);
      cancel.addEventListener("click", () => finish(reject, new Error("Bạn đã hủy xác minh bảo mật.")), { once: true });
      try {
        widgetId = turnstile.render(container, {
          sitekey: TURNSTILE_SITE_KEY,
          size: "flexible",
          theme: "auto",
          action: "tts",
          callback: token => finish(resolve, token),
          "error-callback": code => finish(reject, new Error("Cloudflare không thể hoàn tất xác minh" + (code ? " (mã " + String(code) + ")" : "") + ". Hãy thử lại hoặc đổi mạng/tắt trình chặn nội dung.")),
          "expired-callback": () => finish(reject, new Error("Mã xác minh đã hết hạn. Hãy thử lại.")),
          "timeout-callback": () => finish(reject, new Error("Xác minh bảo mật quá thời gian. Hãy thử lại."))
        });
      } catch (error) {
        finish(reject, new Error("Không thể khởi tạo xác minh Cloudflare: " + (error?.message || "lỗi không xác định") + "."));
      }
    });
  } finally {
    if (timeout) clearTimeout(timeout);
    if (widgetId !== null) turnstile.remove(widgetId);
    overlay.remove();
  }
}

async function generatePiperFallback() {
  if (busy) return;
  const text = String(byId("audioSourceText")?.value || "").trim();
  if (text.length < 3 || text.length > PIPER_MAX_TEXT_LENGTH) {
    setStatus("Piper dự phòng chỉ nhận từ 3 đến 500 ký tự mỗi lượt.", "error");
    return;
  }
  setBusy(true, "Đang tạo bằng Piper…");
  setStatus("Đang xác minh yêu cầu. Nếu tiếp tục, văn bản sẽ được gửi tới TTS.ai để tạo giọng Piper; không tải model về máy và không lưu file âm thanh trên máy chủ.", "loading");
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
          provider: "ttsdotai",
          text,
          voice: "vi_VN-vivos-x_low",
          speed: Number(byId("audioSpeed")?.value || 1)
        }),
        signal: controller.signal,
        cache: "no-store"
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "Piper dự phòng phản hồi HTTP " + response.status + ".");
    }
    const blob = await response.blob();
    if (!blob.size || !blob.type.startsWith("audio/")) throw new Error("Piper không trả về file âm thanh hợp lệ.");
    showGeneratedAudio(blob, "Piper VIVOS");
  } catch (error) {
    setStatus(error?.name === "AbortError" ? "Piper phản hồi quá chậm. Hãy thử lại." : (error?.message || "Không thể tạo giọng Piper dự phòng."), "error");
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
    // This browser-only write happens solely after the user explicitly clicks Edit.
    // IndexedDB is temporary handoff storage; the editor takes and deletes the record.
    const transferId = await storeGeneratedAudio(activeAudioBlob, activeFilename);
    sessionStorage.setItem("geedTtsAudioHandoff", transferId);
    if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
    activeAudioBlob = null;
    // The audio workspace is hosted inside GEED's same-origin resource iframe.
    // Navigate the top-level editor so its load handler can consume the shared session handoff.
    window.parent.location.assign("/index.html?audioHandoff=1");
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
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function showVoiceWorkspace() {
  byId("audioHub").hidden = true;
  byId("musicWorkspace").hidden = true;
  byId("voiceWorkspace").hidden = false;
  window.scrollTo({ top: 0, behavior: "smooth" });
  setStatus("Chọn bộ máy tạo giọng ở bảng bên phải, sau đó tạo và nghe thử tại đây.", "idle");
  updateGenerateButton();
}

function showMusicWorkspace() {
  byId("audioHub").hidden = true;
  byId("voiceWorkspace").hidden = true;
  byId("musicWorkspace").hidden = false;
  window.scrollTo({ top: 0, behavior: "smooth" });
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
  byId("audioVoice")?.addEventListener("change", updateGenerateButton);
  byId("audioSourceText")?.addEventListener("input", () => {
    updateTextCount();
    updateGenerateButton();
  });
  byId("clearAudioText")?.addEventListener("click", () => {
    byId("audioSourceText").value = "";
    updateTextCount();
    updateGenerateButton();
    byId("audioSourceText").focus();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !byId("voiceWorkspace").hidden) showHub();
    if (event.key === "Escape" && !byId("musicWorkspace").hidden) showHub();
  });
  window.addEventListener("pagehide", () => {
    if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl);
    disposeKorvaTts().catch(() => {});
  }, { once: true });
  if (new URLSearchParams(window.location.search).get("section") === "voice") showVoiceWorkspace();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initAudioWorkspace, { once: true });
  else initAudioWorkspace();
}
