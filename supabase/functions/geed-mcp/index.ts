import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createMcpHandler, McpServer } from "npm:@modelcontextprotocol/server@^2.0.0";
import { pipeline } from "npm:@supabase/middleware@1";
import { withOAuthProtectedResource, withSupabase } from "npm:@supabase/server@1";
import { z } from "npm:zod@^4.3.6";

const SUPABASE_URL = "https://rdzitdoarrfjugzogkrf.supabase.co";
const GEED_URL = "https://geed-hardwin.vercel.app";
const ACTIVE_WINDOW_MS = 45_000;
const ACTION_WAIT_MS = 18_000;
const ACTION_POLL_MS = 600;

const EDITOR_ACTIONS = [
  "inspect", "createCircle", "animateCircle", "buildScene",
  "createBone", "rotateBone", "solveBoneIK", "autoCutoutCharacter",
  "autoSkeleton", "meshSkinning", "activateCharacterIK",
  "addCharacterRigKeyframe", "applyCharacterMotionPreset",
  "setFilmRole", "sortFilmStack", "assembleCharacter", "controlCharacter",
  "flipSelected", "alignSelected", "addPoseKey", "holdFrames",
  "applyClassicTween", "setLayerLock", "setLayerOrder", "fillSelectedColor",
  "addCommunityAsset", "animateCommunityImage", "selectLayer", "selectLayers",
  "addImageResource", "setLayerMask", "removeLayerMask", "renameLayer",
  "setLayerVisibility", "duplicateSelected", "moveLayer", "transformSelected",
  "groupSelected", "ungroupSelected", "addKeyframe", "setTimeline",
  "setPlaybackOptions", "manageSymbol", "cropSelectedImage",
  "addPrivateMaterial", "setSelectedProperties", "setCamera", "manageScene",
  "setWorkArea", "setExposure", "exportVideoPreview", "exportStill",
  "exportGif", "exportPngSequence", "undo", "redo", "play", "stop",
  "setFrame", "deleteSelected"
] as const;

type EditorAction = typeof EDITOR_ACTIONS[number];

function textResult(value: unknown) {
  const text = JSON.stringify(value, null, 2);
  return { content: [{ type: "text" as const, text }] };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function requireUser(supabase: any) {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user?.id) throw new Error("GEED sign-in is required.");
  return data.user;
}

async function activeEditorSession(supabase: any, userId: string) {
  const cutoff = new Date(Date.now() - ACTIVE_WINDOW_MS).toISOString();
  const { data, error } = await supabase
    .from("mcp_editor_sessions")
    .select("session_id, editor_state, last_seen_at")
    .eq("user_id", userId)
    .gt("last_seen_at", cutoff)
    .order("last_seen_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Could not read the GEED editor session.");
  return data || null;
}

function createServer(req: Request, supabase: any, user: any) {
  const server = new McpServer({
    name: "GEED Studio Connector",
    version: "1.0.0"
  });

  server.registerTool(
    "get_editor_status",
    {
      title: "Get GEED editor status",
      description: "Read the live state of the signed-in user's currently open GEED Studio editor tab, including scene, canvas, layers, selected object, timeline, character rig and resource library. Requires geed-hardwin.vercel.app to be open and signed in in a browser tab.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async () => {
      const session = await activeEditorSession(supabase, user.id);
      if (!session) {
        return textResult({
          connected: false,
          message: "No active GEED editor tab. Open https://geed-hardwin.vercel.app, sign in with Google, and keep the editor tab open."
        });
      }
      return textResult({
        connected: true,
        sessionLastSeenAt: session.last_seen_at,
        editor: session.editor_state
      });
    }
  );

  server.registerTool(
    "get_editor_visual_preview",
    {
      title: "View the live GEED editor screen",
      description: "Return one current visual frame from the user's explicitly shared GEED browser tab. The user must first click 'Bật chia sẻ tab' in GEED and select the GEED browser tab in Chrome. Captures are on-demand, reduced to a bounded JPEG, and the temporary command row is deleted after delivery; no image file is written to the user's device.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async () => {
      const session = await activeEditorSession(supabase, user.id);
      if (!session) {
        throw new Error("No active GEED tab. Open GEED and sign in before requesting a visual preview.");
      }

      const { data: queued, error: queueError } = await supabase
        .from("mcp_editor_commands")
        .insert({
          user_id: user.id,
          session_id: session.session_id,
          tool: "captureEditorFrame",
          arguments: { maxWidth: 1280, maxBytes: 180 * 1024 },
          status: "queued",
          expires_at: new Date(Date.now() + 90_000).toISOString()
        })
        .select("id")
        .single();

      if (queueError || !queued?.id) {
        throw new Error("Could not request the GEED visual preview. Refresh the GEED tab and try again.");
      }

      try {
        const deadline = Date.now() + ACTION_WAIT_MS;
        while (Date.now() < deadline) {
          const { data: current, error } = await supabase
            .from("mcp_editor_commands")
            .select("id, status, result, error")
            .eq("id", queued.id)
            .eq("user_id", user.id)
            .maybeSingle();

          if (error) throw new Error("Could not read the GEED visual preview response.");
          if (current?.status === "failed") {
            throw new Error(current.error || "GEED could not capture the shared browser tab.");
          }
          if (current?.status === "cancelled") {
            throw new Error("The GEED visual preview request was cancelled.");
          }
          if (current?.status === "succeeded") {
            const frame = current.result?.frame;
            if (
              current.result?.verified !== true ||
              frame?.mimeType !== "image/jpeg" ||
              typeof frame?.data !== "string" ||
              frame.data.length > 250_000 ||
              !/^[A-Za-z0-9+/]+={0,2}$/.test(frame.data) ||
              !Number.isFinite(frame.width) ||
              !Number.isFinite(frame.height)
            ) {
              throw new Error("GEED returned an invalid or oversized visual preview.");
            }
            return {
              content: [
                {
                  type: "text" as const,
                  text: "Khung hình GEED mới nhất · " + frame.width + " × " + frame.height +
                    " · " + (frame.capturedAt || "thời điểm không rõ") +
                    ". Khung hình được truyền tạm thời và không tạo file trên máy."
                },
                {
                  type: "image" as const,
                  data: frame.data,
                  mimeType: "image/jpeg"
                }
              ]
            };
          }
          await sleep(ACTION_POLL_MS);
        }
        throw new Error("GEED chưa trả khung hình trong thời gian chờ. Kiểm tra tab còn mở và chia sẻ màn hình vẫn bật.");
      } finally {
        await supabase
          .from("mcp_editor_commands")
          .delete()
          .eq("id", queued.id)
          .eq("user_id", user.id);
      }
    }
  );

  server.registerTool(
    "execute_editor_action",
    {
      title: "Operate the GEED editor",
      description: "Execute one validated action in the user's currently open GEED Studio tab. Supports stage/layer editing, image insertion, character cutout, skeleton and IK, animation keyframes, scene/timeline/camera changes, crop/masks, undo/redo, playback and export. The GEED browser tab must be open and signed in. The editor validates each action and verifies the result. deleteSelected always triggers a confirmation dialog in the browser.",
      inputSchema: z.object({
        tool: z.enum(EDITOR_ACTIONS),
        arguments: z.record(z.string(), z.unknown()).optional().default({})
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
    },
    async ({ tool, arguments: actionArguments }) => {
      const session = await activeEditorSession(supabase, user.id);
      if (!session) {
        throw new Error("No active GEED editor tab. Open the website, sign in with Google, and keep the editor tab open.");
      }

      const { data: queued, error: queueError } = await supabase
        .from("mcp_editor_commands")
        .insert({
          user_id: user.id,
          session_id: session.session_id,
          tool: tool as EditorAction,
          arguments: actionArguments || {},
          status: "queued"
        })
        .select("id, status, created_at")
        .single();

      if (queueError || !queued?.id) {
        throw new Error("Could not queue the editor action. The browser session may have expired; refresh GEED and try again.");
      }

      const deadline = Date.now() + ACTION_WAIT_MS;
      while (Date.now() < deadline) {
        const { data: current, error } = await supabase
          .from("mcp_editor_commands")
          .select("id, status, result, error, updated_at")
          .eq("id", queued.id)
          .eq("user_id", user.id)
          .maybeSingle();

        if (error) throw new Error("Could not read the editor action result.");
        if (current?.status === "succeeded") {
          return textResult({
            commandId: queued.id,
            status: current.status,
            verified: current.result?.verified === true,
            result: current.result
          });
        }
        if (current?.status === "failed") {
          throw new Error(current.error || "GEED could not complete the editor action.");
        }
        if (current?.status === "cancelled") {
          return textResult({ commandId: queued.id, status: "cancelled", message: "The editor action was cancelled." });
        }
        await sleep(ACTION_POLL_MS);
      }

      return textResult({
        commandId: queued.id,
        status: "pending",
        message: "The action is queued or running. Call get_editor_action_result with this commandId to check completion."
      });
    }
  );

  server.registerTool(
    "get_editor_action_result",
    {
      title: "Get GEED action result",
      description: "Check the result of a previously queued GEED editor action using its commandId.",
      inputSchema: z.object({ commandId: z.string().uuid() }),
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ commandId }) => {
      const { data, error } = await supabase
        .from("mcp_editor_commands")
        .select("id, tool, status, result, error, created_at, updated_at")
        .eq("id", commandId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (error) throw new Error("Could not read the editor action result.");
      if (!data) throw new Error("Command not found or it does not belong to this account.");
      return textResult(data);
    }
  );

  server.registerTool(
    "search_community_assets",
    {
      title: "Search GEED community materials",
      description: "Search the public, approved GEED community material library. Returns only published items and safe public links.",
      inputSchema: z.object({
        query: z.string().max(120).optional().default(""),
        category: z.enum(["backgrounds", "characters", "props", "audio", "effects", "fonts"]).optional(),
        limit: z.number().int().min(1).max(50).optional().default(20)
      }),
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ query, category, limit }) => {
      const response = await fetch(GEED_URL + "/api/community-assets", {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(12_000)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(payload.assets)) throw new Error("GEED community library is temporarily unavailable.");
      const needle = query.trim().toLocaleLowerCase("vi");
      const assets = payload.assets.filter((asset: any) =>
        (!category || asset.category === category) &&
        (!needle || [asset.title, asset.description, ...(asset.tags || [])].join(" ").toLocaleLowerCase("vi").includes(needle))
      ).slice(0, limit);
      return textResult({ count: assets.length, assets });
    }
  );

  server.registerTool(
    "get_private_materials",
    {
      title: "List my GEED materials",
      description: "List the signed-in user's own Notion materials from GEED. Private entries are scoped by the user's Supabase identity.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async () => {
      const authorization = req.headers.get("authorization") || "";
      const response = await fetch(GEED_URL + "/api/materials", {
        headers: { authorization, accept: "application/json" },
        signal: AbortSignal.timeout(18_000)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Could not load your GEED materials.");
      return textResult(payload);
    }
  );

  server.registerTool(
    "add_material_link",
    {
      title: "Add a material link to GEED",
      description: "Create a GEED Notion material entry from public HTTPS links. This saves links and metadata only; it does not upload or duplicate the image file. The new item remains in its default review status until approved in GEED.",
      inputSchema: z.object({
        name: z.string().min(1).max(120),
        type: z.enum(["Video", "Hình ảnh", "Âm thanh", "Giọng đọc", "Nhạc", "Hiệu ứng âm thanh", "Font", "Texture", "Mô hình 3D", "Preset", "Khác"]).optional(),
        roles: z.array(z.enum(["Bối cảnh", "Nhân vật", "Đạo cụ", "Chuyển cảnh", "Âm thanh nền", "Tiêu đề", "Hiệu ứng", "Khác"])).max(8).optional(),
        sourceUrl: z.string().url().max(2000).optional(),
        previewUrl: z.string().url().max(2000).optional(),
        fileUrl: z.string().url().max(2000).optional(),
        format: z.string().max(500).optional(),
        license: z.enum(["Tự tạo", "Được cấp phép", "Miễn phí", "Cần kiểm tra", "Chưa rõ"]).optional(),
        tags: z.array(z.enum(["Geed", "Runway", "Adobe", "Canva", "Video", "Audio", "AI"])).max(7).optional(),
        note: z.string().max(500).optional()
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
    },
    async (input) => {
      const authorization = req.headers.get("authorization") || "";
      const response = await fetch(GEED_URL + "/api/materials", {
        method: "POST",
        headers: { authorization, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(20_000)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Could not add the material to GEED.");
      return textResult(payload);
    }
  );

  return server;
}

const app = pipeline(
  [
    withOAuthProtectedResource({
      authorizationServer: SUPABASE_URL + "/auth/v1"
    }),
    withSupabase({ auth: "user" })
  ],
  async (request: Request, context: any) => {
    const user = await requireUser(context.supabase);
    const handler = createMcpHandler(() => createServer(request, context.supabase, user));
    return handler.fetch(request);
  }
);

Deno.serve(app);
