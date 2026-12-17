export function youtubeVideoId(input) {
  const raw = String(input || "").trim();
  if (!raw) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  let id = null;
  if (host === "youtu.be") id = url.pathname.split("/").filter(Boolean)[0] || null;
  else if (["youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com"].includes(host)) {
    const parts = url.pathname.split("/").filter(Boolean);
    if (url.pathname === "/watch") id = url.searchParams.get("v");
    else if (["embed", "shorts", "live", "v"].includes(parts[0])) id = parts[1] || null;
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

export function normalizeDirectAudioUrl(input) {
  const raw = String(input || "").trim();
  if (!raw) throw new Error("Hãy dán URL tệp âm thanh.");
  let url;
  try { url = new URL(raw); } catch { throw new Error("Đường dẫn âm thanh không hợp lệ."); }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
    throw new Error("Tệp âm thanh phải có URL HTTPS công khai, không chứa thông tin đăng nhập.");
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") ||
      host.endsWith(".local") || host.endsWith(".internal") ||
      host.endsWith(".test") || host.endsWith(".invalid") ||
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":")) {
    throw new Error("Chỉ chấp nhận máy chủ HTTPS công khai.");
  }
  if (url.hash) url.hash = "";
  return url.href;
}
