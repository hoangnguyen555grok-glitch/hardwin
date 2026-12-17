const byId = id => document.getElementById(id);

export function parseYouTubeLink(raw) {
  const value = String(raw || "").trim();
  if (!value) throw new Error("Dán link YouTube vào trước nhé.");
  let url;
  try { url = new URL(value); } catch { throw new Error("Đường link chưa đúng định dạng."); }
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Link YouTube phải là HTTPS công khai.");
  const host = url.hostname.toLowerCase().replace(/^www[.]/, "");
  if (!["youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "youtube-nocookie.com"].includes(host)) {
    throw new Error("Hiện tại chỉ nhận đường link YouTube hoặc youtu.be.");
  }
  let videoId = "";
  if (host === "youtu.be") videoId = url.pathname.split("/").filter(Boolean)[0] || "";
  else {
    const parts = url.pathname.split("/").filter(Boolean);
    if (url.pathname === "/watch") videoId = url.searchParams.get("v") || "";
    else if (["embed", "shorts", "live", "v"].includes(parts[0])) videoId = parts[1] || "";
  }
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    throw new Error("Không tìm thấy mã video YouTube hợp lệ trong đường link.");
  }
  return { videoId, url: "https://www.youtube.com/watch?v=" + videoId };
}

function setStatus(message, state = "idle") {
  const node = byId("musicLibraryStatus");
  if (!node) return;
  node.textContent = message;
  node.dataset.state = state;
}

let items = [];
let activeVideoId = "";

function showPreview(item) {
  const preview = byId("musicPreview");
  const frame = byId("musicPreviewFrame");
  const title = byId("musicPreviewTitle");
  const link = byId("musicOpenYoutube");
  if (!preview || !frame || !item) return;
  activeVideoId = item.videoId;
  frame.src = "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(item.videoId) + "?rel=0";
  frame.title = "Nghe thử YouTube: " + item.title;
  title.textContent = item.title;
  link.href = item.url;
  preview.hidden = false;
  renderList();
}


function sendYouTubeToEditor(item) {
  if (!item || !/^[A-Za-z0-9_-]{11}$/.test(String(item.videoId || ""))) {
    setStatus("Đường link YouTube chưa hợp lệ.", "error");
    return;
  }
  const handoff = {
    videoId: item.videoId,
    url: item.url,
    title: String(item.title || "YouTube audio").slice(0, 120),
    source: "youtube"
  };
  try {
    // Only the video ID and display metadata cross tabs; no audio bytes are stored.
    sessionStorage.setItem("geedYoutubeAudioHandoff", JSON.stringify(handoff));
  } catch {
    setStatus("Trình duyệt đang chặn sessionStorage. Hãy cho phép lưu dữ liệu phiên để chuyển link vào Edit.", "error");
    return;
  }
  setStatus("Đang chuyển liên kết sang Edit. Không có tệp nhạc nào được tải lên.");
  window.location.assign("/index.html?youtubeAudioHandoff=1");
}

function renderList() {
  const list = byId("musicTrackList");
  const count = byId("musicTrackCount");
  const empty = byId("musicEmptyState");
  if (!list) return;
  list.replaceChildren();
  if (count) count.textContent = String(items.length) + " liên kết";
  if (empty) empty.hidden = items.length > 0;
  for (const item of items) {
    const card = document.createElement("article");
    card.className = "music-track-card" + (item.videoId === activeVideoId ? " selected" : "");
    const thumb = document.createElement("img");
    thumb.className = "music-track-thumb";
    thumb.src = "https://i.ytimg.com/vi/" + encodeURIComponent(item.videoId) + "/mqdefault.jpg";
    thumb.alt = "";
    thumb.loading = "lazy";
    thumb.referrerPolicy = "no-referrer";
    thumb.onerror = () => { thumb.hidden = true; };
    const details = document.createElement("div");
    details.className = "music-track-details";
    const name = document.createElement("strong");
    name.textContent = item.title;
    const meta = document.createElement("span");
    meta.textContent = "YouTube · chỉ lưu đường liên kết";
    details.append(name, meta);
    const actions = document.createElement("div");
    actions.className = "music-track-actions";
    const previewButton = document.createElement("button");
    previewButton.type = "button";
    previewButton.className = "music-mini-button";
    previewButton.textContent = "Nghe thử";
    previewButton.addEventListener("click", () => showPreview(item));
    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "music-mini-button music-add-to-edit";
    editButton.textContent = "Đưa vào Edit";
    editButton.addEventListener("click", () => sendYouTubeToEditor(item));
    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "music-mini-button quiet";
    removeButton.textContent = "Gỡ";
    removeButton.title = "Gỡ khỏi danh sách thử trong phiên này";
    removeButton.addEventListener("click", () => {
      items = items.filter(entry => entry.videoId !== item.videoId);
      if (activeVideoId === item.videoId) {
        activeVideoId = "";
        const frame = byId("musicPreviewFrame");
        if (frame) frame.src = "about:blank";
        if (byId("musicPreview")) byId("musicPreview").hidden = true;
      }
      renderList();
      setStatus("Đã gỡ liên kết khỏi danh sách thử trong phiên hiện tại.");
    });
    actions.append(previewButton, editButton, removeButton);
    card.append(thumb, details, actions);
    list.append(card);
  }
}

function addYouTubeLink() {
  const urlInput = byId("musicYoutubeUrl");
  const titleInput = byId("musicTrackTitle");
  try {
    const parsed = parseYouTubeLink(urlInput?.value);
    const existing = items.find(item => item.videoId === parsed.videoId);
    const item = existing || {
      ...parsed,
      title: String(titleInput?.value || "").trim().slice(0, 120) || "Video YouTube · " + parsed.videoId
    };
    if (!existing) items.unshift(item);
    showPreview(item);
    if (urlInput) urlInput.value = "";
    if (titleInput) titleInput.value = "";
    setStatus(existing ? "Liên kết đã có trong danh sách. Đang mở lại phần nghe thử." : "Đã thêm liên kết vào danh sách thử và mở khung YouTube.");
  } catch (error) {
    setStatus(error.message || "Không thể đọc đường link này.", "error");
    urlInput?.focus();
  }
}

function initMusicLibrary() {
  if (!byId("musicYoutubeUrl")) return;
  byId("musicAddLink")?.addEventListener("click", addYouTubeLink);
  byId("musicYoutubeUrl")?.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      addYouTubeLink();
    }
  });
  byId("musicClearList")?.addEventListener("click", () => {
    items = [];
    activeVideoId = "";
    if (byId("musicPreviewFrame")) byId("musicPreviewFrame").src = "about:blank";
    if (byId("musicPreview")) byId("musicPreview").hidden = true;
    renderList();
    setStatus("Đã xóa danh sách thử trong phiên hiện tại.");
  });
  renderList();
  const query = new URLSearchParams(window.location.search);
  if (query.get("section") === "music") byId("openMusicWorkspace")?.click();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initMusicLibrary, { once: true });
  else initMusicLibrary();
}
