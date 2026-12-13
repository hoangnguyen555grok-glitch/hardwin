/*
 * Geed browser TTS adapter for KorvaTTS.
 *
 * Model and voice: dogenthq/KorvaTTS (Apache-2.0).
 * Browser inference pipeline adapted from Supertonic web/helper.js
 * (Copyright (c) 2025 Supertone Inc., MIT License). See:
 * third_party/KORVATTS-NOTICE.md and third_party/KORVATTS-MODEL-LICENSE.md.
 *
 * Model weights are fetched on demand into ArrayBuffers with cache: "no-store".
 * They are never copied into this repository, Vercel deployment output,
 * IndexedDB, Cache Storage, or any server-side TTS service.
 */

const MODEL_REVISION = "e5c8c218e93c1d8daa53bfe0e62b8fbc5a5e991d"; // Immutable Hugging Face model revision.
const MODEL_BASE = "https://huggingface.co/dogenthq/KorvaTTS/resolve/" + MODEL_REVISION + "/";
const ORT_VERSION = "1.31.1";
const ORT_DIST = "https://cdn.jsdelivr.net/npm/onnxruntime-web@" + ORT_VERSION + "/dist/";
const ORT_SCRIPT = ORT_DIST + "ort.webgpu.min.js";
const VOICE_STYLE_PATH = "voice_styles/phuong_linh.json";
const MODEL_FILES = [
  { name: "Duration Predictor", path: "onnx/duration_predictor.onnx" },
  { name: "Text Encoder", path: "onnx/text_encoder.onnx" },
  { name: "Vector Estimator · 256 MB", path: "onnx/vector_estimator.onnx" },
  { name: "Vocoder", path: "onnx/vocoder.onnx" }
];
const AVAILABLE_LANGS = new Set([
  "en", "ko", "ja", "ar", "bg", "cs", "da", "de", "el", "es", "et", "fi", "fr", "hi",
  "hr", "hu", "id", "it", "lt", "lv", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv",
  "tr", "uk", "vi", "na"
]);

let ortLoadPromise = null;
let engineLoadPromise = null;

function loadOrtRuntime() {
  if (globalThis.ort?.InferenceSession) return Promise.resolve(globalThis.ort);
  if (!ortLoadPromise) {
    ortLoadPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector('script[data-geed-ort-runtime="true"]');
      if (existing) {
        existing.addEventListener("load", () => globalThis.ort?.InferenceSession
          ? resolve(globalThis.ort)
          : reject(new Error("ONNX Runtime Web tải không hoàn chỉnh.")), { once: true });
        existing.addEventListener("error", () => reject(new Error("Không tải được ONNX Runtime Web.")), { once: true });
        return;
      }
      const script = document.createElement("script");
      script.src = ORT_SCRIPT;
      script.async = true;
      script.crossOrigin = "anonymous";
      script.dataset.geedOrtRuntime = "true";
      script.onload = () => {
        if (globalThis.ort?.InferenceSession) resolve(globalThis.ort);
        else reject(new Error("ONNX Runtime Web không khởi tạo được."));
      };
      script.onerror = () => reject(new Error("Không tải được bộ chạy ONNX Runtime Web từ CDN mã nguồn mở."));
      document.head.appendChild(script);
    }).catch(error => {
      ortLoadPromise = null;
      throw error;
    });
  }
  return ortLoadPromise;
}

async function fetchJson(path) {
  const response = await fetch(MODEL_BASE + path, {
    method: "GET",
    mode: "cors",
    credentials: "omit",
    cache: "no-store",
    headers: { Accept: "application/json" }
  });
  if (!response.ok) throw new Error("Không tải được tài nguyên mô hình " + path + " (HTTP " + response.status + ").");
  return response.json();
}

async function fetchModelBytes(path) {
  const response = await fetch(MODEL_BASE + path, {
    method: "GET",
    mode: "cors",
    credentials: "omit",
    cache: "no-store",
    headers: { Accept: "application/octet-stream" }
  });
  if (!response.ok) throw new Error("Không tải được mô hình " + path + " (HTTP " + response.status + ").");
  return new Uint8Array(await response.arrayBuffer());
}

async function releaseSessions(sessions) {
  const items = Array.isArray(sessions) ? sessions : Object.values(sessions || {});
  await Promise.all(items.map(async session => {
    try { await session.release(); } catch {}
  }));
}

async function loadModelSet(ort, provider, onProgress) {
  const sessions = [];
  const names = MODEL_FILES.map(item => item.name);
  try {
    for (let index = 0; index < MODEL_FILES.length; index++) {
      const model = MODEL_FILES[index];
      onProgress?.({
        phase: "models",
        current: index + 1,
        total: MODEL_FILES.length,
        message: "Đang tải " + model.name + " (" + (index + 1) + "/" + MODEL_FILES.length + ")…"
      });
      let bytes = await fetchModelBytes(model.path);
      const executionProviders = provider === "webgpu" ? ["webgpu", "wasm"] : ["wasm"];
      const session = await ort.InferenceSession.create(bytes, {
        executionProviders,
        graphOptimizationLevel: "all"
      });
      bytes = null;
      sessions.push(session);
    }
    // Map the four loaded graphs to the names used by the inference pipeline.
    // KorvaTTS's Python ModelSessions uses this same order.
    return {
      durationPredictor: sessions[0],
      textEncoder: sessions[1],
      vectorEstimator: sessions[2],
      vocoder: sessions[3]
    };
  } catch (error) {
    await releaseSessions(sessions);
    throw new Error(provider.toUpperCase() + " không nạp được mô hình: " + (error?.message || String(error)));
  }
}

function flattenTensorEntry(entry, ort) {
  const values = new Float32Array(entry.data.flat(Infinity));
  return new ort.Tensor("float32", values, entry.dims);
}

export function normalizeKorvaText(text, lang = "vi") {
  if (!AVAILABLE_LANGS.has(lang)) throw new Error("Ngôn ngữ không được hỗ trợ: " + lang);
  let value = String(text).normalize("NFKD");
  value = value.replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u2600-\u26FF\u2700-\u27BF\u{1F1E6}-\u{1F1FF}]+/gu, "");
  const replacements = {
    "–": "-", "‑": "-", "—": "-", "_": " ", "“": '"', "”": '"', "‘": "'", "’": "'",
    "´": "'", "`": "'", "[": " ", "]": " ", "|": " ", "/": " ", "#": " ", "→": " ", "←": " "
  };
  for (const [from, to] of Object.entries(replacements)) value = value.replaceAll(from, to);
  value = value.replace(/[♥☆♡©\\\\]/g, "");
  value = value.replaceAll("@", " at ").replaceAll("e.g.,", "for example, ").replaceAll("i.e.,", "that is, ");
  value = value.replace(/ ([,.!?;:'])/g, "$1").replace(/\s+/g, " ").trim();
  for (const duplicate of ['""', "''", "``"]) {
    while (value.includes(duplicate)) value = value.replace(duplicate, duplicate[0]);
  }
  if (value && !/[.!?;:,'")\]}…。」』】〉》›»]$/.test(value)) value += ".";
  return "<" + lang + ">" + value + "</" + lang + ">";
}

function splitLongSentence(sentence, maxLen) {
  if (sentence.length <= maxLen) return [sentence];
  const parts = [];
  let current = "";
  for (const word of sentence.split(/\s+/)) {
    if (current && current.length + word.length + 1 > maxLen) {
      parts.push(current);
      current = word;
    } else {
      current += (current ? " " : "") + word;
    }
  }
  if (current) parts.push(current);
  return parts.flatMap(part => {
    if (part.length <= maxLen) return [part];
    const pieces = [];
    for (let i = 0; i < part.length; i += maxLen) pieces.push(part.slice(i, i + maxLen));
    return pieces;
  });
}

export function chunkKorvaText(text, maxLen = 300) {
  if (typeof text !== "string") throw new TypeError("Văn bản phải là chuỗi.");
  if (!Number.isInteger(maxLen) || maxLen < 1) throw new RangeError("maxLen phải là số nguyên dương.");
  const paragraphs = text.trim().split(/\n\s*\n+/).filter(part => part.trim());
  const chunks = [];
  for (const paragraph of paragraphs) {
    let current = "";
    const sentences = paragraph.trim().split(/(?<!Mr\.)(?<!Mrs\.)(?<!Ms\.)(?<!Dr\.)(?<!Prof\.)(?<!Sr\.)(?<!Jr\.)(?<!Ph\.D\.)(?<!etc\.)(?<!e\.g\.)(?<!i\.e\.)(?<!vs\.)(?<!Inc\.)(?<!Ltd\.)(?<!Co\.)(?<!Corp\.)(?<!St\.)(?<!Ave\.)(?<!Blvd\.)(?<!\b[A-Z]\.)(?<=[.!?])\s+/);
    for (const sentence of sentences) {
      for (const piece of splitLongSentence(sentence.trim(), maxLen)) {
        if (!piece) continue;
        if (current && current.length + piece.length + 1 <= maxLen) current += " " + piece;
        else {
          if (current) chunks.push(current.trim());
          current = piece;
        }
      }
    }
    if (current) chunks.push(current.trim());
  }
  return chunks;
}

export function writeKorvaWav(audioData, sampleRate = 44100) {
  const samples = audioData instanceof Float32Array ? audioData : Float32Array.from(audioData || []);
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset, value) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, samples.length * 2, true);
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    pcm[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
  }
  new Uint8Array(buffer, 44).set(new Uint8Array(pcm.buffer));
  return buffer;
}

function gaussianNoise(size) {
  const output = new Float32Array(size);
  for (let i = 0; i < size; i += 2) {
    const u1 = Math.max(0.0001, Math.random());
    const u2 = Math.random();
    const radius = Math.sqrt(-2 * Math.log(u1));
    output[i] = radius * Math.cos(2 * Math.PI * u2);
    if (i + 1 < size) output[i + 1] = radius * Math.sin(2 * Math.PI * u2);
  }
  return output;
}

function createTextTensors(ort, text, lang, indexer) {
  const normalized = normalizeKorvaText(text, lang);
  const ids = [];
  for (const character of normalized) {
    const code = character.codePointAt(0);
    if (code < indexer.length && indexer[code] >= 0) ids.push(indexer[code]);
  }
  if (!ids.length) throw new Error("Văn bản không có ký tự tiếng Việt hợp lệ để đọc.");
  const textIds = new ort.Tensor("int64", BigInt64Array.from(ids, value => BigInt(value)), [1, ids.length]);
  const textMaskData = new Float32Array(ids.length).fill(1);
  const textMask = new ort.Tensor("float32", textMaskData, [1, 1, ids.length]);
  return { textIds, textMask };
}

async function inferChunk(ort, sessions, config, indexer, voiceStyle, text, lang, totalSteps, speed, onStep) {
  const { textIds, textMask } = createTextTensors(ort, text, lang, indexer);
  const dpOutput = await sessions.durationPredictor.run({
    text_ids: textIds,
    style_dp: voiceStyle.dp,
    text_mask: textMask
  });
  const duration = Number(dpOutput.duration.data[0]) / speed;
  if (!Number.isFinite(duration) || duration <= 0 || duration > 60) {
    throw new Error("Mô hình dự đoán thời lượng không hợp lệ cho đoạn văn bản này.");
  }

  const textOutput = await sessions.textEncoder.run({
    text_ids: textIds,
    style_ttl: voiceStyle.ttl,
    text_mask: textMask
  });
  const textEmb = textOutput.text_emb;
  const baseChunkSize = config.ae.base_chunk_size;
  const chunkCompress = config.ttl.chunk_compress_factor;
  const latentDim = config.ttl.latent_dim * chunkCompress;
  const chunkSize = baseChunkSize * chunkCompress;
  const wavLength = Math.floor(duration * config.ae.sample_rate);
  const latentLength = Math.floor((wavLength + chunkSize - 1) / chunkSize);
  const latentMaskData = new Float32Array(latentLength).fill(1);
  const latentMask = new ort.Tensor("float32", latentMaskData, [1, 1, latentLength]);
  let latent = gaussianNoise(latentDim * latentLength);
  const totalStepTensor = new ort.Tensor("float32", new Float32Array([totalSteps]), [1]);

  for (let step = 0; step < totalSteps; step++) {
    onStep?.(step + 1, totalSteps);
    const noisyLatent = new ort.Tensor("float32", latent, [1, latentDim, latentLength]);
    const currentStep = new ort.Tensor("float32", new Float32Array([step]), [1]);
    const denoised = await sessions.vectorEstimator.run({
      noisy_latent: noisyLatent,
      text_emb: textEmb,
      style_ttl: voiceStyle.ttl,
      latent_mask: latentMask,
      text_mask: textMask,
      current_step: currentStep,
      total_step: totalStepTensor
    });
    latent = new Float32Array(denoised.denoised_latent.data);
  }

  const latentTensor = new ort.Tensor("float32", latent, [1, latentDim, latentLength]);
  const waveform = await sessions.vocoder.run({ latent: latentTensor });
  const samples = waveform.wav_tts.data;
  const sampleCount = Math.min(samples.length, Math.max(1, Math.floor(duration * config.ae.sample_rate)));
  return Float32Array.from(samples.subarray ? samples.subarray(0, sampleCount) : Array.from(samples).slice(0, sampleCount));
}

async function buildEngine(onProgress) {
  onProgress?.({ phase: "runtime", message: "Đang tải bộ chạy ONNX mã nguồn mở…" });
  const ort = await loadOrtRuntime();
  ort.env.wasm.wasmPaths = ORT_DIST;
  ort.env.wasm.numThreads = 1;

  onProgress?.({ phase: "config", message: "Đang tải cấu hình và giọng Phương Linh…" });
  const [config, indexer, styleData] = await Promise.all([
    fetchJson("onnx/tts.json"),
    fetchJson("onnx/unicode_indexer.json"),
    fetchJson(VOICE_STYLE_PATH)
  ]);
  const voiceStyle = {
    ttl: flattenTensorEntry(styleData.style_ttl, ort),
    dp: flattenTensorEntry(styleData.style_dp, ort)
  };

  let sessions;
  let backend;
  const hasWebGpu = typeof navigator !== "undefined" && Boolean(navigator.gpu);
  if (hasWebGpu) {
    try {
      sessions = await loadModelSet(ort, "webgpu", onProgress);
      backend = "WebGPU";
    } catch (error) {
      onProgress?.({ phase: "fallback", message: "WebGPU không tương thích với máy này; chuyển sang WASM một luồng…" });
    }
  }
  if (!sessions) {
    sessions = await loadModelSet(ort, "wasm", onProgress);
    backend = "WASM";
  }

  let released = false;
  return {
    backend,
    sampleRate: config.ae.sample_rate,
    async synthesize(text, options = {}) {
      if (released) throw new Error("Bộ máy giọng nói đã được giải phóng. Hãy tải lại trang.");
      const speed = Math.max(0.75, Math.min(1.25, Number(options.speed) || 1.05));
      const totalSteps = Math.max(8, Math.min(32, Math.round(Number(options.steps) || 32)));
      const chunks = chunkKorvaText(text, 300);
      if (!chunks.length) throw new Error("Vui lòng nhập nội dung cần đọc.");
      const pieces = [];
      let totalSamples = 0;
      for (let index = 0; index < chunks.length; index++) {
        options.onProgress?.({
          phase: "synthesis",
          message: "Đang tạo lời thoại · đoạn " + (index + 1) + "/" + chunks.length + "…"
        });
        const part = await inferChunk(
          ort, sessions, config, indexer, voiceStyle, chunks[index], "vi", totalSteps, speed,
          (step, total) => options.onProgress?.({
            phase: "denoise",
            message: "Đang làm rõ giọng · đoạn " + (index + 1) + "/" + chunks.length + " · bước " + step + "/" + total
          })
        );
        pieces.push(part);
        totalSamples += part.length;
        if (index < chunks.length - 1) totalSamples += Math.round(config.ae.sample_rate * 0.3);
      }
      const combined = new Float32Array(totalSamples);
      let offset = 0;
      for (let index = 0; index < pieces.length; index++) {
        combined.set(pieces[index], offset);
        offset += pieces[index].length;
        if (index < pieces.length - 1) offset += Math.round(config.ae.sample_rate * 0.3);
      }
      const wav = writeKorvaWav(combined, config.ae.sample_rate);
      return new Blob([wav], { type: "audio/wav" });
    },
    async dispose() {
      if (released) return;
      released = true;
      await releaseSessions(sessions);
    }
  };
}

export function loadKorvaTts(onProgress) {
  if (!engineLoadPromise) {
    engineLoadPromise = buildEngine(onProgress).catch(error => {
      engineLoadPromise = null;
      throw error;
    });
  }
  return engineLoadPromise;
}

export async function disposeKorvaTts() {
  if (!engineLoadPromise) return;
  const promise = engineLoadPromise;
  engineLoadPromise = null;
  try {
    const engine = await promise;
    await engine.dispose();
  } catch {}
}
