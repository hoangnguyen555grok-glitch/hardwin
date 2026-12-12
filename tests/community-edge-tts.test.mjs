import test from "node:test";
import assert from "node:assert/strict";
import worker from "../cloudflare/audio-tts-worker.js";

const origin = "https://geed.example";
const baseEnv = {
  GEED_ALLOWED_ORIGINS: origin,
  TTS_RATE_LIMITER: { limit: async () => ({ success: true }) }
};

test("Edge TTS is disabled by default and not advertised", async () => {
  const response = await worker.fetch(new Request("https://audio.test/status", {
    headers: { Origin: origin }
  }), baseEnv);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.providers.edge, false);
});

test("Edge TTS reports enabled only after the explicit server flag", async () => {
  const response = await worker.fetch(new Request("https://audio.test/status", {
    headers: { Origin: origin }
  }), { ...baseEnv, EDGE_TTS_ENABLED: "true" });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.providers.edge, true);
});

test("Edge TTS synthesis is rejected when the server flag is off", async () => {
  const originalFetch = globalThis.fetch;
  let upstreamCalled = false;
  globalThis.fetch = async () => {
    upstreamCalled = true;
    throw new Error("upstream must not be called while Edge TTS is disabled");
  };
  try {
    const response = await worker.fetch(new Request("https://audio.test/tts", {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "CF-Connecting-IP": "203.0.113.10"
      },
      body: JSON.stringify({
        provider: "edge",
        text: "Xin chào Geed",
        voice: "vi-VN-HoaiMyNeural",
        speed: 1
      })
    }), { ...baseEnv, TTSAI_TTS_ENABLED: "true" });
    assert.equal(response.status, 503);
    assert.equal(upstreamCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Edge TTS rejects voice IDs outside the Vietnamese allowlist", async () => {
  const response = await worker.fetch(new Request("https://audio.test/tts", {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      "CF-Connecting-IP": "203.0.113.10"
    },
    body: JSON.stringify({
      provider: "edge",
      text: "Xin chào Geed",
      voice: "en-US-AriaNeural",
      speed: 1
    })
  }), { ...baseEnv, EDGE_TTS_ENABLED: "true", TTSAI_TTS_ENABLED: "true" });
  assert.equal(response.status, 400);
});
