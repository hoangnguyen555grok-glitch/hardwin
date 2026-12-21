const IMAGE_EXTENSIONS = new Set(["avif", "bmp", "gif", "jpe", "jpeg", "jpg", "png", "svg", "webp"]);
const VIDEO_EXTENSIONS = new Set(["m4v", "mov", "mp4", "ogv", "webm"]);
const AUDIO_EXTENSIONS = new Set(["aac", "flac", "m4a", "mp3", "oga", "ogg", "opus", "wav", "weba"]);

const AUDIO_TYPES = new Set(["Âm thanh", "Nhạc", "Giọng đọc", "Hiệu ứng âm thanh"]);
const NON_IMAGE_SOURCE_EXTENSIONS = new Set([
  "fla", "moho", "zip", "rar", "7z", "psd", "ai", "pdf",
  "blend", "obj", "fbx", "glb", "gltf", "ttf", "otf", "woff", "woff2"
]);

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
  const type = typeof item.type === "string" ? item.type : "";

  // A dedicated preview link is authoritative. If it has no file extension,
  // GEED treats it as an image candidate and lets the server validate its MIME.
  if (previewUrl) {
    const extension = extensionFromUrl(previewUrl);
    if (extension && IMAGE_EXTENSIONS.has(extension)) return "image";
    if (extension && VIDEO_EXTENSIONS.has(extension)) return "video";
    if (extension && AUDIO_EXTENSIONS.has(extension)) return "audio";
    return "image";
  }

  const extension = fileUrl ? extensionFromUrl(fileUrl) : null;
  if (extension && IMAGE_EXTENSIONS.has(extension)) return "image";
  if (extension && VIDEO_EXTENSIONS.has(extension)) return "video";
  if (extension && AUDIO_EXTENSIONS.has(extension)) return "audio";

  if (type === "Hình ảnh" || type === "Texture") return "image";
  if (type === "Video") return "video";
  if (AUDIO_TYPES.has(type)) return "audio";

  const formatExtension = (String(item.format || "").toLowerCase().match(/\\.([a-z0-9]+)/) || [])[1] || "";
  if (NON_IMAGE_SOURCE_EXTENSIONS.has(extension || formatExtension)) return null;

  // Extensionless direct downloads can still be images. The server-side
  // image proxy checks the real response MIME and rejects non-image content.
  if (fileUrl) return "image";
  return null;
}
