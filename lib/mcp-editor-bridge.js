(() => {
  "use strict";

  if (window.__geedMcpEditorBridgeLoaded) return;
  window.__geedMcpEditorBridgeLoaded = true;

  const SUPABASE_URL = "https://rdzitdoarrfjugzogkrf.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_yywGTcsZLFA33hUw5Yl8sw_nAbdS5zB";
  const HEARTBEAT_MS = 10_000;
  const POLL_MS = 1800;
  const SESSION_STALE_MS = 120_000;
  const MAX_FRAME_BYTES = 180 * 1024;

  let screenShareStream = null;
  let screenShareVideo = null;
  let screenSharePanel = null;
  let screenShareStatus = null;
  let screenShareStartButton = null;
  let screenShareStopButton = null;
  let screenShareToggleButton = null;
  let screenShareCollapsed = true;
  let userId = null;
  let sessionId = null;
  let bridgeAuthMode = "google";
  let heartbeatTimer = null;
  let pollTimer = null;
  let pollBusy = false;
  let lastCleanupAt = 0;
  let stopped = true;

  function newId() {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, "0"));
    return hex.slice(0, 4).join("") + "-" + hex.slice(4, 6).join("") + "-" +
      hex.slice(6, 8).join("") + "-" + hex.slice(8, 10).join("") + "-" + hex.slice(10).join("");
  }

  async function tokenHeaders(extra = {}) {
    const auth = window.GeedHardwinAuth;
    if (!auth || typeof auth.getAccessToken !== "function") throw new Error("GEED authentication is not ready.");
    const token = await auth.getAccessToken();
    if (!token) throw new Error("Sign in with Google in GEED to enable the MCP editor bridge.");
    return {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      authorization: "Bearer " + token,
      accept: "application/json",
      ...extra
    };
  }

  async function operatorRequest(action, payload = {}) {
    const response = await fetch("/api/mcp-editor/bridge", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ action, sessionId, ...payload }),
      cache: "no-store",
      signal: AbortSignal.timeout(12_000)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Cầu nối phiên điều khiển không phản hồi.");
    return result;
  }

  async function rest(path, options = {}) {
    const headers = await tokenHeaders(options.headers || {});
    const response = await fetch(SUPABASE_URL + "/rest/v1/" + path, {
      ...options,
      headers,
      cache: "no-store",
      signal: options.signal || AbortSignal.timeout(12_000)
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const message = payload?.message || payload?.hint || payload?.error || "Supabase editor bridge request failed.";
      throw new Error(String(message).slice(0, 500));
    }
    return payload;
  }

  function isScreenShareActive() {
    return Boolean(
      screenShareStream &&
      screenShareVideo &&
      screenShareStream.getVideoTracks().some(track => track.readyState === "live")
    );
  }

  function sharedPageSnapshot() {
    const resourceDocument = window.GeedResourceHost?.getDocument?.();
    const pageDocument = resourceDocument || document;
    const pageLocation = resourceDocument?.location || window.location;
    const visible = element => {
      if (!element || element.nodeType !== 1) return false;
      const style = pageDocument.defaultView.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" &&
        Number(style.opacity || 1) > 0 && rect.width > 0 && rect.height > 0;
    };
    const text = (value, max = 500) => String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
    const headings = Array.from(pageDocument.querySelectorAll("h1,h2,h3"))
      .filter(visible).slice(0, 30).map(node => text(node.innerText || node.textContent));
    const controls = Array.from(pageDocument.querySelectorAll("button,a,input,select,textarea,[role=button]"))
      .filter(visible).slice(0, 100).map((node, index) => ({
        index,
        tag: node.tagName.toLowerCase(),
        role: node.getAttribute("role") || "",
        label: text(node.getAttribute("aria-label") || node.innerText || node.textContent || node.getAttribute("placeholder") || node.name || node.id),
        href: node.tagName === "A" ? node.href : "",
        type: node.tagName === "INPUT" ? node.type : "",
        disabled: Boolean(node.disabled),
        id: text(node.id),
        name: text(node.getAttribute("name"))
      }));
    const main = pageDocument.querySelector("main,[role=main]") || pageDocument.body;
    return {
      page: {
        title: pageDocument.title,
        url: pageLocation.href,
        path: pageLocation.pathname,
        kind: pageLocation.pathname === "/materials.html" ? "materials-library" :
          pageLocation.pathname === "/library.html" ? "community-library" :
          pageLocation.pathname === "/audio.html" ? "audio-library" : "geed-page",
        headings,
        text: text(main.innerText || main.textContent, 12000),
        controls
      }
    };
  }

  function resourcePageDocument() {
    const host = window.GeedResourceHost;
    const frame = host?.getFrame?.();
    const doc = host?.getDocument?.();
    if (!frame || !doc || !frame.isConnected || !doc.defaultView) throw new Error("Mở một trang tài nguyên GEED trước khi thao tác.");
    const url = new URL(doc.location.href);
    if (url.origin !== window.location.origin || !["/materials.html", "/library.html", "/audio.html"].includes(url.pathname)) throw new Error("Trang hiện tại không nằm trong danh sách tài nguyên GEED được phép.");
    return { doc, url, host };
  }

  function resourceControlElements(doc) {
    const visible = element => {
      const style = doc.defaultView.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity || 1) > 0 && rect.width > 0 && rect.height > 0;
    };
    return Array.from(doc.querySelectorAll("button,a,input,select,textarea,[role=button]")).filter(visible).slice(0, 100);
  }

  async function operateResourcePage(args = {}) {
    const operation = String(args.operation || "");
    if (operation === "close") {
      window.GeedResourceHost?.close?.();
      return { verified: true, operation, page: { path: window.location.pathname, url: window.location.href } };
    }
    if (operation === "navigate") {
      const path = String(args.path || "");
      if (!["/materials.html", "/library.html", "/audio.html"].includes(path)) throw new Error("Chỉ được điều hướng giữa Thư viện cá nhân, Kho cộng đồng và Âm nhạc GEED.");
      if (!window.GeedResourceHost?.open?.(path)) throw new Error("GEED không mở được trang tài nguyên được yêu cầu.");
      let current = null;
      for (let attempt = 0; attempt < 80; attempt++) {
        try {
          const candidate = resourcePageDocument().url;
          if (candidate.pathname === path) { current = candidate; break; }
        } catch {}
        await new Promise(resolve => window.setTimeout(resolve, 100));
      }
      if (!current) throw new Error("Trang tài nguyên chưa tải xong hoặc không phản hồi.");
      return { verified: true, operation, page: { path: current.pathname, url: current.href } };
    }
    const { doc, url } = resourcePageDocument();
    if (operation === "click") {
      const index = args.controlIndex;
      if (!Number.isInteger(index) || index < 0 || index >= 100) throw new Error("controlIndex phải là chỉ số hợp lệ từ lần inspect gần nhất.");
      const target = resourceControlElements(doc)[index];
      if (!target || target.disabled) throw new Error("Không tìm thấy điều khiển đang hiển thị hoặc điều khiển đã bị khóa.");
      const label = [target.getAttribute("aria-label"), target.getAttribute("title"), target.innerText, target.textContent, target.id, target.getAttribute("data-action")].filter(Boolean).join(" ").trim();
      if (/(delete|remove|trash|logout|log out|sign out|xóa|gỡ bỏ|đăng xuất|làm trống)/i.test(label)) throw new Error("Thao tác có khả năng xóa dữ liệu hoặc đăng xuất bị chặn.");
      if (!["BUTTON", "A"].includes(target.tagName) && target.getAttribute("role") !== "button") throw new Error("Chỉ có thể click nút hoặc liên kết hiển thị; dùng setValue cho trường nhập liệu.");
      if (target.tagName === "A") {
        const link = new URL(target.href, url.href);
        if (link.origin !== window.location.origin || !["/materials.html", "/library.html", "/audio.html"].includes(link.pathname) || target.target === "_blank" || target.hasAttribute("download")) throw new Error("Liên kết ngoài, tải tệp hoặc trang không nằm trong GEED bị chặn.");
      }
      target.click();
      await new Promise(resolve => window.setTimeout(resolve, 200));
      const current = resourcePageDocument().url;
      return { verified: true, operation, clicked: { index, label }, page: { path: current.pathname, url: current.href } };
    }
    if (operation === "setValue") {
      const index = args.controlIndex;
      if (!Number.isInteger(index) || index < 0 || index >= 100) throw new Error("controlIndex không hợp lệ.");
      const target = resourceControlElements(doc)[index];
      if (!target || target.disabled || !["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) throw new Error("Điều khiển được chọn không phải trường nhập liệu đang hoạt động.");
      if (["password", "file", "hidden"].includes(target.type)) throw new Error("Không cho phép thao tác với trường mật khẩu, tệp hoặc trường ẩn.");
      if (target.type === "checkbox" || target.type === "radio") {
        if (typeof args.checked !== "boolean") throw new Error("Trường checkbox/radio cần checked dạng boolean.");
        target.checked = args.checked;
      } else {
        if (typeof args.value !== "string" || args.value.length > 2000) throw new Error("Giá trị nhập phải là văn bản tối đa 2.000 ký tự.");
        target.value = args.value;
      }
      target.dispatchEvent(new doc.defaultView.Event("input", { bubbles: true }));
      target.dispatchEvent(new doc.defaultView.Event("change", { bubbles: true }));
      return { verified: true, operation, control: { index, tag: target.tagName.toLowerCase(), value: ["checkbox", "radio"].includes(target.type) ? target.checked : String(target.value).slice(0, 200) }, page: { path: url.pathname } };
    }
    if (operation === "scroll") {
      const deltaY = args.deltaY;
      if (typeof deltaY !== "number" || !Number.isFinite(deltaY) || Math.abs(deltaY) > 1600) throw new Error("deltaY phải nằm trong khoảng -1.600 đến 1.600 pixel.");
      const target = doc.scrollingElement || doc.documentElement;
      const before = target.scrollTop;
      target.scrollBy({ top: deltaY, behavior: "auto" });
      return { verified: true, operation, scrollTopBefore: before, scrollTopAfter: target.scrollTop, page: { path: url.pathname } };
    }
    throw new Error("Thao tác trang không được hỗ trợ. Dùng navigate, click, setValue hoặc scroll.");
  }
  function editorSnapshot() {
    const bridge = window.GeedHardwinBridge;
    const hasEditor = Boolean(bridge && typeof bridge.getAgentSnapshot === "function");
    const snapshot = hasEditor ? bridge.getAgentSnapshot() : sharedPageSnapshot();
    const state = snapshot && typeof snapshot === "object" ? snapshot : {};
    return {
      ...state,
      pageContext: {
        ...(state.pageContext && typeof state.pageContext === "object" ? state.pageContext : {}),
        title: document.title,
        url: location.href,
        path: location.pathname,
        surface: hasEditor ? "editor" : "resource-page",
        visible: document.visibilityState === "visible"
      },
      visualPreview: {
        ...(state.visualPreview && typeof state.visualPreview === "object" ? state.visualPreview : {}),
        screenShareActive: isScreenShareActive(),
        captureMode: "on-demand"
      }
    };
  }

  function updateScreenSharePanel(message) {
    const active = isScreenShareActive();
    if (screenShareStatus) {
      screenShareStatus.textContent = message || (active ? "Đang chia sẻ tab GEED" : "Chưa chia sẻ màn hình");
      screenShareStatus.style.color = active ? "#9de3bf" : "#aebbd0";
    }
    if (screenShareStartButton) {
      screenShareStartButton.disabled = active;
      screenShareStartButton.textContent = active ? "Đang chia sẻ" : "Bật chia sẻ tab";
    }
    if (screenShareStopButton) screenShareStopButton.disabled = !active;
    if (screenShareToggleButton) {
      screenShareToggleButton.textContent = screenShareCollapsed ? "Mở" : "Thu gọn";
      screenShareToggleButton.setAttribute("aria-expanded", String(!screenShareCollapsed));
    }
    if (screenSharePanel) {
      screenSharePanel.style.width = screenShareCollapsed
        ? "min(250px,calc(100vw - 28px))"
        : "min(330px,calc(100vw - 28px))";
      if (screenShareStatus) screenShareStatus.hidden = screenShareCollapsed;
      if (screenShareStartButton) screenShareStartButton.hidden = screenShareCollapsed;
      if (screenShareStopButton) screenShareStopButton.hidden = screenShareCollapsed || !active;
      const note = screenSharePanel.querySelector("[data-geed-share-note]");
      if (note) note.hidden = screenShareCollapsed;
    }
  }

  function ensureScreenSharePanel() {
    if (screenSharePanel && screenSharePanel.isConnected) return;
    const panel = document.createElement("aside");
    panel.id = "geed-live-screen-share";
    panel.setAttribute("role", "region");
    panel.setAttribute("aria-label", "GEED live visual preview");
    panel.style.cssText = [
      "position:fixed", "right:14px", "bottom:14px", "z-index:19999",
      "width:min(250px,calc(100vw - 28px))", "padding:9px 10px",
      "background:#17202c", "color:#edf2f8", "border:1px solid #52647c",
      "border-radius:11px", "box-shadow:0 8px 24px #0008",
      "font:12px/1.4 Inter,ui-sans-serif,system-ui,sans-serif"
    ].join(";");
    const header = document.createElement("div");
    header.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px";
    const heading = document.createElement("div");
    heading.textContent = "GEED · Chia sẻ màn hình";
    heading.style.cssText = "font-weight:700;min-width:0";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.textContent = "Mở";
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-label", "Mở bảng chia sẻ màn hình");
    toggle.style.cssText = "flex:none;border:1px solid #526174;background:#263241;color:#e4edf8;border-radius:7px;padding:5px 9px;cursor:pointer";
    toggle.addEventListener("click", () => {
      screenShareCollapsed = !screenShareCollapsed;
      updateScreenSharePanel();
    });
    header.append(heading, toggle);

    const status = document.createElement("div");
    status.textContent = "Chưa chia sẻ màn hình";
    status.style.cssText = "color:#aebbd0;margin:7px 0 8px";
    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:7px";
    const start = document.createElement("button");
    start.type = "button";
    start.textContent = "Bật chia sẻ tab";
    start.style.cssText = "flex:1;border:1px solid #5d91e8;background:#315f9f;color:white;border-radius:7px;padding:7px 9px;cursor:pointer";
    const stopButton = document.createElement("button");
    stopButton.type = "button";
    stopButton.textContent = "Dừng";
    stopButton.disabled = true;
    stopButton.style.cssText = "border:1px solid #526174;background:#263241;color:#e4edf8;border-radius:7px;padding:7px 10px;cursor:pointer";
    const note = document.createElement("div");
    note.dataset.geedShareNote = "true";
    note.textContent = "Chọn thẻ trình duyệt GEED trong hộp thoại Chrome. Chỉ gửi một khung hình khi ChatGPT yêu cầu; không tạo file ảnh trên máy.";
    note.style.cssText = "color:#96a5b9;font-size:10px;margin-top:8px";
    start.addEventListener("click", () => { void startScreenShare(); });
    stopButton.addEventListener("click", () => stopScreenShare("Đã dừng chia sẻ tab."));
    actions.append(start, stopButton);
    panel.append(header, status, actions, note);
    document.body.appendChild(panel);
    screenSharePanel = panel;
    screenShareStatus = status;
    screenShareStartButton = start;
    screenShareStopButton = stopButton;
    screenShareToggleButton = toggle;
    updateScreenSharePanel();
  }

  function stopScreenShare(message = "Đã dừng chia sẻ tab.", { skipHeartbeat = false } = {}) {
    const stream = screenShareStream;
    const video = screenShareVideo;
    screenShareStream = null;
    screenShareVideo = null;
    if (video) {
      try { video.pause(); } catch {}
      video.srcObject = null;
      video.remove();
    }
    if (stream) stream.getTracks().forEach(track => {
      try { track.stop(); } catch {}
    });
    updateScreenSharePanel(message);
    if (!skipHeartbeat && sessionId && !stopped) void heartbeat();
  }

  async function startScreenShare() {
    ensureScreenSharePanel();
    if (isScreenShareActive()) return;
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== "function") {
      updateScreenSharePanel("Trình duyệt này chưa hỗ trợ chia sẻ màn hình.");
      return;
    }
    updateScreenSharePanel("Đang chờ bạn chọn tab GEED…");
    if (screenShareStartButton) screenShareStartButton.disabled = true;
    try {
      // Called directly from the user's click. Screen-capture permission is never silent.
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 1, max: 2 },
          displaySurface: "browser"
        },
        audio: false,
        preferCurrentTab: true,
        selfBrowserSurface: "include",
        surfaceSwitching: "exclude"
      });
      // Track the stream immediately so every later failure can stop its tracks.
      screenShareStream = stream;
      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error("Không nhận được luồng hình ảnh từ tab đã chọn.");
      const settings = track.getSettings ? track.getSettings() : {};
      if (settings.displaySurface && settings.displaySurface !== "browser") {
        stream.getTracks().forEach(item => item.stop());
        throw new Error("Hãy chọn đúng thẻ trình duyệt GEED, không chọn toàn bộ màn hình hoặc cửa sổ.");
      }
      const video = document.createElement("video");
      video.autoplay = true;
      video.muted = true;
      video.playsInline = true;
      video.setAttribute("aria-hidden", "true");
      video.style.cssText = "position:fixed;left:-10000px;top:-10000px;width:1px;height:1px;opacity:0;pointer-events:none";
      video.srcObject = stream;
      document.body.appendChild(video);
      screenShareVideo = video;
      await video.play();
      track.addEventListener("ended", () => {
        stopScreenShare("Trình duyệt đã kết thúc chia sẻ tab.");
      }, { once: true });
      updateScreenSharePanel("Đang chia sẻ tab GEED · chờ yêu cầu xem hình");
      await heartbeat();
    } catch (error) {
      stopScreenShare(
        error?.name === "NotAllowedError" || error?.name === "AbortError"
          ? "Bạn chưa cấp quyền chia sẻ tab."
          : String(error?.message || "Không thể bắt đầu chia sẻ tab."),
        { skipHeartbeat: true }
      );
    } finally {
      if (screenShareStartButton && !isScreenShareActive()) screenShareStartButton.disabled = false;
    }
  }

  async function captureLiveScreenFrame() {
    if (!isScreenShareActive() || !screenShareVideo) {
      throw new Error("Chưa bật chia sẻ màn hình. Hãy bấm “Bật chia sẻ tab” trong GEED trước.");
    }
    const video = screenShareVideo;
    const sourceWidth = Number(video.videoWidth || 0);
    const sourceHeight = Number(video.videoHeight || 0);
    if (!sourceWidth || !sourceHeight || video.readyState < 2) {
      throw new Error("Luồng chia sẻ chưa sẵn sàng. Hãy chờ hình ảnh hiện ổn định rồi thử lại.");
    }
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Không thể tạo bộ đệm hình ảnh tạm thời trong trình duyệt.");
    const maxWidths = [1280, 960, 720];
    const qualities = [0.56, 0.44, 0.34];
    for (const maxWidth of maxWidths) {
      const scale = Math.min(1, maxWidth / sourceWidth);
      const width = Math.max(1, Math.round(sourceWidth * scale));
      const height = Math.max(1, Math.round(sourceHeight * scale));
      canvas.width = width;
      canvas.height = height;
      context.drawImage(video, 0, 0, width, height);
      for (const quality of qualities) {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
        if (!blob || blob.size > MAX_FRAME_BYTES) continue;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = "";
        for (let offset = 0; offset < bytes.length; offset += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
        }
        return {
          verified: true,
          frame: {
            data: window.btoa(binary),
            mimeType: "image/jpeg",
            width,
            height,
            byteLength: blob.size,
            capturedAt: new Date().toISOString()
          }
        };
      }
    }
    throw new Error("Khung hình vẫn quá lớn sau khi nén. Hãy thu nhỏ cửa sổ GEED rồi thử lại.");
  }

  async function heartbeat() {
    if (stopped || !sessionId || !userId || document.visibilityState !== "visible") return;
    try {
      const state = editorSnapshot();
      if (bridgeAuthMode === "operator") {
        await operatorRequest("heartbeat", { editorState: state });
      } else {
        await rest(
          "mcp_editor_sessions?session_id=eq." + encodeURIComponent(sessionId),
          {
            method: "PATCH",
            headers: { "content-type": "application/json", prefer: "return=minimal" },
            body: JSON.stringify({ editor_state: state, last_seen_at: new Date().toISOString() })
          }
        );
      }
    } catch (error) {
      console.warn("GEED MCP editor heartbeat paused:", error?.message || error);
    }
  }

  async function updateCommand(commandId, status, fields = {}) {
    if (bridgeAuthMode === "operator") {
      await operatorRequest("complete", { commandId, status, ...fields });
      return;
    }
    await rest(
      "mcp_editor_commands?id=eq." + encodeURIComponent(commandId) + "&session_id=eq." + encodeURIComponent(sessionId),
      {
        method: "PATCH",
        headers: { "content-type": "application/json", prefer: "return=minimal" },
        body: JSON.stringify({ status, ...fields, updated_at: new Date().toISOString() })
      }
    );
  }

  async function processOneCommand() {
    if (stopped || pollBusy || !sessionId || !userId || document.visibilityState !== "visible") return;
    pollBusy = true;
    try {
      let command = null;
      if (bridgeAuthMode === "operator") {
        const polled = await operatorRequest("poll");
        command = polled.command || null;
      } else {
        const now = new Date().toISOString();
        const rows = await rest(
          "mcp_editor_commands?select=id,tool,arguments,status,created_at&session_id=eq." +
            encodeURIComponent(sessionId) + "&status=eq.queued&expires_at=gt." +
            encodeURIComponent(now) + "&order=created_at.asc&limit=1",
          { method: "GET" }
        );
        command = Array.isArray(rows) ? rows[0] : null;
        if (!command) return;
        const claimed = await rest(
          "mcp_editor_commands?id=eq." + encodeURIComponent(command.id) +
            "&session_id=eq." + encodeURIComponent(sessionId) + "&status=eq.queued",
          {
            method: "PATCH",
            headers: { "content-type": "application/json", prefer: "return=representation" },
            body: JSON.stringify({ status: "running", updated_at: new Date().toISOString() })
          }
        );
        if (!Array.isArray(claimed) || claimed.length !== 1) return;
      }
      if (!command) return;

      try {
        const bridge = window.GeedHardwinBridge;
        let result;
        if (command.tool === "captureEditorFrame") {
          result = await captureLiveScreenFrame();
        } else if (command.tool === "inspect" && window.GeedResourceHost?.getDocument?.()) {
          result = { verified: true, page: sharedPageSnapshot() };
        } else if (command.tool === "operateResourcePage") {
          result = await operateResourcePage(command.arguments || {});
        } else if (bridge && typeof bridge.executeAgentAction === "function") {
          result = await bridge.executeAgentAction({
            tool: command.tool,
            args: command.arguments || {}
          });
        } else if (command.tool === "inspect") {
          result = { verified: true, page: sharedPageSnapshot() };
        } else {
          throw new Error("Trang này chỉ hỗ trợ xem màn hình và kiểm tra nội dung; thao tác chỉnh sửa chỉ khả dụng trong trình dựng GEED.");
        }
        if (result?.cancelled) {
          await updateCommand(command.id, "cancelled", { result: { cancelled: true, verified: false } });
        } else if (result?.verified === true) {
          await updateCommand(command.id, "succeeded", { result });
        } else {
          throw new Error("The editor did not verify the requested action.");
        }
      } catch (error) {
        await updateCommand(command.id, "failed", {
          error: String(error?.message || error || "Editor action failed").slice(0, 1900)
        }).catch(updateError => console.error("GEED MCP could not save action error:", updateError));
      }
      await heartbeat();
    } catch (error) {
      console.warn("GEED MCP command polling paused:", error?.message || error);
    } finally {
      pollBusy = false;
    }
  }

  async function cleanupExpiredRows() {
    if (Date.now() - lastCleanupAt < 60_000 || stopped || bridgeAuthMode === "operator") return;
    lastCleanupAt = Date.now();
    const cutoff = new Date().toISOString();
    await rest("mcp_editor_commands?expires_at=lt." + encodeURIComponent(cutoff), {
      method: "DELETE",
      headers: { prefer: "return=minimal" }
    }).catch(() => {});
    const stale = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    await rest("mcp_editor_sessions?last_seen_at=lt." + encodeURIComponent(stale), {
      method: "DELETE",
      headers: { prefer: "return=minimal" }
    }).catch(() => {});
  }

  async function registerSession(nextUserId) {
    userId = nextUserId;
    sessionId = newId();
    const initialState = editorSnapshot();
    if (bridgeAuthMode === "operator") {
      await operatorRequest("register", { editorState: initialState });
    } else {
      await rest("mcp_editor_sessions?on_conflict=session_id", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          prefer: "resolution=merge-duplicates,return=minimal"
        },
        body: JSON.stringify({
          session_id: sessionId,
          user_id: userId,
          editor_state: initialState,
          last_seen_at: new Date().toISOString()
        })
      });
    }
    stopped = false;
    ensureScreenSharePanel();
    heartbeatTimer = window.setInterval(heartbeat, HEARTBEAT_MS);
    pollTimer = window.setInterval(() => {
      void processOneCommand();
      void cleanupExpiredRows();
    }, POLL_MS);
    await heartbeat();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        void heartbeat();
        void processOneCommand();
      }
    });
    return true;
  }

  function stop() {
    stopped = true;
    stopScreenShare("GEED đã ngắt phiên đăng nhập.", { skipHeartbeat: true });
    if (heartbeatTimer) window.clearInterval(heartbeatTimer);
    if (pollTimer) window.clearInterval(pollTimer);
    heartbeatTimer = null;
    pollTimer = null;
    userId = null;
    sessionId = null;
    bridgeAuthMode = "google";
  }

  async function syncAuth() {
    try {
      const auth = window.GeedHardwinAuth;
      const identity = auth && typeof auth.getBridgeIdentity === "function"
        ? await auth.getBridgeIdentity()
        : null;
      if (!identity?.id || !["google", "operator"].includes(identity.mode)) {
        stop();
        return;
      }
      if (identity.id === userId && identity.mode === bridgeAuthMode && !stopped) return;
      stop();
      bridgeAuthMode = identity.mode;
      await registerSession(identity.id);
    } catch (error) {
      stop();
      console.warn("GEED MCP editor bridge could not start:", error?.message || error);
    }
  }

  window.addEventListener("geed-auth-change", event => {
    if (event.detail?.authenticated === true && event.detail?.user?.id) {
      void syncAuth();
    } else {
      stop();
    }
  });

  window.addEventListener("geed-auth-ready", () => void syncAuth());
  window.addEventListener("pagehide", () => {
    if (!sessionId || stopped) return;
    const staleAt = new Date(Date.now() - SESSION_STALE_MS).toISOString();
    void rest("mcp_editor_sessions?session_id=eq." + encodeURIComponent(sessionId), {
      method: "PATCH",
      headers: { "content-type": "application/json", prefer: "return=minimal" },
      body: JSON.stringify({ last_seen_at: staleAt })
    }).catch(() => {});
    stop();
  });

  void syncAuth();
})();
