import "./supabase-auth.js";
import { getMaterialPreviewKind } from "./material-preview.mjs";
import { fetchAllMaterialPages } from "./material-library-data.mjs";

const $ = id => document.getElementById(id);
const grid = $("materialsGrid");
const dialog = $("materialDialog");
const form = $("materialForm");
const setupMessage = $("setupMessage");
let materials = [];
let state = { notionAvailable: false };
let loading = false;
let lastLoadedAt = 0;
let notionPreviewObserver = null;
const notionPreviewQueue = [];
let activeNotionPreviewLoads = 0;
const MAX_NOTION_PREVIEW_LOADS = 4;

function pumpNotionPreviewQueue() {
  while (activeNotionPreviewLoads < MAX_NOTION_PREVIEW_LOADS && notionPreviewQueue.length) {
    const task = notionPreviewQueue.shift();
    activeNotionPreviewLoads += 1;
    Promise.resolve().then(task).finally(() => {
      activeNotionPreviewLoads -= 1;
      pumpNotionPreviewQueue();
    });
  }
}

const metaPreviewQueue = [];
const META_PREVIEW_MIN_INTERVAL_MS = 12000;
let activeMetaPreviewLoads = 0;
let nextMetaPreviewAt = 0;
let metaPreviewTimer = null;

function pumpMetaPreviewQueue() {
  if (activeMetaPreviewLoads || !metaPreviewQueue.length || metaPreviewTimer) return;
  const delay = Math.max(0, nextMetaPreviewAt - Date.now());
  if (delay > 0) {
    metaPreviewTimer = setTimeout(() => {
      metaPreviewTimer = null;
      pumpMetaPreviewQueue();
    }, delay);
    return;
  }
  const task = metaPreviewQueue.shift();
  activeMetaPreviewLoads = 1;
  nextMetaPreviewAt = Date.now() + META_PREVIEW_MIN_INTERVAL_MS;
  Promise.resolve().then(task).finally(() => {
    activeMetaPreviewLoads = 0;
    pumpMetaPreviewQueue();
  });
}
function scheduleNotionPreview(img, box, item) {
  const load = () => {
    if (!img.isConnected || img.dataset.notionLoadQueued === "1") return;
    img.dataset.notionLoadQueued = "1";
    notionPreviewQueue.push(async () => {
      if (!img.isConnected) return;
      try {
        const headers = await authHeaders();
        const response = await fetch("/api/materials/file?id=" + encodeURIComponent(item.id), {
          headers, credentials: "same-origin"
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => ({}));
          throw new Error(payload.error || "Không tải được ảnh đã sao lưu.");
        }
        const blob = await response.blob();
        if (!blob.size) throw new Error("Tệp ảnh Notion đang trống.");
        if (!img.isConnected) return;
        img.src = URL.createObjectURL(blob);
      } catch {
        if (img.isConnected) {
          box.replaceChildren();
          box.classList.add("unavailable");
          box.textContent = "Không mở được bản ảnh Notion";
        }
      }
    });
    pumpNotionPreviewQueue();
  };

  if ("IntersectionObserver" in window) {
    if (!notionPreviewObserver) {
      const observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          entry.target.__geedLoadPreview?.();
        }
      }, { rootMargin: "240px 0px" });
      notionPreviewObserver = observer;
    }
    img.__geedLoadPreview = load;
    notionPreviewObserver.observe(img);
  } else {
    load();
  }
}


function isMetaAiShareUrl(raw) {
  try {
    const url = new URL(String(raw || ""));
    return url.protocol === "https:" &&
      (url.hostname === "meta.ai" || url.hostname === "www.meta.ai") &&
      /^\/share\/m\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

function scheduleMetaPreview(img, box, item) {
  const load = () => {
    if (!img.isConnected || img.dataset.metaLoadQueued === "1") return;
    img.dataset.metaLoadQueued = "1";
    metaPreviewQueue.push(async () => {
      if (!img.isConnected) return;
      try {
        const headers = await authHeaders();
        const sourceUrl = item.previewUrl || item.fileUrl;
        let response;
        let payload = {};
        for (let attempt = 0; attempt < 2; attempt += 1) {
          response = await fetch("/api/materials/meta-preview?format=image&url=" + encodeURIComponent(sourceUrl), {
            headers, credentials: "same-origin", cache: "no-store"
          });
          if (response.status !== 429 || attempt === 1) break;
          payload = await response.json().catch(() => ({}));
          const retryAfter = Number(response.headers.get("retry-after")) || 12;
          await new Promise(resolve => setTimeout(resolve, Math.max(12000, retryAfter * 1000)));
        }
        if (!response.ok) {
          payload = await response.json().catch(() => ({}));
          throw new Error(payload.error || "Meta chưa cung cấp được ảnh xem trước.");
        }
        const blob = await response.blob();
        if (!blob.size || !String(blob.type || "").toLowerCase().startsWith("image/")) {
          throw new Error("Geed nhận được dữ liệu xem trước không phải ảnh.");
        }
        if (img.isConnected) {
          const objectUrl = URL.createObjectURL(blob);
          img.dataset.metaObjectUrl = objectUrl;
          img.src = objectUrl;
        } else {
          throw new Error("Khung ảnh đã được làm mới trước khi tải xong.");
        }
      } catch (error) {
        if (img.isConnected) {
          box.replaceChildren();
          box.classList.add("unavailable");
          box.textContent = error.message || "Không thể dựng ảnh xem trước từ Meta";
        }
      }
    });
    pumpMetaPreviewQueue();
  };

  if ("IntersectionObserver" in window) {
    if (!notionPreviewObserver) {
      const observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          entry.target.__geedLoadPreview?.();
        }
      }, { rootMargin: "240px 0px" });
      notionPreviewObserver = observer;
    }
    img.__geedLoadPreview = load;
    notionPreviewObserver.observe(img);
  } else {
    load();
  }
}

const allowedTags = new Set(["Geed", "Runway", "Adobe", "Canva", "Video", "Audio", "AI"]);

function setStatus(id, text, good) {
  const node = $(id);
  node.textContent = text;
  node.className = "status " + (good ? "ok" : "warn");
}
async function authHeaders() {
  const token = await window.GeedHardwinAuth?.getAccessToken();
  if (token) return { authorization: "Bearer " + token };
  const operatorReady = await window.GeedHardwinAuth?.isOperatorAuthenticated?.();
  if (operatorReady) return {};
  throw new Error("Hãy đăng nhập Google hoặc mở phiên điều khiển riêng bằng biểu tượng chìa khóa.");
}
async function requestJson(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body) headers["content-type"] = "application/json";
  const response = await fetch(url, { ...options, headers, cache: "no-store" });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Yêu cầu chưa thành công.");
  return payload;
}
function showSetup(message) {
  setupMessage.classList.remove("hidden");
  setupMessage.textContent = message;
}
function hideSetup() {
  setupMessage.classList.add("hidden");
  setupMessage.textContent = "";
}
async function loadMaterials(options = {}) {
  if (loading) return;
  const quiet = options.quiet === true && materials.length > 0;
  if (quiet && Date.now() - lastLoadedAt < 5 * 60 * 1000) return;
  loading = true;
  if (!quiet) grid.innerHTML = '<div class="empty">Đang tải thư viện…</div>';
  try {
    const headers = await authHeaders();
    const result = await fetchAllMaterialPages(requestJson, headers, {
      onFirstPage: firstPage => {
        state = firstPage;
        materials = Array.isArray(firstPage.items) ? firstPage.items : [];
        setStatus("notionStatus", firstPage.notionAvailable ? "Notion: đã kết nối" : "Notion: chưa cấu hình", !!firstPage.notionAvailable);
        $("itemCount").textContent = materials.length.toLocaleString("vi-VN") + (firstPage.paginationLimited ? "+ (đang tải tiếp…)" : " vật liệu");
        renderMaterials();
      }
    });
    lastLoadedAt = Date.now();
    state = result;
    materials = Array.isArray(result.items) ? result.items : [];
    setStatus("notionStatus", result.notionAvailable ? "Notion: đã kết nối" : "Notion: chưa cấu hình", !!result.notionAvailable);
    const countLabel = materials.length.toLocaleString("vi-VN") + " vật liệu";
    $("itemCount").textContent = result.paginationLimited ? countLabel + " (đã tải một phần)" : countLabel;
    if (!result.notionAvailable) {
      showSetup("Cần kết nối Notion nội bộ và thêm GEED_NOTION_API_TOKEN trong Vercel. Xem docs/NOTION-MATERIAL-LIBRARY.md.");
    } else if (result.paginationLimited) {
      showSetup("Thư viện có rất nhiều mục. Geed đã tải " + countLabel + " đầu tiên để giữ trang hoạt động ổn định.");
    } else {
      hideSetup();
    }
    renderMaterials();
  } catch (error) {
    setStatus("notionStatus", "Notion: chưa tải được", false);
    showSetup(error.message);
    if (!quiet) grid.innerHTML = '<div class="empty">Chưa đọc được thư viện. Kiểm tra đăng nhập và cấu hình kết nối, sau đó bấm Làm mới.</div>';
  } finally {
    loading = false;
  }
}
function renderPreview(item) {
  const box = document.createElement("div");
  box.className = "preview";
  const url = item.previewUrl || item.fileUrl;
  const previewKind = getMaterialPreviewKind(item);
  const showUnavailable = message => {
    box.replaceChildren();
    box.classList.add("unavailable");
    box.textContent = message;
  };
  if (!url || !previewKind) {
    box.textContent = item.type === "Video" ? "▶" : ["Âm thanh", "Nhạc", "Giọng đọc", "Hiệu ứng âm thanh"].includes(item.type) ? "♫" : "▧";
    return box;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") throw new Error("Invalid URL");
    if (previewKind === "image") {
      const img = document.createElement("img");
      img.loading = "lazy";
      img.alt = item.name;
      if (item.storage === "Notion" && item.id) {
        img.addEventListener("error", () => {
          showUnavailable("Ảnh xem trước không khả dụng");
        }, { once: true });
        box.appendChild(img);
        scheduleNotionPreview(img, box, item);
      } else if (isMetaAiShareUrl(parsed.href)) {
        const pending = document.createElement("span");
        pending.className = "preview-status";
        pending.textContent = "Đang dựng ảnh từ Meta…";
        img.hidden = true;
        img.addEventListener("load", () => {
          img.hidden = false;
          pending.remove();
          if (img.dataset.metaObjectUrl) {
            URL.revokeObjectURL(img.dataset.metaObjectUrl);
            delete img.dataset.metaObjectUrl;
          }
        }, { once: true });
        img.addEventListener("error", () => {
          if (img.dataset.metaObjectUrl) {
            URL.revokeObjectURL(img.dataset.metaObjectUrl);
            delete img.dataset.metaObjectUrl;
          }
          showUnavailable("Meta chưa tải được ảnh. Hãy bấm Làm mới để thử lại.");
        }, { once: true });
        box.appendChild(pending);
        box.appendChild(img);
        scheduleMetaPreview(img, box, item);
      } else {
        img.addEventListener("error", () => {
          showUnavailable("Ảnh xem trước không khả dụng");
        }, { once: true });
        box.appendChild(img);
        img.src = parsed.href;
      }
    } else if (previewKind === "video") {
      const video = document.createElement("video");
      video.src = parsed.href;
      video.controls = true;
      video.preload = "metadata";
      video.addEventListener("error", () => {
        showUnavailable("Video xem trước không khả dụng");
      }, { once: true });
      box.appendChild(video);
    } else if (previewKind === "audio") {
      const audio = document.createElement("audio");
      audio.src = parsed.href;
      audio.controls = true;
      audio.addEventListener("error", () => {
        showUnavailable("Âm thanh xem trước không khả dụng");
      }, { once: true });
      box.appendChild(audio);
    }
  } catch {
    showUnavailable("Liên kết xem trước không hợp lệ");
  }
  return box;
}
function addSafeLink(container, href, label) {
  if (!href) return;
  try {
    const url = new URL(href);
    if (url.protocol !== "https:") return;
    const link = document.createElement("a");
    link.href = url.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = label;
    container.appendChild(link);
  } catch {}
}
const AUDIO_MATERIAL_TYPES = new Set(["Âm thanh", "Nhạc", "Giọng đọc", "Hiệu ứng âm thanh"]);

function supportsEditor(item) {
  if (AUDIO_MATERIAL_TYPES.has(item?.type)) return Boolean(item?.fileUrl || item?.previewUrl);
  return getMaterialPreviewKind(item) === "image" && Boolean(item?.previewUrl || item?.fileUrl);
}
function editorActionLabel(item) {
  const previewKind = getMaterialPreviewKind(item);
  if (previewKind === "image" && !["Hình ảnh", "Texture"].includes(item?.type)) {
    return "＋ Dùng ảnh xem trước trong Edit";
  }
  return "＋ Thêm vào Edit";
}
function transferMaterialToEditor(item, button) {
  if (!supportsEditor(item) || !item?.id || !(item.previewUrl || item.fileUrl)) return;
  try {
    sessionStorage.setItem("geedPrivateMaterialHandoff", String(item.id));
    if (button) {
      button.disabled = true;
      button.textContent = "Đang mở Edit…";
    }
    window.location.assign("/");
  } catch (error) {
    showSetup("Không thể chuyển vật liệu sang Edit. Hãy bật session storage trong trình duyệt rồi thử lại.");
  }
}

async function downloadNotionBackup(item, button) {
  if (!item?.id || item.storage !== "Notion" || !item.notionFileName) return;
  const originalLabel = button?.textContent || "↓ Tải bản sao Notion";
  if (button) { button.disabled = true; button.textContent = "Đang tải…"; }
  try {
    let headers = await authHeaders();
    const request = () => fetch("/api/materials/file?id=" + encodeURIComponent(item.id) + "&download=1", {
      method: "GET", headers, credentials: "same-origin", cache: "no-store"
    });
    let response = await request();
    if (response.status === 401 && window.GeedHardwinAuth?.getAccessToken) {
      const freshToken = await window.GeedHardwinAuth.getAccessToken({ forceRefresh: true });
      if (freshToken) { headers = { authorization: "Bearer " + freshToken }; response = await request(); }
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "Không tải được bản sao lưu Notion.");
    }
    const blob = await response.blob();
    if (!blob.size) throw new Error("Tệp sao lưu Notion đang trống.");
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = item.notionFileName || item.name || "geed-material";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    showSetup("Đã tải bản sao lưu Notion: " + (item.notionFileName || item.name) + ".");
  } catch (error) {
    showSetup(error.message || "Không thể tải bản sao lưu Notion.");
  } finally {
    if (button) { button.disabled = false; button.textContent = originalLabel; }
  }
}

function renderMaterials() {
  if (notionPreviewObserver) {
    notionPreviewObserver.disconnect();
    notionPreviewObserver = null;
  }
  const q = $("searchMaterials").value.trim().toLocaleLowerCase("vi");
  const type = $("filterType").value;
  const filtered = materials.filter(item => {
    if (type && item.type !== type) return false;
    const text = [item.name, item.note, item.type, ...(item.tags || []), ...(item.roles || [])].join(" ").toLocaleLowerCase("vi");
    return !q || text.includes(q);
  });
  grid.replaceChildren();
  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = materials.length ? "Không tìm thấy vật liệu phù hợp." : "Thư viện chưa có vật liệu. Bạn có thể tạo một dòng trực tiếp trong Notion: nhập tên ở “Vật liệu”, chọn “Loại”, rồi đính kèm ảnh/video/âm thanh ở “Tệp Notion”. Geed sẽ tự đồng bộ khi bạn quay lại trang hoặc trong khoảng 30 giây.";
    grid.appendChild(empty);
    return;
  }
  for (const item of filtered) {
    const card = document.createElement("article");
    card.className = "card";
    card.appendChild(renderPreview(item));
    const body = document.createElement("div");
    body.className = "cardbody";
    const name = document.createElement("strong");
    name.textContent = item.name || "Vật liệu không tên";
    body.appendChild(name);
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = [item.type, item.storage, item.license, item.format, item.sizeMb ? item.sizeMb + " MB" : ""].filter(Boolean).join(" · ");
    body.appendChild(meta);
    if (item.note) {
      const note = document.createElement("div");
      note.className = "note";
      note.textContent = item.note;
      body.appendChild(note);
    }
    const links = document.createElement("div");
    links.className = "cardlinks";
    if (supportsEditor(item)) {
      const use = document.createElement("button");
      use.type = "button";
      use.className = "use-editor";
      use.textContent = item.previewUrl || item.fileUrl ? editorActionLabel(item) : "Chưa có tệp";
      use.disabled = !(item.previewUrl || item.fileUrl);
      if (!use.disabled) use.addEventListener("click", () => transferMaterialToEditor(item, use));
      links.appendChild(use);
    }
    addSafeLink(links, item.url, "Mở trong Notion");
    if (item.storage === "Notion" && item.notionFileName) {
      const download = document.createElement("button");
      download.type = "button";
      download.className = "use-editor";
      download.textContent = "↓ Tải bản sao Notion";
      download.addEventListener("click", () => downloadNotionBackup(item, download));
      links.appendChild(download);
    } else {
      if (item.storage === "Notion" && !item.notionFileName) {
        const hint = document.createElement("span");
        hint.className = "meta";
        hint.textContent = "Chưa đính kèm tệp";
        links.appendChild(hint);
      }
      addSafeLink(links, item.fileUrl, "Mở tệp");
    }
    addSafeLink(links, item.sourceUrl, "Nguồn");
    body.appendChild(links);
    card.appendChild(body);
    grid.appendChild(card);
  }
}
$("newMaterial").addEventListener("click", () => {
  if (!state.notionAvailable) {
    showSetup("Cần kết nối Notion với Geed trước khi lưu mục mới. Xem docs/NOTION-MATERIAL-LIBRARY.md.");
    return;
  }
  form.reset();
  dialog.showModal();
});
$("closeMaterial").addEventListener("click", () => dialog.close());
$("cancelMaterial").addEventListener("click", () => dialog.close());
form.addEventListener("submit", async event => {
  event.preventDefault();
  const save = $("saveMaterial");
  save.disabled = true;
  save.textContent = "Đang lưu…";
  try {
    const data = new FormData(form);
    const rawTags = String(data.get("tags") || "").split(",").map(v => v.trim()).filter(v => allowedTags.has(v));
    const payload = {
      name: data.get("name"),
      type: data.get("type"),
      roles: data.get("role") ? [data.get("role")] : [],
      sourceUrl: data.get("sourceUrl"),
      fileUrl: data.get("fileUrl"),
      previewUrl: data.get("previewUrl"),
      format: data.get("format"),
      resolution: data.get("resolution"),
      sizeMb: Number(data.get("sizeMb")),
      durationSeconds: Number(data.get("durationSeconds")),
      tags: rawTags,
      note: data.get("note"),
      license: data.get("license")
    };
    const auth = await authHeaders();
    const result = await requestJson("/api/materials", {
      method: "POST",
      headers: auth,
      body: JSON.stringify(payload)
    });
    dialog.close();
    await loadMaterials();
    if (result.item?.notionFileName || result.item?.storage === "Notion") {
      showSetup("Đã lưu vật liệu và sao lưu ảnh thành công vào thuộc tính “Tệp Notion”. Geed sẽ dùng bản sao này để hiển thị, không phụ thuộc link ảnh nguồn còn hạn hay không.");
    } else if (result.assetUploadWarning) {
      showSetup("Đã tạo mục vật liệu nhưng chưa sao lưu được ảnh vào Notion: " + result.assetUploadWarning + " Link nguồn vẫn được giữ nguyên. Bạn có thể đính kèm ảnh vào thuộc tính “Tệp Notion” rồi bấm “Làm mới”.");
    } else if (result.item?.url) {
      showSetup("Đã tạo mục vật liệu. Mục này chưa có tệp ảnh đính kèm; hãy tải ảnh lên thuộc tính “Tệp Notion” rồi bấm “Làm mới”.");
    }
  } catch (error) {
    showSetup(error.message);
  } finally {
    save.disabled = false;
    save.textContent = "Lưu vật liệu";
  }
});
$("refreshMaterials").addEventListener("click", () => loadMaterials());
$("searchMaterials").addEventListener("input", renderMaterials);
$("filterType").addEventListener("change", renderMaterials);
window.addEventListener("geed-auth-change", () => loadMaterials());
window.addEventListener("focus", () => {
  if (document.visibilityState === "visible") loadMaterials({ quiet: true });
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") loadMaterials({ quiet: true });
});
window.setInterval(() => {
  if (document.visibilityState === "visible") loadMaterials({ quiet: true });
}, 30000);
await loadMaterials();
