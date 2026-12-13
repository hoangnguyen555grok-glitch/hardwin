const IMAGE_EXTENSIONS = new Set(["avif", "bmp", "gif", "jpe", "jpeg", "jpg", "png", "svg", "webp"]);
const VIDEO_EXTENSIONS = new Set(["m4v", "mov", "mp4", "ogv", "webm"]);
const AUDIO_EXTENSIONS = new Set(["aac", "flac", "m4a", "mp3", "oga", "ogg", "opus", "wav", "weba"]);

const AUDIO_TYPES = new Set(["Âm thanh", "Nhạc", "Giọng đọc", "Hiệu ứng âm thanh"]);

function extensionFromUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    const match = url.pathname.toLowerCase().match(/\.([a-z0-9]+)$/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function getMaterialPreviewKind(item = {}) {
  const previewUrl = typeof item.previewUrl === "string" ? item.previewUrl.trim() : "";
  const fileUrl = typeof item.fileUrl === "string" ? item.fileUrl.trim() : "";
  const url = previewUrl || fileUrl;
  const type = typeof item.type === "string" ? item.type : "";
  const extension = url ? extensionFromUrl(url) : null;

  // The preview URL is often a cover image even when the source file is FLA/MOHO
  // and the Notion "Loại" property is "Khác". Detect the actual preview format first.
  if (extension && IMAGE_EXTENSIONS.has(extension)) return "image";
  if (extension && VIDEO_EXTENSIONS.has(extension)) return "video";
  if (extension && AUDIO_EXTENSIONS.has(extension)) return "audio";

  if (type === "Hình ảnh" || type === "Texture") return "image";
  if (type === "Video") return "video";
  if (AUDIO_TYPES.has(type)) return "audio";

  // "Link xem trước" is an explicit preview field. For other material types,
  // use it as an image preview unless its URL identified a playable media type.
  if (previewUrl && extensionFromUrl(previewUrl) !== null) return null;
  if (previewUrl) return "image";
  return null;
}
