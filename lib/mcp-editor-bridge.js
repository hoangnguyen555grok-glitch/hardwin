(() => {
  "use strict";

  if (window.__geedMcpEditorBridgeLoaded) return;
  window.__geedMcpEditorBridgeLoaded = true;

  const SUPABASE_URL = "https://rdzitdoarrfjugzogkrf.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_yywGTcsZLFA33hUw5Yl8sw_nAbdS5zB";
  const HEARTBEAT_MS = 10_000;
  const POLL_MS = 1800;
  const SESSION_STALE_MS = 120_000;

  let userId = null;
  let sessionId = null;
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

  function editorSnapshot() {
    const bridge = window.GeedHardwinBridge;
    if (!bridge || typeof bridge.getAgentSnapshot !== "function") return {};
    const snapshot = bridge.getAgentSnapshot();
    return snapshot && typeof snapshot === "object" ? snapshot : {};
  }

  async function heartbeat() {
    if (stopped || !sessionId || !userId) return;
    try {
      const state = editorSnapshot();
      await rest(
        "mcp_editor_sessions?session_id=eq." + encodeURIComponent(sessionId),
        {
          method: "PATCH",
          headers: { "content-type": "application/json", prefer: "return=minimal" },
          body: JSON.stringify({
            editor_state: state,
            last_seen_at: new Date().toISOString()
          })
        }
      );
    } catch (error) {
      console.warn("GEED MCP editor heartbeat paused:", error?.message || error);
    }
  }

  async function updateCommand(commandId, status, fields = {}) {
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
    if (stopped || pollBusy || !sessionId || !userId) return;
    pollBusy = true;
    try {
      const now = new Date().toISOString();
      const rows = await rest(
        "mcp_editor_commands?select=id,tool,arguments,status,created_at&session_id=eq." +
          encodeURIComponent(sessionId) + "&status=eq.queued&expires_at=gt." +
          encodeURIComponent(now) + "&order=created_at.asc&limit=1",
        { method: "GET" }
      );
      const command = Array.isArray(rows) ? rows[0] : null;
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

      try {
        const bridge = window.GeedHardwinBridge;
        if (!bridge || typeof bridge.executeAgentAction !== "function") {
          throw new Error("The GEED editor action bridge is not available. Reload the GEED tab.");
        }
        const result = await bridge.executeAgentAction({
          tool: command.tool,
          args: command.arguments || {}
        });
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
    if (Date.now() - lastCleanupAt < 60_000 || stopped) return;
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
    const bridge = window.GeedHardwinBridge;
    if (!bridge || typeof bridge.getAgentSnapshot !== "function" ||
        typeof bridge.executeAgentAction !== "function") {
      console.warn("GEED MCP bridge is waiting for the editor action API.");
      return false;
    }
    userId = nextUserId;
    sessionId = newId();
    await rest("mcp_editor_sessions?on_conflict=session_id", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        prefer: "resolution=merge-duplicates,return=minimal"
      },
      body: JSON.stringify({
        session_id: sessionId,
        user_id: userId,
        editor_state: editorSnapshot(),
        last_seen_at: new Date().toISOString()
      })
    });
    stopped = false;
    heartbeatTimer = window.setInterval(heartbeat, HEARTBEAT_MS);
    pollTimer = window.setInterval(() => {
      void processOneCommand();
      void cleanupExpiredRows();
    }, POLL_MS);
    await heartbeat();
    return true;
  }

  function stop() {
    stopped = true;
    if (heartbeatTimer) window.clearInterval(heartbeatTimer);
    if (pollTimer) window.clearInterval(pollTimer);
    heartbeatTimer = null;
    pollTimer = null;
    userId = null;
    sessionId = null;
  }

  async function syncAuth() {
    try {
      const auth = window.GeedHardwinAuth;
      const user = auth && typeof auth.getUser === "function" ? await auth.getUser() : null;
      if (!user?.id) {
        stop();
        return;
      }
      if (user.id === userId && !stopped) return;
      stop();
      await registerSession(user.id);
    } catch (error) {
      stop();
      console.warn("GEED MCP editor bridge could not start:", error?.message || error);
    }
  }

  window.addEventListener("geed-auth-change", event => {
    if (event.detail?.googleAuthenticated === true && event.detail?.user?.id) {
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
