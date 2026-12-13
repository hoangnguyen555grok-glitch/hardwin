import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  chunkKorvaText,
  normalizeKorvaText,
  writeKorvaWav
} from "../lib/korvatts-browser.mjs";

test("KorvaTTS normalizes Vietnamese text into the model's language tags", () => {
  const normalized = normalizeKorvaText("Chào các bạn! 🤖 Mình là Phương Linh.", "vi");
  assert.ok(normalized.startsWith("<vi>"));
  assert.ok(normalized.endsWith("</vi>"));
  assert.ok(normalized.includes("Phương Linh".normalize("NFKD")));
  assert.doesNotMatch(normalized, /\p{Extended_Pictographic}/u);
});

test("KorvaTTS chunks long dialogue without exceeding the ONNX text input limit", () => {
  const sentence = "Xin chào các bạn, hôm nay chúng ta cùng bắt đầu một chuyến phiêu lưu mới.";
  const chunks = chunkKorvaText(Array(20).fill(sentence).join(" "));
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every(chunk => chunk.length <= 300));
  assert.equal(chunks.join(" ").replace(/\s+/g, " ").trim().length > 0, true);
});

test("KorvaTTS exports mono 44.1 kHz 16-bit PCM WAV", () => {
  const wav = writeKorvaWav(Float32Array.from([0, 0.5, -0.5, 1, -1]), 44100);
  const view = new DataView(wav);
  const ascii = (offset, length) => String.fromCharCode(...new Uint8Array(wav, offset, length));
  assert.equal(wav.byteLength, 54);
  assert.equal(ascii(0, 4), "RIFF");
  assert.equal(ascii(8, 4), "WAVE");
  assert.equal(ascii(12, 4), "fmt ");
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), 44100);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(ascii(36, 4), "data");
  assert.equal(view.getUint32(40, true), 10);
});

test("browser TTS fetches community model weights without persistent caching or server synthesis", async () => {
  const runtime = await readFile(new URL("../lib/korvatts-browser.mjs", import.meta.url), "utf8");
  const workspace = await readFile(new URL("../lib/audio-workspace.mjs", import.meta.url), "utf8");
  assert.match(runtime, /huggingface\.co\/dogenthq\/KorvaTTS\/resolve/);
  assert.match(runtime, /cache:\s*"no-store"/);
  assert.match(runtime, /voice_styles\/phuong_linh\.json/);
  assert.match(runtime, /executionProviders = provider === "webgpu" \? \["webgpu", "wasm"\] : \["wasm"\]/);
  assert.match(runtime, /ort\.webgpu\.min\.js/);
  assert.match(runtime, /"webgpu"/);
  assert.match(runtime, /"wasm"/);
  assert.match(runtime, /durationPredictor: sessions\[0\]/);
  assert.match(runtime, /textEncoder: sessions\[1\]/);
  assert.match(runtime, /vectorEstimator: sessions\[2\]/);
  assert.match(runtime, /vocoder: sessions\[3\]/);
  assert.match(runtime, /e5c8c218e93c1d8daa53bfe0e62b8fbc5a5e991d/);
  assert.doesNotMatch(runtime, /geed-audio-tts|api\.tts\.ai|text-to-speech\//);
  assert.match(workspace, /loadKorvaTts/);
  assert.match(workspace, /generatePiperFallback/);
  assert.match(workspace, /provider: "ttsdotai"/);
  assert.match(workspace, /PIPER_MAX_TEXT_LENGTH = 500/);
  assert.match(workspace, /steps: Number\(byId\("audioQuality"\)\?\.value \|\| 8\)/);
  assert.match(workspace, /cache: "no-store"/);
  assert.match(workspace, /storeGeneratedAudio\(activeAudioBlob, activeFilename\)/);
});

test("the voice workspace exposes the on-device female voice and optional Piper fallback", async () => {
  const html = await readFile(new URL("../audio.html", import.meta.url), "utf8");
  assert.match(html, /Giọng nói Geed · Phương Linh/);
  assert.match(html, /KorvaTTS · giọng nữ/);
  assert.match(html, /id="sendAudioToEditor"/);
  assert.match(html, /id="audioSpeed"/);
  assert.match(html, /id="audioQuality"/);
  assert.match(html, /id="audioEngine"/);
  assert.match(html, /vi-VN-HoaiMyNeural/);
  assert.match(html, /vi-VN-NamMinhNeural/);
  assert.match(html, /500 ký tự\/lượt/);
  assert.doesNotMatch(html, /id="audioProvider"|id="connectAudioEngine"/);
  assert.match(html, /không lưu model vào GitHub, Vercel, IndexedDB hoặc Cache Storage/);
});

test("generated audio is put in temporary browser handoff only after the Edit button is clicked", async () => {
  const workspace = await readFile(new URL("../lib/audio-workspace.mjs", import.meta.url), "utf8");
  const handoff = await readFile(new URL("../lib/tts-handoff.mjs", import.meta.url), "utf8");
  const editor = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(workspace, /sendAudioToEditor/);
  assert.match(workspace, /storeGeneratedAudio\(activeAudioBlob, activeFilename\)/);
  assert.match(handoff, /HANDOFF_TTL_MS = 15 \* 60 \* 1000/);
  assert.match(handoff, /store\.delete\(id\)/);
  assert.match(editor, /takeGeneratedAudio\(transferId\)/);
  assert.match(editor, /input\.dispatchEvent\(new Event\('change',\{bubbles:true\}\)\)/);
});
