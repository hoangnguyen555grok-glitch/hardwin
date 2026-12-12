const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const GOOGLE_VOICES = new Set(["vi-VN-Standard-A", "vi-VN-Standard-B", "vi-VN-Standard-C", "vi-VN-Standard-D"]);
const AZURE_VOICES = new Set(["vi-VN-HoaiMyNeural", "vi-VN-NamMinhNeural"]);
const TTSAI_VOICES = new Set(["vi_VN-vivos-x_low", "vi_VN-vais1000-medium"]);
const TTSAI_FALLBACK_VOICE = "vi_VN-vais1000-medium";
const TTSAI_VOICE_PATTERN = /^[A-Za-z0-9._-]{1,80}$/;
const COMMUNITY_VOICE_PATTERN = /^[\p{L}\p{N} ._:-]{1,80}$/u;
const VOICE_CATALOG_TTL_MS = 60 * 60 * 1000;
const COMMUNITY_TIMEOUT_MS = 55000;
const COMMUNITY_MAX_AUDIO_BYTES = 12 * 1024 * 1024;
const COMMUNITY_MAX_CHARACTERS = 1500;
const AUTO_ORDER = ["community", "azure", "google", "ttsdotai"];
const PROVIDER_NAMES = ["auto", "community", "fpt", "google", "azure", "ttsdotai"];
let ttsAiCatalog = { at: 0, voices: null };
const MAX_REQUEST_BYTES = 24000;
const RATE_LIMIT_WINDOW = 60;
function xmlEscape(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}

function allowedOrigin(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = String(env.GEED_ALLOWED_ORIGINS || "").split(",").map(value => value.trim()).filter(Boolean);
  return allowed.includes(origin) ? origin : null;
}

function withCors(response, origin) {
  const headers = new Headers(response.headers);
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type, X-Turnstile-Token");
    headers.set("Access-Control-Max-Age", "86400");
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function errorResponse(message, status = 400, headers = {}) {
  return json({ error: message }, status, headers);
}

async function verifyTurnstile(token, clientIp, env) {
  if (!env.TURNSTILE_SECRET_KEY || !token || token.length > 2048) return false;
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET_KEY);
  form.append("response", token);
  form.append("remoteip", clientIp);
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form
    });
    const result = await response.json().catch(() => ({}));
    return response.ok && result.success === true &&
      result.hostname === "geed-hardwin.vercel.app" && result.action === "tts";
  } catch {
    return false;
  }
}

async function fetchFpt(text, voice, speed, env) {
  if (env.FPT_TTS_ENABLED !== "true" || !env.FPT_TTS_API_KEY || !env.FPT_TTS_API_URL || !env.FPT_TTS_MODEL) {
    throw new Error("FPT AI Factory đang khóa để tránh phát sinh phí. Chỉ bật sau khi đã có voucher/hạn mức chi tiêu an toàn.");
  }
  const endpoint = new URL(env.FPT_TTS_API_URL);
  if (endpoint.protocol !== "https:") throw new Error("FPT TTS API URL phải dùng HTTPS.");
  const payload = {
    model: env.FPT_TTS_MODEL,
    input: text,
    speed: Math.max(0.75, Math.min(1.25, speed)),
    response_format: "mp3"
  };
  if (voice && voice !== "auto") payload.voice = voice;
  else if (env.FPT_TTS_DEFAULT_VOICE) payload.voice = env.FPT_TTS_DEFAULT_VOICE;
  const response = await fetch(endpoint.toString(), {
    method: "POST",
    headers: {
      "Authorization": "Bearer " + env.FPT_TTS_API_KEY,
      "Content-Type": "application/json",
      "Accept": "audio/mpeg"
    },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error("FPT AI Factory TTS lỗi HTTP " + response.status + (detail ? ": " + detail.slice(0, 240) : ""));
  }
  const type = response.headers.get("content-type") || "audio/mpeg";
  if (!type.startsWith("audio/") && type !== "application/octet-stream") {
    const detail = await response.text().catch(() => "");
    throw new Error("FPT AI Factory không trả file âm thanh: " + detail.slice(0, 240));
  }
  return new Response(response.body, { status: 200, headers: { "content-type": type, "cache-control": "no-store" } });
}
function decodeBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}


function detectAudioContentType(buffer, declaredType = "") {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45) {
    return "audio/wav";
  }
  if (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return "audio/mpeg";
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return "audio/mpeg";
  return declaredType.startsWith("audio/") ? declaredType : "";
}

async function fetchTtsAi(text, voice, speed) {
  if (text.length > 500) throw new Error("Gói TTS.ai miễn phí ẩn danh giới hạn 500 ký tự mỗi lượt. Hãy tách lời thoại thành các đoạn ngắn.");
  const selectedVoice = TTSAI_VOICE_PATTERN.test(voice) ? voice : TTSAI_FALLBACK_VOICE;
  const response = await fetch("https://api.tts.ai/v1/tts/", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "audio/mpeg, application/json" },
    body: JSON.stringify({
      model: "piper", language: "vi", text, voice: selectedVoice, format: "mp3",
      speed: Math.max(0.75, Math.min(1.25, speed))
    })
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error("TTS.ai từ chối yêu cầu (HTTP " + response.status + "). " + detail.slice(0, 180));
  }
  const contentType = response.headers.get("content-type") || "";
  if (contentType.startsWith("audio/") || contentType === "application/octet-stream") {
    const bytes = await response.arrayBuffer();
    if (!bytes.byteLength) throw new Error("TTS.ai trả về file âm thanh rỗng.");
    const detectedType = detectAudioContentType(bytes, contentType);
    if (!detectedType) throw new Error("TTS.ai trả về định dạng âm thanh không nhận diện được.");
    return new Response(bytes, { status: 200, headers: { "content-type": detectedType, "cache-control": "no-store" } });
  }
  const job = await response.json().catch(() => ({}));
  if (!job.uuid) throw new Error("TTS.ai không trả về MP3 hoặc mã tác vụ hợp lệ.");
  for (let attempt = 0; attempt < 24; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 1500));
    const poll = await fetch("https://api.tts.ai/v1/speech/results/?uuid=" + encodeURIComponent(job.uuid), {
      headers: { "Accept": "application/json" }
    });
    const result = await poll.json().catch(() => ({}));
    if (!poll.ok) throw new Error("TTS.ai không thể kiểm tra trạng thái tác vụ (HTTP " + poll.status + ").");
    if (result.status === "failed") throw new Error("TTS.ai không thể hoàn tất tác vụ tổng hợp.");
    if (result.status === "completed" && result.result_url) {
      const resultUrl = new URL(result.result_url);
      if (!["https://api.tts.ai", "https://cdn.tts.ai"].includes(resultUrl.origin)) throw new Error("TTS.ai trả về địa chỉ tải âm thanh không hợp lệ.");
      const download = await fetch(resultUrl.toString(), { headers: { "Accept": "audio/mpeg" } });
      if (!download.ok) throw new Error("Không tải được MP3 đã tạo từ TTS.ai (HTTP " + download.status + ").");
      const bytes = await download.arrayBuffer();
      if (!bytes.byteLength) throw new Error("TTS.ai trả về file âm thanh rỗng.");
      const detectedType = detectAudioContentType(bytes, download.headers.get("content-type") || "");
      if (!detectedType) throw new Error("TTS.ai trả về định dạng âm thanh không nhận diện được.");
      return new Response(bytes, { status: 200, headers: { "content-type": detectedType, "cache-control": "no-store" } });
    }
  }
  throw new Error("TTS.ai xử lý quá lâu. Hãy thử lại với một đoạn văn ngắn hơn.");
}

async function fetchAzure(text, voice, speed, env) {
  if (env.AZURE_TTS_ENABLED !== "true" || !env.AZURE_SPEECH_KEY || !env.AZURE_SPEECH_REGION) {
    throw new Error("Azure Speech đang khóa hoặc chưa cấu hình. Chỉ bật với tài nguyên F0 miễn phí.");
  }
  const region = String(env.AZURE_SPEECH_REGION).toLowerCase();
  if (!/^[a-z0-9-]+$/.test(region)) throw new Error("Azure Speech region không hợp lệ.");
  const selectedVoice = AZURE_VOICES.has(voice) ? voice : "vi-VN-HoaiMyNeural";
  const rate = Math.round((Math.max(0.75, Math.min(1.25, speed)) - 1) * 100);
  const rateText = (rate >= 0 ? "+" : "") + rate + "%";
  const ssml = '<speak version="1.0" xml:lang="vi-VN"><voice name="' + selectedVoice + '"><prosody rate="' + rateText + '">' + xmlEscape(text) + '</prosody></voice></speak>';
  const response = await fetch("https://" + region + ".tts.speech.microsoft.com/cognitiveservices/v1", {
    method: "POST",
    headers: {
      "Ocp-Apim-Subscription-Key": env.AZURE_SPEECH_KEY,
      "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3"
    },
    body: ssml
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error("Azure Speech lỗi HTTP " + response.status + (detail ? ": " + detail.slice(0, 240) : ""));
  }
  return new Response(response.body, { status: 200, headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } });
}

async function fetchGoogle(text, voice, speed, env) {
  const response = await fetch("https://texttospeech.googleapis.com/v1/text:synthesize", {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": env.GOOGLE_TTS_API_KEY },
    body: JSON.stringify({
      input: { text },
      voice: { languageCode: "vi-VN", name: voice },
      audioConfig: {
        audioEncoding: "MP3",
        speakingRate: Math.max(0.75, Math.min(1.25, speed))
      }
    })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.audioContent) {
    const detail = payload.error?.message || "Google Cloud TTS không tạo được âm thanh.";
    throw new Error(detail);
  }
  return new Response(decodeBase64(payload.audioContent), {
    status: 200,
    headers: { "content-type": "audio/mpeg", "cache-control": "no-store" }
  });
}


function qualityRank(id) {
  if (/medium|high/.test(id)) return 0;
  if (/(^|[-_])low/.test(id)) return 1;
  return 2;
}

function parseTtsAiCatalog(payload) {
  const list = Array.isArray(payload) ? payload : Array.isArray(payload?.voices) ? payload.voices : Array.isArray(payload?.results) ? payload.results : [];
  const seen = new Set();
  const voices = [];
  for (const item of list) {
    const id = typeof item === "string" ? item : item?.id || item?.voice_id || item?.voice || item?.name;
    if (typeof id !== "string" || !TTSAI_VOICE_PATTERN.test(id) || seen.has(id)) continue;
    if (!/^vi[_-]/i.test(id)) continue;
    seen.add(id);
    const label = typeof item === "object" && typeof item.label === "string" ? item.label.slice(0, 60) : id.replace(/^vi_VN-/, "");
    voices.push({ id, label, quality: qualityRank(id) });
  }
  return voices.sort((a, b) => a.quality - b.quality || a.id.localeCompare(b.id));
}

// Community voice list from api.tts.ai, cached for an hour; falls back to the built-in list.
async function loadTtsAiVoices() {
  const now = Date.now();
  if (ttsAiCatalog.voices && now - ttsAiCatalog.at < VOICE_CATALOG_TTL_MS) return ttsAiCatalog.voices;
  let voices = [];
  try {
    const response = await fetch("https://api.tts.ai/v1/voices/?model=piper&language=vi", { headers: { Accept: "application/json" } });
    if (response.ok) voices = parseTtsAiCatalog(await response.json().catch(() => null));
  } catch { /* use fallback */ }
  if (!voices.length) voices = [...TTSAI_VOICES].map(id => ({ id, label: id.replace(/^vi_VN-/, ""), quality: qualityRank(id) })).sort((a, b) => a.quality - b.quality);
  ttsAiCatalog = { at: now, voices };
  return voices;
}

function communityEndpoint(env) {
  if (env.COMMUNITY_TTS_ENABLED !== "true" || !env.COMMUNITY_TTS_URL) return null;
  let url;
  try { url = new URL(String(env.COMMUNITY_TTS_URL)); } catch { return null; }
  const host = url.hostname.toLowerCase();
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":") || host.startsWith("[");
  if (url.protocol !== "https:" || url.username || url.password || isIp ||
      host === "localhost" || !host.includes(".") || /\.(local|internal|localhost|lan)$/.test(host)) return null;
  if (!/\/v1\/audio\/speech\/?$/.test(url.pathname)) url.pathname = url.pathname.replace(/\/+$/, "") + "/v1/audio/speech";
  url.hash = "";
  return url;
}

function communityVoices(env) {
  const raw = String(env.COMMUNITY_TTS_VOICES || "").split(",").map(v => v.trim()).filter(v => COMMUNITY_VOICE_PATTERN.test(v));
  const fallback = env.COMMUNITY_TTS_DEFAULT_VOICE && COMMUNITY_VOICE_PATTERN.test(env.COMMUNITY_TTS_DEFAULT_VOICE) ? [env.COMMUNITY_TTS_DEFAULT_VOICE] : [];
  return [...new Set([...fallback, ...raw])];
}

async function fetchCommunity(text, voice, speed, env) {
  const endpoint = communityEndpoint(env);
  if (!endpoint) throw new Error("community disabled");
  if (text.length > COMMUNITY_MAX_CHARACTERS) throw new Error("community text too long");
  const chosen = COMMUNITY_VOICE_PATTERN.test(voice) && voice !== "auto" ? voice : (communityVoices(env)[0] || "");
  const payload = {
    model: env.COMMUNITY_TTS_MODEL || "tts-1", input: text, response_format: "mp3",
    speed: Math.max(0.75, Math.min(1.25, speed))
  };
  if (chosen) payload.voice = chosen;
  const headers = { "Content-Type": "application/json", "Accept": "audio/mpeg, audio/wav, application/octet-stream" };
  if (env.COMMUNITY_TTS_API_KEY) headers.Authorization = "Bearer " + env.COMMUNITY_TTS_API_KEY;
  const response = await fetch(endpoint.toString(), {
    method: "POST", headers, body: JSON.stringify(payload), redirect: "error",
    signal: AbortSignal.timeout(COMMUNITY_TIMEOUT_MS)
  });
  if (!response.ok) throw new Error("community HTTP " + response.status);
  const bytes = await response.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > COMMUNITY_MAX_AUDIO_BYTES) throw new Error("community audio size invalid");
  const type = detectAudioContentType(bytes, response.headers.get("content-type") || "");
  if (!type) throw new Error("community audio format unknown");
  return new Response(bytes, { status: 200, headers: { "content-type": type, "cache-control": "no-store" } });
}

function providerEnabled(provider, env) {
  switch (provider) {
    case "community": return Boolean(communityEndpoint(env));
    case "fpt": return env.FPT_TTS_ENABLED === "true" && Boolean(env.FPT_TTS_API_KEY && env.FPT_TTS_API_URL && env.FPT_TTS_MODEL);
    case "google": return env.GOOGLE_TTS_ENABLED === "true" && Boolean(env.GOOGLE_TTS_API_KEY);
    case "azure": return env.AZURE_TTS_ENABLED === "true" && Boolean(env.AZURE_SPEECH_KEY && env.AZURE_SPEECH_REGION);
    case "ttsdotai": return env.TTSAI_TTS_ENABLED === "true";
    default: return false;
  }
}

// Returns "ok" | "limited" | "missing" | "error". Providers with a shared free quota need their own limiter binding.
async function checkProviderLimit(provider, env) {
  const spec = provider === "ttsdotai" ? [env.TTSAI_RATE_LIMITER, "ttsai-free-anonymous"]
    : provider === "azure" ? [env.AZURE_F0_RATE_LIMITER, "azure-speech-f0"] : null;
  if (!spec) return "ok";
  const [binding, key] = spec;
  if (!binding || typeof binding.limit !== "function") return "missing";
  try { return (await binding.limit({ key })).success ? "ok" : "limited"; } catch { return "error"; }
}

const LIMIT_MESSAGES = {
  ttsdotai: { missing: "TTS.ai chưa có lớp giới hạn lưu lượng riêng. Yêu cầu đã bị chặn an toàn.", limited: "Nguồn Piper miễn phí đang nhận nhiều yêu cầu. Vui lòng đợi một phút rồi thử lại.", error: "Không xác minh được giới hạn lưu lượng TTS.ai. Yêu cầu đã bị chặn an toàn." },
  azure: { missing: "Azure F0 chưa có lớp giới hạn lưu lượng riêng. Yêu cầu đã bị chặn an toàn.", limited: "Azure F0 đang nhận nhiều yêu cầu. Vui lòng đợi một phút rồi thử lại.", error: "Không xác minh được hạn mức Azure F0. Yêu cầu đã bị chặn an toàn." }
};

async function synthesize(provider, text, voice, speed, env) {
  if (provider === "community") return fetchCommunity(text, voice, speed, env);
  if (provider === "fpt") return fetchFpt(text, voice, speed, env);
  if (provider === "google") return fetchGoogle(text, voice, speed, env);
  if (provider === "azure") return fetchAzure(text, voice, speed, env);
  return fetchTtsAi(text, voice, speed);
}

// Tries every enabled source, best quality first, until one returns audio.
async function synthesizeAuto(text, speed, env) {
  for (const provider of AUTO_ORDER) {
    if (!providerEnabled(provider, env)) continue;
    if (provider === "ttsdotai" && text.length > 500) continue;
    if (provider === "community" && text.length > COMMUNITY_MAX_CHARACTERS) continue;
    if (await checkProviderLimit(provider, env) !== "ok") continue;
    const voice = provider === "azure" ? "vi-VN-HoaiMyNeural" : provider === "google" ? "vi-VN-Standard-A" : provider === "ttsdotai" ? TTSAI_FALLBACK_VOICE : "auto";
    try {
      const audio = await synthesize(provider, text, voice, speed, env);
      const headers = new Headers(audio.headers);
      headers.set("X-TTS-Provider", provider);
      return new Response(audio.body, { status: 200, headers });
    } catch { /* next provider */ }
  }
  throw new Error("no provider produced audio");
}

export default {
  async fetch(request, env) {
    const origin = allowedOrigin(request, env);
    if (request.method === "OPTIONS") {
      if (!origin) return errorResponse("Origin không được phép.", 403);
      return withCors(new Response(null, { status: 204 }), origin);
    }
    if (!origin) return errorResponse("Origin không được phép. Hãy cấu hình GEED_ALLOWED_ORIGINS trong Worker.", 403);

    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/status") {
      const providers = {
        fpt: providerEnabled("fpt", env),
        google: providerEnabled("google", env),
        azure: providerEnabled("azure", env),
        ttsdotai: providerEnabled("ttsdotai", env),
        community: providerEnabled("community", env)
      };
      return withCors(json({
        providers: { ...providers, auto: AUTO_ORDER.some(name => providers[name]) },
        maxCharacters: 500,
        maxCharactersByProvider: { ttsdotai: 500, community: COMMUNITY_MAX_CHARACTERS, azure: 5000, google: 5000, fpt: 5000, auto: providers.community ? COMMUNITY_MAX_CHARACTERS : 500 },
        dailyCharactersPerIp: 5000,
        outputFormat: "mp3-or-wav",
        security: {
          turnstileRequired: Boolean(env.TURNSTILE_SECRET_KEY),
          rateLimitRequired: true,
          rateLimitBindingAvailable: Boolean(env.TTS_RATE_LIMITER && typeof env.TTS_RATE_LIMITER.limit === "function"),
          azureF0RateLimitBindingAvailable: Boolean(env.AZURE_F0_RATE_LIMITER && typeof env.AZURE_F0_RATE_LIMITER.limit === "function"),
          ttsAiRateLimitBindingAvailable: Boolean(env.TTSAI_RATE_LIMITER && typeof env.TTSAI_RATE_LIMITER.limit === "function")
        }
      }), origin);
    }
    if (request.method === "GET" && url.pathname === "/voices") {
      const voices = {
        ttsdotai: (await loadTtsAiVoices()).map(({ id, label }) => ({ id, label })),
        azure: [...AZURE_VOICES].map(id => ({ id, label: id.includes("HoaiMy") ? "Hoài My (nữ, neural)" : "Nam Minh (nam, neural)" })),
        google: [...GOOGLE_VOICES].map(id => ({ id, label: id.replace("vi-VN-", "") })),
        community: communityVoices(env).map(id => ({ id, label: id }))
      };
      return withCors(json({
        voices,
        licenses: {
          ttsdotai: "Gói miễn phí ẩn danh của TTS.ai chỉ dùng cá nhân, phi thương mại.",
          community: "Theo giấy phép của mô hình bạn tự lưu trữ (VieNeu-TTS: Apache-2.0).",
          azure: "Theo điều khoản Azure Speech của bạn.", google: "Theo điều khoản Google Cloud của bạn."
        }
      }, 200, { "cache-control": "public, max-age=300" }), origin);
    }
    if (request.method !== "POST" || url.pathname !== "/tts") {
      return withCors(errorResponse("Không tìm thấy endpoint.", 404), origin);
    }

    // Fail closed if the Cloudflare rate-limit binding is missing.
    const clientIp = request.headers.get("CF-Connecting-IP");
    if (!clientIp || !env.TTS_RATE_LIMITER || typeof env.TTS_RATE_LIMITER.limit !== "function") {
      return withCors(errorResponse("Dịch vụ TTS chưa có lớp bảo vệ lưu lượng. Vui lòng thử lại sau.", 503), origin);
    }
    try {
      const { success } = await env.TTS_RATE_LIMITER.limit({ key: clientIp });
      if (!success) return withCors(errorResponse("Bạn đã gửi quá nhiều yêu cầu. Vui lòng đợi một phút rồi thử lại.", 429, {
        "Retry-After": String(RATE_LIMIT_WINDOW)
      }), origin);
    } catch {
      return withCors(errorResponse("Không xác minh được giới hạn lưu lượng. Yêu cầu đã bị chặn an toàn.", 503), origin);
    }

    const contentType = request.headers.get("Content-Type") || "";
    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      return withCors(errorResponse("Chỉ chấp nhận yêu cầu JSON.", 415), origin);
    }
    const declaredLength = Number(request.headers.get("Content-Length") || 0);
    if (declaredLength > MAX_REQUEST_BYTES) {
      return withCors(errorResponse("Yêu cầu vượt quá dung lượng cho phép.", 413), origin);
    }

    if (!["community", "fpt", "google", "azure", "ttsdotai"].some(name => providerEnabled(name, env))) {
      return withCors(errorResponse("Chưa bật nhà cung cấp giọng đọc nào trên máy chủ.", 503), origin);
    }

    try {
      const rawBody = await request.text();
      if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
        return withCors(errorResponse("Yêu cầu vượt quá dung lượng cho phép.", 413), origin);
      }
      let body;
      try { body = JSON.parse(rawBody); }
      catch { return withCors(errorResponse("Dữ liệu JSON không hợp lệ."), origin); }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return withCors(errorResponse("Dữ liệu yêu cầu không hợp lệ."), origin);
      }
      const provider = PROVIDER_NAMES.includes(body?.provider) ? body.provider : null;
      const text = typeof body?.text === "string" ? body.text.trim() : "";
      const voice = typeof body?.voice === "string" ? body.voice : "";
      const speed = Number.isFinite(Number(body?.speed)) ? Number(body.speed) : 1;
      if (!provider) return withCors(errorResponse("Nhà cung cấp không hợp lệ."), origin);
      if (text.length < 3 || text.length > 5000) return withCors(errorResponse("Văn bản phải từ 3 đến 5.000 ký tự."), origin);
      if (provider === "auto") {
        if (!AUTO_ORDER.some(name => providerEnabled(name, env))) return withCors(errorResponse("Chưa có nguồn giọng nào sẵn sàng cho chế độ tự động.", 503), origin);
      } else if (!providerEnabled(provider, env)) {
        const locked = {
          fpt: "FPT AI Factory đang khóa hoặc chưa cấu hình đầy đủ. Chỉ bật khi đã có voucher/hạn mức an toàn.",
          ttsdotai: "TTS.ai Piper đang khóa trên máy chủ.",
          google: "Google TTS đang khóa hoặc chưa cấu hình đầy đủ. Chỉ bật sau khi đặt giới hạn chi tiêu.",
          azure: "Azure Speech đang khóa hoặc chưa cấu hình tài nguyên F0.",
          community: "Nguồn giọng cộng đồng đang khóa hoặc chưa cấu hình."
        };
        return withCors(errorResponse(locked[provider], 503), origin);
      }
      if (provider === "ttsdotai" && text.length > 500) return withCors(errorResponse("Gói TTS.ai miễn phí ẩn danh giới hạn 500 ký tự mỗi lượt.", 413), origin);
      if (provider === "community" && text.length > COMMUNITY_MAX_CHARACTERS) return withCors(errorResponse("Nguồn giọng cộng đồng giới hạn " + COMMUNITY_MAX_CHARACTERS + " ký tự mỗi lượt.", 413), origin);
      if (provider === "fpt" && voice !== "auto" && (typeof voice !== "string" || voice.length > 120)) return withCors(errorResponse("Mã giọng FPT không hợp lệ."), origin);
      if (provider === "google" && !GOOGLE_VOICES.has(voice)) return withCors(errorResponse("Giọng Google không hợp lệ."), origin);
      if (provider === "azure" && !AZURE_VOICES.has(voice)) return withCors(errorResponse("Giọng Azure không hợp lệ."), origin);
      if (provider === "ttsdotai") {
        const known = TTSAI_VOICES.has(voice) || (TTSAI_VOICE_PATTERN.test(voice) && (await loadTtsAiVoices()).some(item => item.id === voice));
        if (!known) return withCors(errorResponse("Giọng Piper tiếng Việt không hợp lệ."), origin);
      }
      if (provider === "community" && voice !== "auto" && !communityVoices(env).includes(voice)) return withCors(errorResponse("Giọng cộng đồng không hợp lệ."), origin);
      if (provider === "ttsdotai" || provider === "azure") {
        const state = await checkProviderLimit(provider, env);
        if (state !== "ok") {
          return withCors(errorResponse(LIMIT_MESSAGES[provider][state], state === "limited" ? 429 : 503,
            state === "limited" ? { "Retry-After": String(RATE_LIMIT_WINDOW) } : {}), origin);
        }
      }

      const turnstileToken = request.headers.get("X-Turnstile-Token") || "";
      if (!await verifyTurnstile(turnstileToken, clientIp, env)) {
        return withCors(errorResponse("Không xác minh được yêu cầu bảo mật. Hãy tải lại trang và thử lại.", 403), origin);
      }

      const audio = provider === "auto" ? await synthesizeAuto(text, speed, env) : await synthesize(provider, text, voice, speed, env);
      const headers = new Headers(audio.headers);
      headers.set("Access-Control-Allow-Origin", origin);
      headers.set("Vary", "Origin");
      headers.set("Access-Control-Expose-Headers", "Content-Type, X-TTS-Provider");
      headers.set("Cache-Control", "no-store");
      headers.set("X-Content-Type-Options", "nosniff");
      return new Response(audio.body, { status: audio.status, headers });
    } catch (error) {
      // Never return upstream provider details or credential-related diagnostics to browsers.
      return withCors(errorResponse("Nhà cung cấp giọng nói chưa thể xử lý yêu cầu. Vui lòng thử lại sau.", 502), origin);
    }
  }
};
