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
  "inspect", "operateResourcePage", "createText", "setObjectParent", "setObjectPivot", "reconnectBone", "mergeSelectedImages", "createCircle", "animateCircle", "buildScene", "addYouTubeAudioTrack", "addAudioUrlTrack", "splitAudioClip", "generateVoiceTrack", "analyzeAudioWaveform", "applyAudioMix",
  "createBone", "rotateBone", "solveBoneIK", "autoCutoutCharacter",
  "manualCharacterRig", "autoSkeleton", "meshSkinning", "activateCharacterIK",
  "addCharacterRigKeyframe", "applyCharacterMotionPreset",
  "setTimelineZoom", "setViewportZoom",
  "imageEditorAction",
  "createVectorPath", "editVectorPoints", "applyImageMotion", "configureSpriteSheet", "disableSpriteSheetAnimation", "createFaceRig",
  "controlFaceRig",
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

function isImageMaterialUrl(value: unknown): boolean {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && !url.username && !url.password &&
      /\.(?:avif|bmp|gif|jpe?g|png|webp)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

function textResult(value: unknown) {
  const text = JSON.stringify(value, null, 2);
  return { content: [{ type: "text" as const, text }] };
}


function extractYouTubeVideoId(input: string): string {
  const value = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) return value;
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("Paste a valid YouTube URL or 11-character video ID."); }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error("YouTube links must use HTTP or HTTPS without embedded credentials.");
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!["youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "youtube-nocookie.com"].includes(host)) throw new Error("Only YouTube and youtu.be links are accepted here.");
  let id = "";
  if (host === "youtu.be") id = url.pathname.split("/").filter(Boolean)[0] || "";
  else if (url.pathname === "/watch") id = url.searchParams.get("v") || "";
  else id = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})(?:\/|$)/)?.[1] || "";
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error("Could not find a valid YouTube video ID in that URL.");
  return id;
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


async function runEditorCommand(supabase: any, userId: string, tool: EditorAction, args: Record<string, unknown> = {}) {
  const session = await activeEditorSession(supabase, userId);
  if (!session) throw new Error("No active GEED editor tab. Open GEED, sign in, and keep the editor tab open.");
  const { data: queued, error: queueError } = await supabase
    .from("mcp_editor_commands")
    .insert({ user_id: userId, session_id: session.session_id, tool, arguments: args, status: "queued", expires_at: new Date(Date.now() + 24 * 60 * 60_000).toISOString() })
    .select("id")
    .single();
  if (queueError || !queued?.id) throw new Error("Could not queue the GEED action. Refresh the editor tab and try again.");
  const deadline = Date.now() + ACTION_WAIT_MS;
  while (Date.now() < deadline) {
    const { data: current, error } = await supabase
      .from("mcp_editor_commands")
      .select("id, status, result, error")
      .eq("id", queued.id)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw new Error("Could not read the GEED action result.");
    if (current?.status === "succeeded") return { commandId: queued.id, status: current.status, verified: current.result?.verified === true, result: current.result };
    if (current?.status === "failed") throw new Error(current.error || "GEED could not complete the requested action.");
    if (current?.status === "cancelled") return { commandId: queued.id, status: "cancelled", verified: false };
    await sleep(ACTION_POLL_MS);
  }
  return { commandId: queued.id, status: "pending", verified: false, message: "Check completion with get_editor_action_result." };
}

function registerGroupedActionTool(server: McpServer, supabase: any, userId: string, name: string, title: string, description: string, operations: Record<string, (args: Record<string, unknown>) => Promise<unknown> | unknown>) {
  server.registerTool(name, {
    title,
    description,
    inputSchema: z.object({
      operation: z.enum(Object.keys(operations) as [string, ...string[]]),
      arguments: z.record(z.string(), z.unknown()).optional().default({})
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
  }, async ({ operation, arguments: args }) => {
    const result = await operations[operation](args || {});
    return textResult(result);
  });
}

function createServer(req: Request, supabase: any, user: any) {
  const server = new McpServer({
    name: "GEED Studio Connector",
    version: "1.1.2"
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
      description: "Execute one validated action in the user's currently open GEED Studio tab. Supports safe navigation and visible controls on GEED resource pages (personal materials, community library and audio), plus stage/layer editing, image insertion, character cutout, skeleton and IK, animation keyframes, scene/timeline/camera changes, crop/masks, undo/redo, playback and export. Resource-page actions are limited to same-origin GEED pages; destructive control labels, password/file fields and arbitrary URLs are blocked. The GEED browser tab must be open and signed in. The editor validates each action and verifies the result. deleteSelected always triggers a confirmation dialog in the browser.",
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


  server.registerTool("search_my_materials", {
    title: "Search my Notion materials",
    description: "Search the signed-in user's private GEED/Notion material library by name, type, role or tags. Returns material IDs and editing eligibility so you can choose an image, audio, voiceover, music or sound effect and insert it with insert_materials_into_studio. This never exposes another user's private records.",
    inputSchema: z.object({
      query: z.string().max(120).optional().default(""),
      type: z.enum(["Video", "Hình ảnh", "Âm thanh", "Giọng đọc", "Nhạc", "Hiệu ứng âm thanh", "Font", "Texture", "Mô hình 3D", "Preset", "Khác"]).optional(),
      limit: z.number().int().min(1).max(50).optional().default(20)
    }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ query, type, limit }) => {
    const authorization = req.headers.get("authorization") || "";
    const response = await fetch(GEED_URL + "/api/materials", {
      headers: { authorization, accept: "application/json" },
      signal: AbortSignal.timeout(18_000)
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Could not load your GEED materials.");
    const items = Array.isArray(payload.items) ? payload.items : [];
    const needle = query.trim().toLocaleLowerCase("vi");
    const matches = items.filter((item: any) => {
      const typeMatch = !type || item.type === type;
      const searchable = [item.name, item.type, item.format, item.note, ...(item.roles || []), ...(item.tags || [])].join(" ").toLocaleLowerCase("vi");
      return typeMatch && (!needle || searchable.includes(needle));
    }).slice(0, limit).map((item: any) => ({
      id: item.id, name: item.name, type: item.type, roles: item.roles || [],
      format: item.format || null, tags: item.tags || [], license: item.license || null,
      hasPreview: Boolean(item.previewUrl), hasSourceFile: Boolean(item.fileUrl),
      canInsertIntoStudio: (["Hình ảnh", "Texture", "Âm thanh", "Nhạc", "Giọng đọc", "Hiệu ứng âm thanh"].includes(item.type) || isImageMaterialUrl(item.previewUrl) || isImageMaterialUrl(item.fileUrl)) && Boolean(item.previewUrl || item.fileUrl),
      note: item.note || null
    }));
    return textResult({ notionAvailable: payload.notionAvailable !== false, count: matches.length, items: matches, nextCursor: payload.nextCursor || null });
  });

  server.registerTool("get_editor_capabilities", {
    title: "Get GEED Studio capabilities",
    description: "Read supported operations and workflow guidance before planning a complex edit or choosing tools.",
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => textResult({
    stage: ["create objects and text", "create and edit Bézier vector paths and anchors", "select one/many layers", "transform, duplicate, group, align, flip, fill, merge eligible images, delete with confirmation"],
    imageEditing: ["crop", "brightness/contrast/saturation/blur/glow", "opacity/blend modes", "layer masks", "character cutout", "undo/redo"],
    animation: ["image motion presets", "sprite-sheet animation setup and playback modes", "bones and IK", "character motion presets", "keyframes and pose keys", "classic tween", "exposure sheet", "FPS and duration", "onion skin", "MovieClip symbols", "camera and scenes"],
    materials: ["private Notion materials", "approved community images and audio", "project Resource Library images", "search_my_materials", "search_community_assets"],
    audio: ["YouTube URL or video ID as embedded timeline track", "direct public HTTPS audio URL as linked timeline track", "private Notion voice/music/sound-effect material", "approved community audio", "local Phương Linh text-to-speech generation directly into the timeline", "waveform display and analysis for CORS-accessible local/HTTPS audio tracks", "multi-track volume, fade-in/fade-out and timeline synchronization", "Web Audio export mix for local audio tracks with optional master gain and dynamics compressor; YouTube uses browser-tab audio capture", "split selected audio clip at playhead", "volume, start frame, in/out frames, fade-in and fade-out", "synchronized playback"],
    export: ["still image", "animated GIF", "PNG sequence", "video preview"],
    workflows: ["durable cloud checkpoints", "up to 500 validated editor actions per workflow", "resume after browser reconnect", "read progress and cancel"],
    limitations: ["YouTube tracks are embedded references, not downloaded audio files and cannot be decoded as local waveforms", "external audio URLs must be publicly reachable HTTPS media URLs", "local Phương Linh TTS text is carried in the authenticated Supabase command queue (24-hour expiry); ONNX model files are fetched with cache disabled into browser memory; generated WAV uses a temporary IndexedDB handoff (15-minute expiry)", "the multitrack mixer supports per-track gain and fades but is not a full mastering suite with EQ, multiband compression or loudness normalization", "long-running workflows have no fixed wall-clock deadline and can be resumed; the signed-in browser tab must reconnect to execute editor actions", "browser must remain open and signed in"],
    recommendedFlow: ["get_editor_status", "get_editor_visual_preview when visual context matters", "search_my_materials or search_community_assets", "insert_materials_into_studio", "edit with focused tools", "verify with get_editor_status and get_editor_visual_preview"]
  }));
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


  const action = (tool: EditorAction, args: Record<string, unknown> = {}) => runEditorCommand(supabase, user.id, tool, args);

  server.registerTool("generate_voice_track", {
    title: "Generate a local Vietnamese voice track",
    description: "Generate Vietnamese narration with the local Phương Linh KorvaTTS engine in the signed-in GEED browser and insert the WAV as a normal audio timeline layer. The text is passed through the authenticated Supabase MCP command queue (temporary command row expires after 24 hours); synthesis runs locally in the signed-in browser and is not sent to a third-party TTS provider. The first use fetches ONNX model files with cache disabled into browser memory (largest model about 256 MB); no model file is saved to local disk or browser cache. The generated WAV uses a temporary IndexedDB handoff (15-minute expiry) before becoming a normal GEED audio layer. Supports up to 5,000 characters, speed 0.75–1.25, and 8/16/24 denoising steps. Long generations may return pending; check get_editor_action_result.",
    inputSchema: z.object({
      text: z.string().trim().min(1).max(5000),
      speed: z.number().min(0.75).max(1.25).optional().default(1.05),
      steps: z.union([z.literal(8), z.literal(16), z.literal(24)]).optional().default(8)
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  }, async ({ text, speed, steps }) => textResult(await action("generateVoiceTrack", { text, speed, steps })));

  server.registerTool("get_audio_waveform", {
    title: "Analyze an audio track waveform",
    description: "Decode a CORS-accessible local or public HTTPS audio track in the GEED browser and return RMS/peak samples with duration, sample rate and channel count. The timeline also displays the waveform. YouTube embedded tracks cannot be decoded as local waveforms. Audio data stays in the browser.",
    inputSchema: z.object({
      layerId: z.string().min(1).max(100),
      buckets: z.number().int().min(32).max(1024).optional().default(240)
    }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ layerId, buckets }) => textResult(await action("analyzeAudioWaveform", { layerId, buckets })));

  registerGroupedActionTool(server, supabase, user.id, "manage_stage_objects", "Manage stage objects",
    "Create text layers, circles and vector paths; merge 2–12 selected eligible image layers (original layers remain hidden at the current frame and can be restored with Undo); select, transform, duplicate, group, align, flip, fill or delete objects on the GEED stage. For create_text: text, x, y, fontSize, width, height, color, name. Also create_vector_path with points[] (x,y and optional Bézier handles), closed, strokeWidth, color, fillColor and name; edit_vector_points to insert, update or delete Bézier anchors on an existing path using layerId and operation-specific point/segment fields. Supply operation and arguments. For create_circle: x,y,radius,color,name. For build_scene: durationSeconds and elements[]. For select: layerId. For transform: x,y,width,height,rotation,scale,opacity. Destructive delete opens GEED's confirmation dialog.",
    {
      create_text: a => action("createText", a),
      merge_images: () => action("mergeSelectedImages"),
      create_circle: a => action("createCircle", a),
      create_vector_path: a => action("createVectorPath", a),
      edit_vector_points: a => action("editVectorPoints", a),
      build_scene: a => action("buildScene", a),
      select: a => action("selectLayer", a),
      select_many: a => action("selectLayers", a),
      transform: a => action("transformSelected", a),
      duplicate: a => action("duplicateSelected", a),
      group: () => action("groupSelected"),
      ungroup: () => action("ungroupSelected"),
      flip: a => action("flipSelected", a),
      align: a => action("alignSelected", a),
      fill: a => action("fillSelectedColor", a),
      delete: () => action("deleteSelected")
    });

  registerGroupedActionTool(server, supabase, user.id, "manage_layers", "Manage layers and image editing",
    "Manage GEED layers: select, rename, show/hide, lock, reorder, move, attach/remove masks, crop images, and change selected properties. Image Editor operations: open, mode, reset_crop, invert_selection, cut_selection, clear_selection, extract_selection, clean_edges, undo, redo, apply, cancel. Arguments: layerId, name, visible, locked, direction, targetLayerId, maskLayerId, mode, x/y/width/height/rotation/scale/opacity/brightness/contrast/saturation/blur/glow/color/fillColor/blendMode/inFrame/outFrame.",
    {
      select: a => action("selectLayer", a),
      select_many: a => action("selectLayers", a),
      rename: a => action("renameLayer", a),
      visibility: a => action("setLayerVisibility", a),
      set_parent: a => action("setObjectParent", a),
      set_pivot: a => action("setObjectPivot", a),
      reconnect_bone: a => action("reconnectBone", a),
      lock: a => action("setLayerLock", a),
      order: a => action("setLayerOrder", a),
      move: a => action("moveLayer", a),
      attach_mask: a => action("setLayerMask", a),
      remove_mask: a => action("removeLayerMask", a),
      crop_image: a => action("cropSelectedImage", a),
      properties: a => action("setSelectedProperties", a),
      image_editor: a => action("imageEditorAction", a)
    });

  registerGroupedActionTool(server, supabase, user.id, "manage_character_rig", "Manage character rig and motion",
    "Operate character cutout, Face Rig and rigging. Operations: manual_rig ({headId,torsoId,leftArmId,rightArmId,leftLegId,rightLegId}) for six visible split image layers; create_face_rig (select image head or head bone first), control_face_rig (operation set/expression/acting/blink/visemes/subtitle_visemes/lip_sync/auto_align), auto_cutout (select one full-body image first), auto_skeleton, mesh_skinning, activate_ik, add_rig_keyframe, motion_preset (preset stand/walk/run/jump/wave/dance/crouch/breathe/nod/lookAround/speak, optional durationFrames), assemble, control, create_bone (name,x,y,length,rotation,parentId), rotate_bone (boneId,rotation), solve_ik (boneId,targetX,targetY).",
    {
      manual_rig: a => action("manualCharacterRig", a),
      create_face_rig: () => action("createFaceRig"),
      control_face_rig: a => action("controlFaceRig", a),
      auto_cutout: () => action("autoCutoutCharacter"),
      auto_skeleton: () => action("autoSkeleton"),
      mesh_skinning: () => action("meshSkinning"),
      activate_ik: () => action("activateCharacterIK"),
      add_rig_keyframe: () => action("addCharacterRigKeyframe"),
      motion_preset: a => action("applyCharacterMotionPreset", a),
      assemble: () => action("assembleCharacter"),
      control: a => action("controlCharacter", a),
      create_bone: a => action("createBone", a),
      rotate_bone: a => action("rotateBone", a),
      solve_ik: a => action("solveBoneIK", a)
    });

  registerGroupedActionTool(server, supabase, user.id, "manage_animation_timeline", "Manage animation and timeline",
    "Control keyframes, poses, tweening, exposure sheet, frame position, FPS/duration, timeline zoom (1×–8×), independent stage viewport zoom (50%–300%), playback options, play/stop, undo and redo. Image animation operations: image_motion {preset,durationSeconds}; sprite_animation {columns,rows,frameCount,fps,startFrame,playback}; disable_sprite_animation. Arguments depend on operation: set_frame {frame}; set_timeline {fps,durationSeconds}; set_zoom {zoom,fit?}; exposure {operation:split|blank|hold|duplicateCel|copyRange|pasteRange}; hold_frames {frames}; classic_tween {frames,easing}; playback_options {loopPlayback,frameByFrame,onionSkin,onionPrevCount,onionNextCount,onionPrevOpacity,onionNextOpacity,onionSelectedOnly}.",
    {
      add_keyframe: () => action("addKeyframe"),
      add_pose_key: () => action("addPoseKey"),
      hold_frames: a => action("holdFrames", a),
      classic_tween: a => action("applyClassicTween", a),
      set_frame: a => action("setFrame", a),
      set_timeline: a => action("setTimeline", a),
      set_zoom: a => action("setTimelineZoom", a),
      set_viewport_zoom: a => action("setViewportZoom", a),
      playback_options: a => action("setPlaybackOptions", a),
      image_motion: a => action("applyImageMotion", a),
      sprite_animation: a => action("configureSpriteSheet", a),
      disable_sprite_animation: () => action("disableSpriteSheetAnimation"),
      exposure: a => action("setExposure", a),
      play: () => action("play"),
      stop: () => action("stop"),
      undo: () => action("undo"),
      redo: () => action("redo")
    });

  registerGroupedActionTool(server, supabase, user.id, "manage_audio_tracks", "Manage audio and music tracks",
    "Add and edit audio/music tracks. add_youtube_track accepts a full YouTube URL or videoId; add_audio_url inserts a public HTTPS audio-file URL without uploading a copy. mix_tracks applies a batch of up to 80 audio-layer volume, fade-in/fade-out, start, trim and source-offset settings across scenes in one validated transaction. It also accepts an optional master object with enabled, gain, thresholdDb, ratio, kneeDb, attackSeconds and releaseSeconds for a master dynamics compressor on local-audio exports. Local audio tracks are combined through the Web Audio export bus; YouTube is captured from the browser tab. Use get_audio_waveform to analyze/display waveform samples for CORS-accessible audio. Use generate_voice_track for local Phương Linh TTS directly into the timeline. You can also insert private Notion voice/music/sound-effect materials or approved community audio, split at playhead and control synchronized playback.",
    {
      add_youtube_track: a => action("addYouTubeAudioTrack", { videoId: extractYouTubeVideoId(String(a.url || a.videoId || "")), ...(typeof a.title === "string" ? { title: a.title } : {}) }),
      add_audio_url: a => action("addAudioUrlTrack", a),
      split_at_playhead: () => action("splitAudioClip"),
      select_audio: async a => {
        const status = await activeEditorSession(supabase, user.id);
        if (!status) throw new Error("No active GEED editor tab.");
        const state = status.editor_state || {};
        const layer = (state.layers || []).find((item: any) => item.id === a.layerId && item.type === "audio");
        if (!layer) throw new Error("Audio layer ID was not found in the current scene.");
        return action("selectLayer", { layerId: a.layerId });
      },
      set_track_properties: async a => {
        const session = await activeEditorSession(supabase, user.id);
        if (!session) throw new Error("No active GEED editor tab.");
        if (typeof a.layerId === "string") await action("selectLayer", { layerId: a.layerId });
        const props: Record<string, unknown> = {};
        for (const key of ["volume", "audioStartFrame", "inFrame", "outFrame", "fadeInFrames", "fadeOutFrames"] as const) if (a[key] !== undefined) props[key] = a[key];
        const fps = Number(session.editor_state?.fps) || 60;
        if (a.fadeInSeconds !== undefined) props.fadeInFrames = Math.max(0, Math.min(7199, Math.round(Number(a.fadeInSeconds) * fps)));
        if (a.fadeOutSeconds !== undefined) props.fadeOutFrames = Math.max(0, Math.min(7199, Math.round(Number(a.fadeOutSeconds) * fps)));
        if (!Object.keys(props).length) throw new Error("Provide volume, start/in/out frame, or fade in/out values.");
        return action("setSelectedProperties", props);
      },
      play: () => action("play"),
      stop: () => action("stop"),
      set_playhead: a => action("setFrame", a),
      mix_tracks: a => action("applyAudioMix", a)
    });

  registerGroupedActionTool(server, supabase, user.id, "manage_scenes_camera", "Manage scenes and camera",
    "Create, select, rename, duplicate or delete scenes; adjust camera and work area; manage reusable MovieClip symbols. Scene operations use sceneIndex where needed. Camera supports x,y,zoom,rotation,addKey,easing. Work area supports start,end or clear:true.",
    {
      create_scene: a => action("manageScene", { ...a, operation: "create" }),
      select_scene: a => action("manageScene", { ...a, operation: "select" }),
      rename_scene: a => action("manageScene", { ...a, operation: "rename" }),
      duplicate_scene: a => action("manageScene", { ...a, operation: "duplicate" }),
      delete_scene: a => action("manageScene", { ...a, operation: "delete" }),
      set_camera: a => action("setCamera", a),
      set_work_area: a => action("setWorkArea", a),
      manage_symbol: a => action("manageSymbol", a)
    });

  registerGroupedActionTool(server, supabase, user.id, "insert_materials_into_studio", "Use GEED materials in Studio",
    "Add an approved community image/audio asset, a private Notion image/audio/voice/music/sound-effect material, or a project Resource Library image to Studio. Community operation expects assetId; private material expects materialId; resource image expects assetId.",
    {
      add_community_asset: a => action("addCommunityAsset", a),
      add_private_material: a => action("addPrivateMaterial", a),
      add_private_audio_or_voice: a => action("addPrivateMaterial", a),
      insert_resource_image: a => action("addImageResource", a),
      animate_community_image: a => action("animateCommunityImage", a)
    });

  registerGroupedActionTool(server, supabase, user.id, "export_geed_media", "Export GEED animation",
    "Export the current project as a still image, animated GIF, PNG sequence, or video preview. Export operations use the current GEED export settings and show progress/results in the browser.",
    {
      still_image: a => action("exportStill", a),
      animated_gif: a => action("exportGif", a),
      png_sequence: a => action("exportPngSequence", a),
      video_preview: a => action("exportVideoPreview", a)
    });

  const workflowStepSchema = z.object({
    tool: z.enum(EDITOR_ACTIONS),
    arguments: z.record(z.string(), z.unknown()).optional().default({})
  });

  async function queueWorkflowStep(workflow: any) {
    const active = await activeEditorSession(supabase, user.id);
    if (!active) {
      await supabase.from("mcp_editor_workflows").update({ status: "paused", error: "GEED editor is offline; reopen the signed-in tab and resume this workflow." }).eq("id", workflow.id).eq("user_id", user.id);
      return { workflowId: workflow.id, status: "paused", currentStep: workflow.current_step, totalSteps: workflow.steps.length, message: "Open GEED and call continue_editor_workflow to resume." };
    }
    const stepIndex = Number(workflow.current_step || 0);
    const step = workflow.steps[stepIndex];
    if (!step) {
      await supabase.from("mcp_editor_workflows").update({ status: "succeeded", current_command_id: null, error: null }).eq("id", workflow.id).eq("user_id", user.id);
      return { workflowId: workflow.id, status: "succeeded", currentStep: stepIndex, totalSteps: workflow.steps.length, verified: true };
    }
    const expiresAt = null;
    const { data: existing, error: lookupError } = await supabase.from("mcp_editor_commands").select("id,status").eq("workflow_id", workflow.id).eq("step_index", stepIndex).eq("user_id", user.id).maybeSingle();
    if (lookupError) throw new Error("Could not inspect workflow step queue: " + lookupError.message);
    let command = existing;
    if (!command?.id) {
      const { data: inserted, error: insertError } = await supabase.from("mcp_editor_commands").insert({
        user_id: user.id, session_id: active.session_id, workflow_id: workflow.id,
        step_index: stepIndex, tool: step.tool, arguments: step.arguments || {},
        status: "queued", expires_at: expiresAt
      }).select("id,status").single();
      if (insertError) {
        const { data: recovered } = await supabase.from("mcp_editor_commands").select("id,status").eq("workflow_id", workflow.id).eq("step_index", stepIndex).eq("user_id", user.id).maybeSingle();
        if (!recovered?.id) throw new Error("Could not queue workflow step: " + insertError.message);
        command = recovered;
      } else command = inserted;
    }
    const { error: updateError } = await supabase.from("mcp_editor_workflows").update({
      session_id: active.session_id, current_command_id: command.id, status: "running", error: null
    }).eq("id", workflow.id).eq("user_id", user.id).eq("current_step", stepIndex);
    if (updateError) throw new Error("Could not save workflow progress.");
    return { workflowId: workflow.id, status: "running", currentStep: stepIndex + 1, totalSteps: workflow.steps.length, commandId: command.id, message: "Step queued. Call continue_editor_workflow again after it completes; progress is saved in the cloud." };
  }

  async function continueWorkflow(workflowId: string) {
    const { data: workflow, error } = await supabase.from("mcp_editor_workflows").select("*").eq("id", workflowId).eq("user_id", user.id).maybeSingle();
    if (error || !workflow) throw new Error("Workflow not found for this signed-in account.");
    if (workflow.expires_at && new Date(workflow.expires_at).getTime() <= Date.now()) {
      await supabase.from("mcp_editor_workflows").update({ status: "expired", error: "Workflow retention period expired." }).eq("id", workflowId).eq("user_id", user.id);
      return { workflowId, status: "expired", currentStep: workflow.current_step, totalSteps: workflow.steps.length };
    }
    if (["succeeded", "failed", "cancelled", "expired"].includes(workflow.status)) {
      return { workflowId, status: workflow.status, currentStep: workflow.current_step, totalSteps: workflow.steps.length, results: workflow.results || [], error: workflow.error || null };
    }
    if (workflow.current_command_id) {
      const { data: command, error: commandError } = await supabase.from("mcp_editor_commands").select("id,tool,status,result,error").eq("id", workflow.current_command_id).eq("user_id", user.id).maybeSingle();
      if (commandError || !command) throw new Error("Could not read the current workflow step.");
      if (command.status === "queued") {
        const active = await activeEditorSession(supabase, user.id);
        if (!active) {
          await supabase.from("mcp_editor_workflows").update({ status: "paused", error: "GEED editor is offline; reopen the signed-in tab and resume." }).eq("id", workflowId).eq("user_id", user.id);
          return { workflowId, status: "paused", currentStep: workflow.current_step + 1, totalSteps: workflow.steps.length, commandId: command.id };
        }
        if (active.session_id !== workflow.session_id) {
          await supabase.from("mcp_editor_commands").update({ session_id: active.session_id }).eq("id", command.id).eq("user_id", user.id).eq("status", "queued");
          await supabase.from("mcp_editor_workflows").update({ session_id: active.session_id, status: "running", error: null }).eq("id", workflowId).eq("user_id", user.id);
        }
        return { workflowId, status: "waiting", currentStep: workflow.current_step + 1, totalSteps: workflow.steps.length, commandId: command.id, message: "Step is queued for the active GEED tab. Continue later; progress is saved." };
      }
      if (command.status === "running") {
        return { workflowId, status: "waiting", currentStep: workflow.current_step + 1, totalSteps: workflow.steps.length, commandId: command.id, message: "GEED is processing this step. Continue later; no progress is lost." };
      }
      if (command.status !== "succeeded" || command.result?.verified !== true) {
        const failedStatus = command.status === "cancelled" ? "cancelled" : "failed";
        const reason = command.error || "The editor step did not return verified success.";
        await supabase.from("mcp_editor_workflows").update({ status: failedStatus, error: reason }).eq("id", workflowId).eq("user_id", user.id);
        return { workflowId, status: failedStatus, currentStep: workflow.current_step + 1, totalSteps: workflow.steps.length, commandId: command.id, error: reason };
      }
      const results = Array.isArray(workflow.results) ? workflow.results : [];
      results.push({ step: workflow.current_step + 1, tool: command.tool, commandId: command.id, verified: true, result: command.result });
      const nextStep = workflow.current_step + 1;
      const nextStatus = nextStep >= workflow.steps.length ? "succeeded" : "running";
      const { data: updated, error: updateError } = await supabase.from("mcp_editor_workflows").update({
        current_step: nextStep, current_command_id: null, results, status: nextStatus, error: null
      }).eq("id", workflowId).eq("user_id", user.id).eq("current_step", workflow.current_step).eq("current_command_id", command.id).select("id").maybeSingle();
      if (updateError) throw new Error("Could not checkpoint workflow progress.");
      if (!updated) {
        const { data: latest } = await supabase.from("mcp_editor_workflows").select("*").eq("id", workflowId).eq("user_id", user.id).maybeSingle();
        return latest ? { workflowId, status: latest.status, currentStep: latest.current_step, totalSteps: latest.steps.length, message: "Workflow progress was updated by another continuation request." } : { workflowId, status: "unknown" };
      }
      if (nextStatus === "succeeded") return { workflowId, status: "succeeded", currentStep: nextStep, totalSteps: workflow.steps.length, verified: true, results };
      const nextWorkflow = { ...workflow, current_step: nextStep, current_command_id: null, results, status: "running" };
      return await queueWorkflowStep(nextWorkflow);
    }
    return await queueWorkflowStep(workflow);
  }

  server.registerTool("run_editor_workflow", {
    title: "Start a durable GEED workflow",
    description: "Start a resumable cloud-checkpointed workflow of 1–500 validated editor actions. It does not impose a total wall-clock duration: long jobs can be continued across multiple tool calls or browser reconnects. Returns a workflowId; use continue_editor_workflow and get_editor_workflow until complete. Each step is verified before the next is queued. Destructive editor actions still require the editor's confirmation dialog.",
    inputSchema: z.object({ steps: z.array(workflowStepSchema).min(1).max(500) }),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
  }, async ({ steps }) => {
    let debugStage = "handler";
    try {
      debugStage = "active_session";
      const session = await activeEditorSession(supabase, user.id);
      if (!session) throw new Error("Open GEED and sign in before starting a workflow.");
      debugStage = "insert_workflow";
      const { data, error } = await supabase.from("mcp_editor_workflows").insert({
        user_id: user.id, session_id: session.session_id, steps, current_step: 0,
        current_command_id: null, status: "running", results: [], expires_at: null
      }).select("*").single();
      if (error || !data) throw new Error("Could not create a durable GEED workflow: " + (error?.message || "empty insert result"));
      debugStage = "return_result";
      return textResult({ workflowId: data.id, status: "running", currentStep: 0, totalSteps: steps.length, message: "Workflow saved. Call continue_editor_workflow to queue the first step." });
    } catch (error) {
      return textResult({ ok: false, stage: debugStage, error: String((error as any)?.message || error), stack: String((error as any)?.stack || "").slice(0, 1600) });
    }
  });

  server.registerTool("continue_editor_workflow", {
    title: "Continue a GEED workflow",
    description: "Resume or advance a saved GEED workflow. If the current editor action is still running, returns its status. When complete, records a checkpoint and queues the next step. Can be called repeatedly with no fixed total workflow duration.",
    inputSchema: z.object({ workflowId: z.string().uuid() }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  }, async ({ workflowId }) => textResult(await continueWorkflow(workflowId)));

  server.registerTool("get_editor_workflow", {
    title: "Get GEED workflow progress",
    description: "Read the signed-in user's saved workflow status, current step, verified results and errors.",
    inputSchema: z.object({ workflowId: z.string().uuid() }),
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ workflowId }) => {
    const { data, error } = await supabase.from("mcp_editor_workflows").select("id,status,current_step,steps,results,error,created_at,updated_at,expires_at,current_command_id").eq("id", workflowId).eq("user_id", user.id).maybeSingle();
    if (error || !data) throw new Error("Workflow not found for this signed-in account.");
    return textResult({ workflowId: data.id, status: data.status, currentStep: data.current_step, totalSteps: data.steps.length, results: data.results || [], error: data.error || null, currentCommandId: data.current_command_id, createdAt: data.created_at, updatedAt: data.updated_at, expiresAt: data.expires_at });
  });

  server.registerTool("cancel_editor_workflow", {
    title: "Cancel a GEED workflow",
    description: "Cancel a saved GEED workflow belonging to the signed-in user. A command already executing in the browser may finish, but its result will not advance the cancelled workflow.",
    inputSchema: z.object({ workflowId: z.string().uuid() }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  }, async ({ workflowId }) => {
    const { data: workflow, error } = await supabase.from("mcp_editor_workflows").select("current_command_id,status").eq("id", workflowId).eq("user_id", user.id).maybeSingle();
    if (error || !workflow) throw new Error("Workflow not found for this signed-in account.");
    if (workflow.current_command_id) await supabase.from("mcp_editor_commands").update({ status: "cancelled", error: "Workflow cancelled by its owner." }).eq("id", workflow.current_command_id).eq("user_id", user.id).eq("status", "queued");
    const { error: updateError } = await supabase.from("mcp_editor_workflows").update({ status: "cancelled", error: "Cancelled by the signed-in owner." }).eq("id", workflowId).eq("user_id", user.id);
    if (updateError) throw new Error("Could not cancel the workflow.");
    return textResult({ workflowId, status: "cancelled" });
  });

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
