import { storeGeneratedAudio, cleanupExpiredGeneratedAudio } from "./tts-handoff.mjs";
import { loadKorvaTts, disposeKorvaTts } from "./korvatts-browser.mjs";

const MAX_TEXT_LENGTH = 5000;
const byId = id => document.getElementById(id);

let busy = false;
let activeAudioBlob = null;
let activeAudioUrl = null;
let activeFilename = "geed-phuong-linh.wav";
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
  const button = byId("generateSpeech");
  const text = String(byId("audioSourceText")?.value || "").trim();
  if (button) button.disabled = busy || text.length < 3 || text.length > MAX_TEXT_LENGTH;
}

function setBusy(value, label = "") {
  busy = value;
  const generate = byId("generateSpeech");
  if (generate) generate.textContent = value ? (label || "Đang tạo giọng nói…") : "♫ Tạo giọng Phương Linh";
  const send = byId("sendAudioToEditor");
  if (send) send.disabled = value || !activeAudioBlob;
  const clear = byId("clearAudioText");
  if (clear) clear.disabled = value;
  updateGenerateButton();
}

function audioFilename() {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return "geed-phuong-linh-" + stamp + ".wav";
}

function showGeneratedAudio(blob) {
  if (!(blob instanceof Blob) || !blob.size || !blob.type.startsWith("audio/")) {
    throw new Error("Mô hình không trả về file âm thanh hợp lệ.");
  }
  if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl);
  activeAudioBlob = blob;
  activeFilename = audioFilename();
  activeAudioUrl = URL.createObjectURL(blob);
  const player = byId("generatedAudioPlayer");
  if (player) {
    player.pause();
    player.src = activeAudioUrl;
    player.load();
  }
  if (byId("audioResult")) byId("audioResult").hidden = false;
  if (byId("audioResultFormat")) byId("audioResultFormat").textContent = "WAV · 44.1 kHz";
  if (byId("sendAudioToEditor")) byId("sendAudioToEditor").disabled = false;
  const sizeMb = (blob.size / 1024 / 1024).toFixed(2);
  const seconds = blob.size > 44 ? ((blob.size - 44) / (44100 * 2)).toFixed(1) : "0";
  setStatus("Đã tạo giọng Phương Linh · " + seconds + " giây · " + sizeMb + " MB. Âm thanh chỉ đang nằm trong bộ nhớ trình duyệt.", "success");
}

async function generateSpeech() {
  if (busy) return;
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
      steps: 24,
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
    window.location.assign("/index.html?audioHandoff=1");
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
  setStatus("Giọng Phương Linh sẵn sàng. Bấm “Tạo giọng Phương Linh” để tải mô hình mã nguồn mở vào RAM và tổng hợp trực tiếp trên thiết bị.", "idle");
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
