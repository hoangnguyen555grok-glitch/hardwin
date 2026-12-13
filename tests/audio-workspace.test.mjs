import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import worker from "../cloudflare/audio-tts-worker.js";
import { encodePcmWav, enhanceSpeechBlob } from "../lib/audio-clarity.mjs";

const origin = "https://geed.example";
const env = {
  GEED_ALLOWED_ORIGINS: origin,
  FPT_TTS_ENABLED: "true",
  FPT_TTS_API_KEY: "test-fpt-secret",
  FPT_TTS_API_URL: "https://fpt.example/tts",
  FPT_TTS_MODEL: "FPT.TTS-ultra",
  GOOGLE_TTS_ENABLED: "true",
  GOOGLE_TTS_API_KEY: "test-google-secret",
  AZURE_TTS_ENABLED: "true",
  EDGE_TTS_ENABLED: "true",
  AZURE_SPEECH_KEY: "test-azure-secret",
  AZURE_SPEECH_REGION: "southeastasia",
  TTSAI_TTS_ENABLED: "true",
  ELEVENLABS_TTS_ENABLED: "true",
  ELEVENLABS_API_KEY: "test-elevenlabs-secret",
  TURNSTILE_SECRET_KEY: "test-turnstile-secret",
  TTS_RATE_LIMITER: { limit: async () => ({ success: true }) },
  TTSAI_RATE_LIMITER: { limit: async () => ({ success: true }) },
  AZURE_F0_RATE_LIMITER: { limit: async () => ({ success: true }) }
};

test("status reports configured cloud providers without exposing credentials", async () => {
  const response = await worker.fetch(new Request("https://audio.test/status", {
    headers: { Origin: origin }
  }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body.providers, { fpt: true, google: true, azure: true, edge: true, ttsdotai: true, fishaudio: false, elevenlabs: true });
  assert.equal(JSON.stringify(body).includes("test-fpt-secret"), false);
  assert.equal(JSON.stringify(body).includes("test-google-secret"), false);
  assert.equal(JSON.stringify(body).includes("test-azure-secret"), false);
  assert.equal(JSON.stringify(body).includes("test-elevenlabs-secret"), false);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), origin);
});

test("both providers stay locked unless explicit enable flags are set", async () => {
  const lockedEnv = {
    GEED_ALLOWED_ORIGINS: origin,
    FPT_TTS_API_KEY: "present-but-disabled",
    FPT_TTS_API_URL: "https://fpt.example/tts",
    FPT_TTS_MODEL: "FPT.TTS-ultra",
    GOOGLE_TTS_API_KEY: "present-but-disabled",
    ELEVENLABS_API_KEY: "present-but-disabled"
  };
  const statusResponse = await worker.fetch(new Request("https://audio.test/status", {
    headers: { Origin: origin }
  }), lockedEnv);
  const status = await statusResponse.json();
  assert.deepEqual(status.providers, { fpt: false, google: false, azure: false, edge: false, ttsdotai: false, fishaudio: false, elevenlabs: false });

  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error("provider must not be called"); };
  try {
    const response = await worker.fetch(new Request("https://audio.test/tts", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
      body: JSON.stringify({ provider: "google", text: "Xin chào Geed", voice: "vi-VN-Standard-A", speed: 1 })
    }), lockedEnv);
    assert.equal(response.status, 503);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects requests from origins outside the explicit allowlist", async () => {
  const response = await worker.fetch(new Request("https://audio.test/status", {
    headers: { Origin: "https://attacker.example" }
  }), env);
  assert.equal(response.status, 403);
});

test("ElevenLabs Flash supports the approved Vietnamese narration voice up to 2,000 characters", async () => {
  const originalFetch = globalThis.fetch;
  let calledUrl = "";
  let calledOptions = {};
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes("/turnstile/v0/siteverify")) return new Response(JSON.stringify({ success: true, hostname: "geed-hardwin.vercel.app", action: "tts" }), { headers: { "content-type": "application/json" } });
    calledUrl = String(url);
    calledOptions = options;
    return new Response("elevenlabs-mp3", { headers: { "content-type": "audio/mpeg" } });
  };
  try {
    const response = await worker.fetch(new Request("https://audio.test/tts", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
      body: JSON.stringify({ provider: "elevenlabs", text: "x".repeat(1800), voice: "Vr1jwoqy1MDvyAPwDY9C", speed: 1 })
    }), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.equal(await response.text(), "elevenlabs-mp3");
    assert.match(calledUrl, /text-to-speech\/Vr1jwoqy1MDvyAPwDY9C/);
    assert.equal(calledOptions.headers["xi-api-key"], "test-elevenlabs-secret");
    const payload = JSON.parse(calledOptions.body);
    assert.equal(payload.model_id, "eleven_flash_v2_5");
    assert.equal(payload.text.length, 1800);
    assert.equal(payload.voice_settings.stability, 0.68);
    assert.equal(payload.voice_settings.similarity_boost, 0.8);
    assert.equal(payload.voice_settings.use_speaker_boost, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ElevenLabs errors expose only safe actionable status categories", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("/turnstile/v0/siteverify")) return new Response(JSON.stringify({ success: true, hostname: "geed-hardwin.vercel.app", action: "tts" }), { headers: { "content-type": "application/json" } });
    return new Response("private provider detail must not leak", { status: 404, headers: { "content-type": "application/json" } });
  };
  try {
    const response = await worker.fetch(new Request("https://audio.test/tts", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
      body: JSON.stringify({ provider: "elevenlabs", text: "Xin chào Geed", voice: "Vr1jwoqy1MDvyAPwDY9C", speed: 1 })
    }), env);
    const body = await response.json();
    assert.equal(response.status, 502);
    assert.match(body.error, /Không tìm thấy giọng Xuân Lương/);
    assert.equal(JSON.stringify(body).includes("private provider detail"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ElevenLabs remains disabled without its explicit server flag", async () => {
  const locked = { GEED_ALLOWED_ORIGINS: origin, ELEVENLABS_API_KEY: "present-but-disabled" };
  const response = await worker.fetch(new Request("https://audio.test/tts", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
    body: JSON.stringify({ provider: "elevenlabs", text: "Xin chào Geed", voice: "Vr1jwoqy1MDvyAPwDY9C" })
  }), locked);
  assert.equal(response.status, 503);
});

test("Google TTS returns MP3 bytes and keeps the API key server-side", async () => {
  const originalFetch = globalThis.fetch;
  let calledUrl = "";
  let calledHeaders = {};
  globalThis.fetch = async (url, options) => {
    if (String(url).includes("/turnstile/v0/siteverify")) return new Response(JSON.stringify({ success: true, hostname: "geed-hardwin.vercel.app", action: "tts" }), { headers: { "content-type": "application/json" } });
    calledUrl = String(url);
    calledHeaders = options.headers;
    assert.equal(options.method, "POST");
    const body = JSON.parse(options.body);
    assert.equal(body.voice.name, "vi-VN-Standard-A");
    assert.equal(body.audioConfig.audioEncoding, "MP3");
    return new Response(JSON.stringify({ audioContent: btoa("mp3-data") }), {
      headers: { "content-type": "application/json" }
    });
  };
  try {
    const response = await worker.fetch(new Request("https://audio.test/tts", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
      body: JSON.stringify({ provider: "google", text: "Xin chào Geed", voice: "vi-VN-Standard-A", speed: 0 })
    }), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.equal(await response.text(), "mp3-data");
    assert.match(calledUrl, /texttospeech\.googleapis\.com/);
    assert.equal(calledUrl.includes("test-google-secret"), false);
    assert.equal(calledHeaders["x-goog-api-key"], "test-google-secret");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("FPT AI Factory TTS sends the configured model and returns MP3 bytes", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes("/turnstile/v0/siteverify")) return new Response(JSON.stringify({ success: true, hostname: "geed-hardwin.vercel.app", action: "tts" }), { headers: { "content-type": "application/json" } });
    called = true;
    assert.equal(String(url), "https://fpt.example/tts");
    assert.equal(options.headers.Authorization, "Bearer test-fpt-secret");
    const body = JSON.parse(options.body);
    assert.equal(body.model, "FPT.TTS-ultra");
    assert.equal(body.input, "Xin chào Geed");
    assert.equal(body.response_format, "mp3");
    assert.equal(body.voice, undefined);
    return new Response("fpt-factory-mp3", { headers: { "content-type": "audio/mpeg" } });
  };
  try {
    const response = await worker.fetch(new Request("https://audio.test/tts", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
      body: JSON.stringify({ provider: "fpt", text: "Xin chào Geed", voice: "auto", speed: 1 })
    }), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.equal(await response.text(), "fpt-factory-mp3");
    assert.equal(called, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects invalid Google voice IDs and text over the provider request limit", async () => {
  const badVoice = await worker.fetch(new Request("https://audio.test/tts", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
    body: JSON.stringify({ provider: "google", text: "Xin chào", voice: "not-a-voice" })
  }), env);
  assert.equal(badVoice.status, 400);
  const tooLong = await worker.fetch(new Request("https://audio.test/tts", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
    body: JSON.stringify({ provider: "google", text: "x".repeat(5001), voice: "vi-VN-Standard-A" })
  }), env);
  assert.equal(tooLong.status, 400);
});


test("anonymous TTS.ai Piper returns Vietnamese MP3 without an API key", async () => {
  const originalFetch = globalThis.fetch;
  let calledUrl = "";
  let calledOptions = {};
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.includes("/turnstile/v0/siteverify")) {
      return new Response(JSON.stringify({ success: true, hostname: "geed-hardwin.vercel.app", action: "tts" }), { headers: { "content-type": "application/json" } });
    }
    calledUrl = target;
    calledOptions = options;
    return new Response("ttsai-piper-mp3", { headers: { "content-type": "audio/mpeg" } });
  };
  try {
    const response = await worker.fetch(new Request("https://audio.test/tts", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
      body: JSON.stringify({ provider: "ttsdotai", text: "Xin chào Geed", voice: "vi_VN-vivos-x_low", speed: 1 })
    }), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.equal(await response.text(), "ttsai-piper-mp3");
    assert.equal(calledUrl, "https://api.tts.ai/v1/tts/");
    assert.equal(calledOptions.headers.Authorization, undefined);
    const payload = JSON.parse(calledOptions.body);
    assert.equal(payload.model, "piper");
    assert.equal(payload.language, "vi");
    assert.equal(payload.voice, "vi_VN-vivos-x_low");
    assert.equal(payload.format, "mp3");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("TTS.ai WAV container is detected even when the upstream labels it as MP3", async () => {
  const originalFetch = globalThis.fetch;
  const wav = new Uint8Array(44);
  wav.set([0x52,0x49,0x46,0x46], 0);
  wav.set([0x57,0x41,0x56,0x45], 8);
  globalThis.fetch = async url => {
    if (String(url).includes("/turnstile/v0/siteverify")) {
      return new Response(JSON.stringify({ success: true, hostname: "geed-hardwin.vercel.app", action: "tts" }), { headers: { "content-type": "application/json" } });
    }
    return new Response(wav, { headers: { "content-type": "audio/mpeg" } });
  };
  try {
    const response = await worker.fetch(new Request("https://audio.test/tts", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
      body: JSON.stringify({ provider: "ttsdotai", text: "Xin chào Geed", voice: "vi_VN-vivos-x_low", speed: 1 })
    }), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/wav");
    assert.equal((await response.arrayBuffer()).byteLength, 44);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("anonymous TTS.ai queued jobs are polled and MP3 downloads are host-validated", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    const target = String(url);
    calls.push(target);
    if (target.includes("/turnstile/v0/siteverify")) {
      return new Response(JSON.stringify({ success: true, hostname: "geed-hardwin.vercel.app", action: "tts" }), { headers: { "content-type": "application/json" } });
    }
    if (target === "https://api.tts.ai/v1/tts/") {
      return new Response(JSON.stringify({ uuid: "job-123", status: "queued" }), { headers: { "content-type": "application/json" } });
    }
    if (target.includes("/v1/speech/results/")) {
      return new Response(JSON.stringify({ status: "completed", result_url: "https://cdn.tts.ai/job-123/output.mp3" }), { headers: { "content-type": "application/json" } });
    }
    if (target === "https://cdn.tts.ai/job-123/output.mp3") {
      return new Response("queued-piper-mp3", { headers: { "content-type": "audio/mpeg" } });
    }
    throw new Error("Unexpected upstream request " + target);
  };
  try {
    const response = await worker.fetch(new Request("https://audio.test/tts", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
      body: JSON.stringify({ provider: "ttsdotai", text: "Xin chào Geed", voice: "vi_VN-vivos-x_low", speed: 1 })
    }), env);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "queued-piper-mp3");
    assert.equal(calls.some(url => url.includes("/v1/speech/results/")), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("anonymous TTS.ai enforces the 500-character per-request free limit", async () => {
  const originalFetch = globalThis.fetch;
  let upstreamCalled = false;
  globalThis.fetch = async () => { upstreamCalled = true; throw new Error("must not call upstream"); };
  try {
    const response = await worker.fetch(new Request("https://audio.test/tts", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
      body: JSON.stringify({ provider: "ttsdotai", text: "x".repeat(501), voice: "vi_VN-vivos-x_low" })
    }), env);
    assert.equal(response.status, 413);
    assert.equal(upstreamCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Azure Speech F0 returns MP3 and safely escapes Vietnamese SSML", async () => {
  const originalFetch = globalThis.fetch;
  let calledUrl = "";
  let calledOptions = {};
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes("/turnstile/v0/siteverify")) return new Response(JSON.stringify({ success: true, hostname: "geed-hardwin.vercel.app", action: "tts" }), { headers: { "content-type": "application/json" } });
    calledUrl = String(url);
    calledOptions = options;
    return new Response("azure-mp3", { headers: { "content-type": "audio/mpeg" } });
  };
  try {
    const response = await worker.fetch(new Request("https://audio.test/tts", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
      body: JSON.stringify({ provider: "azure", text: "Xin chào <Geed> & bạn", voice: "vi-VN-HoaiMyNeural", speed: 1.1 })
    }), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "audio/mpeg");
    assert.equal(await response.text(), "azure-mp3");
    assert.equal(calledUrl, "https://southeastasia.tts.speech.microsoft.com/cognitiveservices/v1");
    assert.equal(calledOptions.headers["Ocp-Apim-Subscription-Key"], "test-azure-secret");
    assert.match(calledOptions.body, /Xin chào &lt;Geed&gt; &amp; bạn/);
    assert.match(calledOptions.body, /rate="\+10%"/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Azure Speech remains locked unless explicitly enabled", async () => {
  const locked = { GEED_ALLOWED_ORIGINS: origin, AZURE_SPEECH_KEY: "present-but-disabled", AZURE_SPEECH_REGION: "southeastasia" };
  const response = await worker.fetch(new Request("https://audio.test/tts", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
    body: JSON.stringify({ provider: "azure", text: "Xin chào", voice: "vi-VN-HoaiMyNeural" })
  }), locked);
  assert.equal(response.status, 503);
});


test("remote audio TTS uses an accessible visible Turnstile challenge on mobile", async () => {
  const source = await readFile(new URL("../lib/audio-workspace.mjs", import.meta.url), "utf8");
  assert.match(source, /aria-modal/);
  assert.match(source, /size:\s*"flexible"/);
  assert.match(source, /action:\s*"tts"/);
  assert.match(source, /Xác minh để tạo giọng nói/);
  assert.doesNotMatch(source, /left:-10000px[\s\S]{0,180}size:\s*"invisible"/);
});

test("voice workspace uses open-source KorvaTTS in the browser instead of a cloud TTS provider", async () => {
  const source = await readFile(new URL("../lib/audio-workspace.mjs", import.meta.url), "utf8");
  assert.match(source, /loadKorvaTts/);
  assert.match(source, /disposeKorvaTts/);
  assert.match(source, /storeGeneratedAudio\(activeAudioBlob, activeFilename\)/);
  assert.match(source, /generatePiperFallback/);
  assert.match(source, /provider: "ttsdotai"/);
  assert.match(source, /PIPER_MAX_TEXT_LENGTH = 500/);
  assert.match(source, /steps: Number\(byId\("audioQuality"\)\?\.value \|\| 8\)/);
  const runtime = await readFile(new URL("../lib/korvatts-browser.mjs", import.meta.url), "utf8");
  assert.match(runtime, /dogenthq\/KorvaTTS/);
  assert.match(runtime, /phuong_linh/);
  assert.match(runtime, /cache:\s*"no-store"/);
  const html = await readFile(new URL("../audio.html", import.meta.url), "utf8");
  assert.match(html, /Giọng nói Geed · Phương Linh/);
  assert.match(html, /id="sendAudioToEditor"/);
  assert.match(html, /id="audioSpeed"/);
  assert.match(html, /id="audioQuality"/);
  assert.match(html, /id="audioEngine"/);
  assert.match(html, /vi-VN-HoaiMyNeural/);
  assert.match(html, /vi-VN-NamMinhNeural/);
});


test("speech clarity exports valid normalized 16-bit PCM WAV without changing the original buffer", () => {
  const samples = Float32Array.from([0.5, -0.5]);
  const wav = encodePcmWav({
    numberOfChannels: 1,
    length: samples.length,
    sampleRate: 16000,
    getChannelData(channel) {
      assert.equal(channel, 0);
      return samples;
    }
  });
  const view = new DataView(wav);
  const ascii = (start, length) => String.fromCharCode(...new Uint8Array(wav, start, length));
  assert.equal(wav.byteLength, 48);
  assert.equal(ascii(0, 4), "RIFF");
  assert.equal(ascii(8, 4), "WAVE");
  assert.equal(ascii(12, 4), "fmt ");
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(ascii(36, 4), "data");
  assert.equal(view.getUint32(40, true), 4);
  assert.ok(view.getInt16(44, true) > 28000);
  assert.ok(view.getInt16(46, true) < -28000);
  assert.equal(samples[0], 0.5);
  assert.equal(samples[1], -0.5);
});

test("speech clarity rejects invalid audio buffers and empty blobs safely", async () => {
  assert.throws(() => encodePcmWav({ numberOfChannels: 4, length: 1, sampleRate: 16000, getChannelData: () => new Float32Array([0]) }), /không hợp lệ/);
  await assert.rejects(() => enhanceSpeechBlob(new Blob([])), /file âm thanh hợp lệ/);
});

test("generated TTS handoff imports a real audio file into the editor timeline player", async () => {
  const editor = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(editor, /async function consumeGeneratedAudioHandoff\(\)/);
  assert.match(editor, /takeGeneratedAudio\(transferId\)/);
  assert.match(editor, /transfer\.items\.add\(file\)/);
  assert.match(editor, /input\.dispatchEvent\(new Event\('change',\{bubbles:true\}\)\)/);
  assert.match(editor, /makeObject\('audio',\{name:file\.name,dataUrl:reader\.result,audioStartFrame:frame,audioOffsetFrame:0,inFrame:frame,outFrame:MAX,volume:\.8,fadeInFrames:0,fadeOutFrames:0\}\)/);
  assert.match(editor, /function syncAudioPlayback\(force=false\)/);
  assert.match(editor, /audioPlayers\.forEach\(p=>p\.pause\(\)\)/);
});


test("TTS fails closed when the Cloudflare rate-limit binding is missing", async () => {
  const { TTS_RATE_LIMITER, ...unprotectedEnv } = env;
  const response = await worker.fetch(new Request("https://audio.test/tts", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
    body: JSON.stringify({ provider: "azure", text: "Xin chào", voice: "vi-VN-HoaiMyNeural" })
  }), unprotectedEnv);
  assert.equal(response.status, 503);
});

test("TTS rate limits each client IP and returns Retry-After", async () => {
  const limitedEnv = { ...env, TTS_RATE_LIMITER: { limit: async ({ key }) => {
    assert.equal(key, "203.0.113.10");
    return { success: false };
  } } };
  const response = await worker.fetch(new Request("https://audio.test/tts", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
    body: JSON.stringify({ provider: "azure", text: "Xin chào", voice: "vi-VN-HoaiMyNeural" })
  }), limitedEnv);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "60");
});

test("TTS rejects non-JSON and oversized requests before provider access", async () => {
  const wrongType = await worker.fetch(new Request("https://audio.test/tts", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "text/plain", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
    body: "Xin chào"
  }), env);
  assert.equal(wrongType.status, 415);

  const oversized = await worker.fetch(new Request("https://audio.test/tts", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
    body: JSON.stringify({ provider: "azure", text: "x".repeat(25000), voice: "vi-VN-HoaiMyNeural" })
  }), env);
  assert.equal(oversized.status, 413);
});


test("TTS requires a verified Turnstile token with the expected hostname and action", async () => {
  const originalFetch = globalThis.fetch;
  let providerCalled = false;
  globalThis.fetch = async url => {
    if (String(url).includes("/turnstile/v0/siteverify")) {
      return new Response(JSON.stringify({ success: false, hostname: "attacker.example", action: "other" }), { headers: { "content-type": "application/json" } });
    }
    providerCalled = true;
    return new Response("unexpected");
  };
  try {
    const response = await worker.fetch(new Request("https://audio.test/tts", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "invalid-token" },
      body: JSON.stringify({ provider: "azure", text: "Xin chào", voice: "vi-VN-HoaiMyNeural" })
    }), env);
    assert.equal(response.status, 403);
    assert.equal(providerCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("status advertises that Turnstile and rate limiting are required without exposing secrets", async () => {
  const response = await worker.fetch(new Request("https://audio.test/status", { headers: { Origin: origin } }), env);
  const body = await response.json();
  assert.deepEqual(body.security, { turnstileRequired: true, rateLimitRequired: true, rateLimitBindingAvailable: true, azureF0RateLimitBindingAvailable: true, ttsAiRateLimitBindingAvailable: true });
  assert.equal(JSON.stringify(body).includes("test-turnstile-secret"), false);
});


test("TTS.ai fails closed when its dedicated shared limiter is missing", async () => {
  const { TTSAI_RATE_LIMITER, ...unprotectedEnv } = env;
  const response = await worker.fetch(new Request("https://audio.test/tts", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
    body: JSON.stringify({ provider: "ttsdotai", text: "Xin chào", voice: "vi_VN-vivos-x_low" })
  }), unprotectedEnv);
  assert.equal(response.status, 503);
});

test("TTS.ai shared limiter returns Retry-After when its location budget is exhausted", async () => {
  const limitedEnv = { ...env, TTSAI_RATE_LIMITER: { limit: async ({ key }) => {
    assert.equal(key, "ttsai-free-anonymous");
    return { success: false };
  } } };
  const originalFetch = globalThis.fetch;
  let upstreamCalled = false;
  globalThis.fetch = async () => { upstreamCalled = true; throw new Error("must not call upstream"); };
  try {
    const response = await worker.fetch(new Request("https://audio.test/tts", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
      body: JSON.stringify({ provider: "ttsdotai", text: "Xin chào", voice: "vi_VN-vivos-x_low" })
    }), limitedEnv);
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("Retry-After"), "60");
    assert.equal(upstreamCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Azure F0 fails closed when its dedicated limiter is missing", async () => {
  const { AZURE_F0_RATE_LIMITER, ...unprotectedEnv } = env;
  const response = await worker.fetch(new Request("https://audio.test/tts", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
    body: JSON.stringify({ provider: "azure", text: "Xin chào", voice: "vi-VN-HoaiMyNeural" })
  }), unprotectedEnv);
  assert.equal(response.status, 503);
});

test("Azure F0 dedicated limiter caps requests at its configured threshold", async () => {
  const limitedEnv = { ...env, AZURE_F0_RATE_LIMITER: { limit: async ({ key }) => {
    assert.equal(key, "azure-speech-f0");
    return { success: false };
  } } };
  const originalFetch = globalThis.fetch;
  let providerCalled = false;
  globalThis.fetch = async url => {
    if (String(url).includes("/turnstile/v0/siteverify")) return new Response(JSON.stringify({ success: true, hostname: "geed-hardwin.vercel.app", action: "tts" }), { headers: { "content-type": "application/json" } });
    providerCalled = true;
    return new Response("unexpected");
  };
  try {
    const response = await worker.fetch(new Request("https://audio.test/tts", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.10", "X-Turnstile-Token": "test-turnstile-token" },
      body: JSON.stringify({ provider: "azure", text: "Xin chào", voice: "vi-VN-HoaiMyNeural" })
    }), limitedEnv);
    assert.equal(response.status, 429);
    assert.equal(providerCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("audio workspace exposes distinct local, legacy Edge and Piper engines", async () => {
  const html = await readFile(new URL("../audio.html", import.meta.url), "utf8");
  const source = await readFile(new URL("../lib/audio-workspace.mjs", import.meta.url), "utf8");
  assert.match(html, /id="audioEngine"/);
  assert.match(html, /value="edge"/);
  assert.match(html, /value="piper"/);
  assert.match(html, /vi-VN-HoaiMyNeural/);
  assert.match(html, /vi-VN-NamMinhNeural/);
  assert.match(source, /generateRemoteSpeech\("edge"\)/);
  assert.match(source, /generateRemoteSpeech\("ttsdotai"\)/);
});
