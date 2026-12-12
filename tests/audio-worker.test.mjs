import test from "node:test";
import assert from "node:assert/strict";
import worker from "../cloudflare/audio-tts-worker.js";

const origin = "https://geed.example";
const ok = { limit: async () => ({ success: true }) };
const baseEnv = { GEED_ALLOWED_ORIGINS: origin, TURNSTILE_SECRET_KEY: "s", TTS_RATE_LIMITER: ok, TTSAI_RATE_LIMITER: ok, AZURE_F0_RATE_LIMITER: ok };
const turnstileOk = () => new Response(JSON.stringify({ success: true, hostname: "geed-hardwin.vercel.app", action: "tts" }), { headers: { "content-type": "application/json" } });
const mp3 = () => new Response(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0]), { headers: { "content-type": "audio/mpeg" } });

function post(body, env) {
  return worker.fetch(new Request("https://audio.test/tts", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.9", "X-Turnstile-Token": "t" },
    body: JSON.stringify(body)
  }), env);
}
async function withFetch(handler, run) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    calls.push({ url: target, options });
    if (target.includes("/turnstile/")) return turnstileOk();
    return handler(target, options);
  };
  try { return await run(calls); } finally { globalThis.fetch = original; }
}

const communityEnv = { ...baseEnv, COMMUNITY_TTS_ENABLED: "true", COMMUNITY_TTS_URL: "https://viet.example.hf.space", COMMUNITY_TTS_API_KEY: "k", COMMUNITY_TTS_VOICES: "Bích Ngọc,Thục Đoan" };

test("community provider is closed unless enabled with a safe https URL", async () => {
  for (const url of ["http://viet.example.com", "https://127.0.0.1", "https://localhost", "https://[::1]", "https://user:pw@viet.example.com", "https://intranet", "https://box.local"]) {
    const response = await worker.fetch(new Request("https://audio.test/status", { headers: { Origin: origin } }), { ...baseEnv, COMMUNITY_TTS_ENABLED: "true", COMMUNITY_TTS_URL: url });
    assert.equal((await response.json()).providers.community, false, url);
  }
  const off = await worker.fetch(new Request("https://audio.test/status", { headers: { Origin: origin } }), { ...baseEnv, COMMUNITY_TTS_URL: "https://viet.example.com" });
  assert.equal((await off.json()).providers.community, false);
});

test("community provider calls an OpenAI-compatible endpoint with the selected voice", async () => {
  await withFetch(() => mp3(), async calls => {
    const response = await post({ provider: "community", text: "Xin chào Geed", voice: "Bích Ngọc", speed: 1 }, communityEnv);
    assert.equal(response.status, 200);
    const call = calls.find(c => c.url.includes("/v1/audio/speech"));
    assert.equal(call.url, "https://viet.example.hf.space/v1/audio/speech");
    assert.equal(call.options.headers.Authorization, "Bearer k");
    const payload = JSON.parse(call.options.body);
    assert.equal(payload.input, "Xin chào Geed");
    assert.equal(payload.voice, "Bích Ngọc");
    assert.equal(call.options.redirect, "error");
  });
});

test("community provider rejects voices that are not on the configured list", async () => {
  await withFetch(() => { throw new Error("no upstream"); }, async () => {
    const response = await post({ provider: "community", text: "Xin chào", voice: "../../etc" }, communityEnv);
    assert.equal(response.status, 400);
  });
});

test("auto mode falls back from a failing community server to the next source and hides errors", async () => {
  const env = { ...communityEnv, TTSAI_TTS_ENABLED: "true" };
  await withFetch(target => {
    if (target.includes("viet.example")) return new Response("secret upstream detail", { status: 500 });
    if (target === "https://api.tts.ai/v1/tts/") return mp3();
    throw new Error("unexpected " + target);
  }, async calls => {
    const response = await post({ provider: "auto", text: "Xin chào Geed", voice: "auto" }, env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-tts-provider"), "ttsdotai");
    assert.deepEqual(calls.filter(c => !c.url.includes("turnstile")).map(c => new URL(c.url).hostname), ["viet.example.hf.space", "api.tts.ai"]);
  });
  await withFetch(() => new Response("secret upstream detail", { status: 500 }), async () => {
    const response = await post({ provider: "auto", text: "Xin chào Geed" }, communityEnv);
    assert.equal(response.status, 502);
    assert.equal((await response.text()).includes("secret"), false);
  });
});

test("auto mode verifies Turnstile only once and skips TTS.ai for long text", async () => {
  const env = { ...communityEnv, TTSAI_TTS_ENABLED: "true" };
  await withFetch(target => target.includes("viet.example") ? new Response("", { status: 500 }) : mp3(), async calls => {
    const response = await post({ provider: "auto", text: "a".repeat(800) }, env);
    assert.equal(response.status, 502);
    assert.equal(calls.filter(c => c.url.includes("turnstile")).length, 1);
    assert.equal(calls.some(c => c.url.includes("api.tts.ai")), false);
  });
});

test("auto mode is unavailable with nothing enabled", async () => {
  const response = await post({ provider: "auto", text: "Xin chào" }, baseEnv);
  assert.equal(response.status, 503);
});

test("/voices builds a quality-ranked TTS.ai catalog and falls back when the API fails", async () => {
  const env = { ...baseEnv, TTSAI_TTS_ENABLED: "true" };
  await withFetch(() => new Response(JSON.stringify({ voices: [{ id: "vi_VN-vivos-x_low" }, { id: "vi_VN-vais1000-medium" }, { id: "en_US-lessac" }, { id: "vi_VN-x/../bad" }] }), { headers: { "content-type": "application/json" } }), async () => {
    const body = await (await worker.fetch(new Request("https://audio.test/voices", { headers: { Origin: origin } }), env)).json();
    const ids = body.voices.ttsdotai.map(v => v.id);
    assert.deepEqual(ids, ["vi_VN-vais1000-medium", "vi_VN-vivos-x_low"]);
    assert.match(body.licenses.ttsdotai, /phi thương mại/);
    assert.deepEqual(body.voices.azure.map(v => v.id), ["vi-VN-HoaiMyNeural", "vi-VN-NamMinhNeural"]);
  });
});

test("TTS.ai accepts the better medium voice", async () => {
  const env = { ...baseEnv, TTSAI_TTS_ENABLED: "true" };
  await withFetch(() => mp3(), async calls => {
    const response = await post({ provider: "ttsdotai", text: "Xin chào", voice: "vi_VN-vais1000-medium" }, env);
    assert.equal(response.status, 200);
    const call = calls.find(c => c.url === "https://api.tts.ai/v1/tts/");
    assert.equal(JSON.parse(call.options.body).voice, "vi_VN-vais1000-medium");
  });
});
