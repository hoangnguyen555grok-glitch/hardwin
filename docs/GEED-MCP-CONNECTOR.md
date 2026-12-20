# GEED Studio MCP Connector

GEED's authenticated MCP endpoint is hosted in the existing Supabase project. It connects ChatGPT to the active GEED Studio browser tab; the editor's project and image data remain in the browser unless the user explicitly saves or exports them.

## Server URL

`https://rdzitdoarrfjugzogkrf.supabase.co/functions/v1/geed-mcp`

Transport: MCP Streamable HTTP.

Current deployment: Supabase Edge Function version 27 · MCP server version 1.1.2 · 23 registered tools. After a tool-schema update, reconnect the custom connector in ChatGPT if its cached tool list still shows the previous set.

Authorization server:

`https://rdzitdoarrfjugzogkrf.supabase.co/auth/v1`

Protected-resource metadata:

`https://rdzitdoarrfjugzogkrf.supabase.co/functions/v1/geed-mcp/oauth-protected-resource`

OAuth authorization-server discovery:

`https://rdzitdoarrfjugzogkrf.supabase.co/.well-known/oauth-authorization-server/auth/v1`

## Supabase Auth setup

The Supabase OAuth 2.1 server and dynamic client registration are enabled for this project. The authorization path is `/oauth/consent`, and the GEED site URL is `https://geed-hardwin.vercel.app`.

The consent page is hosted at:

`https://geed-hardwin.vercel.app/oauth/consent`

The page reuses the existing GEED Supabase Auth session and storage key. It shows the requesting client and requested scopes, then lets the user approve or deny. Do not disable Google sign-in.

Observed checks on 19 Dec 2026:
- OAuth authorization-server discovery returns HTTP 200 and advertises the dynamic client registration endpoint.
- Protected-resource metadata returns HTTP 200 and points to the Supabase Auth server above.
- An unauthenticated MCP initialize request returns HTTP 401 with a `WWW-Authenticate` challenge pointing to protected-resource metadata. This is expected for the protected endpoint; it does not prove that an authenticated MCP session has completed.
- The authenticated ChatGPT connector is connected to the protected MCP endpoint; the server reports version 1.1.0 and the active editor session has been read successfully.

## ChatGPT setup

In a ChatGPT workspace or app environment that supports custom MCP servers, add the Server URL above and choose OAuth when prompted. Custom MCP server availability depends on the ChatGPT plan and workspace settings. Public App Directory distribution is a separate OpenAI review and publication process; a working MCP endpoint alone does not publish an app.

No desktop application, local runtime, CLI, VPS, or project download is required.

## Tools

- `get_editor_status`: read the live editor snapshot from the signed-in user's active GEED tab.
- `get_editor_visual_preview`: return one on-demand image frame from a browser tab the user explicitly shares in GEED.
- `execute_editor_action`: dispatch a validated action to that tab and return the editor's verified result.
- `get_editor_action_result`: check a queued action if the browser did not finish before the initial MCP request timed out.
- `search_community_assets`: search approved public community materials.
- `get_private_materials`: read the signed-in user's Notion materials.
- `add_material_link`: create a Notion material record from public HTTPS links; it does not upload or duplicate the source file.
- `generate_voice_track`: generate Vietnamese Phương Linh narration locally in the signed-in browser and insert it as a timeline audio layer.
- `get_audio_waveform`: return RMS/peak waveform samples and duration metadata for CORS-accessible audio tracks.


### Expanded Studio controls

The connector also exposes grouped, intent-oriented tools so ChatGPT can choose a focused control instead of guessing a low-level action:

- `manage_stage_objects`: create scene elements, select one or many layers, transform, duplicate, group/ungroup, flip, align, fill and delete.
- `manage_layers`: rename, show/hide, lock, reorder, move, mask, crop and edit selected properties.
- `manage_character_rig`: character cutout, auto skeleton, mesh skinning, IK, rig keyframes, motion presets, assembly and manual bone operations.
- `manage_animation_timeline`: keyframes, pose keys, holds, classic tween, frame position, FPS/duration, exposure-sheet operations, playback, undo and redo.
- `manage_audio_tracks`: add YouTube or HTTPS audio, select/split clips, change per-track volume, timing and fades, and apply batch multi-track mix settings across scenes.
- `manage_scenes_camera`: create/select/rename/duplicate/delete scenes, set camera, work area and MovieClip symbols.
- `insert_materials_into_studio`: insert approved community assets, private Notion materials and project Resource Library images; animate community images.
- `export_geed_media`: export still images, GIFs, PNG sequences and video previews.
- `run_editor_workflow`: execute up to 500 supported actions sequentially, stopping at the first failed or unverified step.

The original `execute_editor_action` remains available as a low-level compatibility tool, and `get_editor_action_result` remains available for pending commands.

### Audio scope and limitations

- `generate_voice_track` uses the local KorvaTTS Phương Linh voice in the signed-in GEED browser and inserts the generated WAV directly on the timeline. The text passes through the authenticated Supabase MCP command queue (temporary row expires after 24 hours); synthesis runs in the browser and is not sent to a third-party TTS provider. On first use, ONNX model files are fetched with cache disabled into memory (largest file about 256 MB); no model file is saved to local disk or browser cache. The generated WAV uses a temporary IndexedDB handoff with a 15-minute expiry before becoming a normal GEED audio layer. The tool supports up to 5,000 characters and speed 0.75–1.25.
- The timeline displays a waveform for local or public HTTPS audio that permits CORS. `get_audio_waveform` returns bounded RMS/peak samples, duration, sample rate and channel count. YouTube is an embedded player reference and cannot be decoded as a local waveform.
- `manage_audio_tracks.mix_tracks` applies per-track volume, fade-in/fade-out, start, trim and source-offset settings to up to 80 audio layers across scenes in one validated transaction. It also accepts an optional `master` object with `enabled`, `gain`, `thresholdDb`, `ratio`, `kneeDb`, `attackSeconds` and `releaseSeconds`; this enables a basic master gain + dynamics-compressor stage for local-audio exports. The master settings are held in the active editor tab session and reset when that tab is reloaded. During export, local audio players are combined through a Web Audio destination; playback applies the per-track gain and fade envelope. YouTube export uses Chrome tab-audio capture and therefore requires the user to select the GEED tab and enable tab audio sharing.
- The current mixer provides synchronized per-track gain, fades and a basic master dynamics compressor; it is not a full mastering suite with EQ, multiband compression or loudness normalization. Text-to-music generation is not implemented.

### Recommended operating pattern

1. Call `get_editor_status` and, when visual context matters, `get_editor_visual_preview`.
2. Inspect the returned layer IDs, selected object, current frame, scene and audio layers.
3. Use the focused grouped tool for the intended operation, or `run_editor_workflow` for a short sequence.
4. Re-read status and visual preview to verify the result. If a command is pending, use `get_editor_action_result`.
5. Keep destructive operations explicit; delete and scene deletion retain the editor's confirmation behavior.

## Browser bridge behavior

The GEED tab registers a short-lived editor session in Supabase, refreshes its heartbeat every 10 seconds, and checks for queued commands every 1.8 seconds. The MCP server waits up to 18 seconds for an action before returning a pending command ID. MCP commands are scoped by the authenticated user's Supabase identity and the active browser session. The browser validates actions using the existing `validateBrowserAgentAction` logic and verifies the editor state after execution.

### On-demand visual preview
1. Sign in to GEED and keep the editor tab open.
2. Click the small **GEED · Xem màn hình trực tiếp** panel at the bottom-right, then **Bật chia sẻ tab**.
3. In Chrome's picker, choose the GEED browser tab. The application rejects a reported non-browser display surface.
4. ChatGPT can then call get_editor_visual_preview to request one current frame. It does not continuously upload video.
5. Frames are captured into an in-memory canvas, downscaled to at most 1280 pixels wide, and JPEG-compressed to at most 180 KiB. The browser sends a single frame only when MCP requests it.
6. The frame is returned as an MCP image block. The associated temporary mcp_editor_commands row is deleted in the MCP request's finally handler; its 90-second expiry is a secondary safeguard. No image file is written to local disk, browser storage, or an asset bucket.

The browser's Screen Capture API requires a fresh user gesture and a browser permission prompt; a website cannot silently start or permanently retain screen-capture permission. Sharing stops when the user presses **Dừng**, uses Chrome's stop-sharing control, signs out, or closes the tab. The preview is visual, not continuous video, and may use a small amount of temporary RAM, network bandwidth, and transient Supabase database space.

A session is considered active for 45 seconds after its last heartbeat. The browser tab must remain open and signed in while editor actions run. If it closes or becomes inactive, the MCP server refuses to queue new editor actions. Expired command rows are cleaned up by the browser bridge.

Deleting selected layers still opens GEED's in-editor confirmation dialog. Export tools start the export in the browser; downloads are handled by that browser session.

## Security boundaries

- No anonymous write tools.
- No access to another user's materials or editor queue.
- MCP can operate only the user's active GEED editor tab.
- The browser's action validator is the final gate for editor operations.
- Notion material creation stores metadata and links only; no source image is copied to a new storage bucket.
- Private material endpoints continue to validate the Supabase user token server-side.

## Deployment

The Edge Function name is `geed-mcp` in Supabase project `rdzitdoarrfjugzogkrf`. The currently deployed function is version 25 with gateway `verify_jwt` enabled; the function also enforces the authenticated Supabase user on each MCP request.


### Human-style workflow and media insertion

New discovery tools:
- `get_editor_capabilities` describes supported operations and the recommended inspect → find materials → insert → edit → verify workflow.
- `search_my_materials` filters the signed-in user's Notion library by name, type, role and tags and returns safe material IDs/eligibility metadata.

Audio input:
- `manage_audio_tracks` → `add_youtube_track` accepts a pasted YouTube URL or an 11-character video ID. Supported URL forms include watch, youtu.be, Shorts, embed and live. GEED creates an embedded YouTube timeline track; it does not download or extract a standalone audio file.
- `manage_audio_tracks` → `add_audio_url` accepts a public HTTPS audio-file URL and adds it as a linked audio timeline clip. It does not duplicate the source file in GEED.
- `insert_materials_into_studio` → `add_private_audio_or_voice` inserts supported private Notion audio, music, voiceover and sound-effect materials. `add_community_asset` inserts approved community images or audio.
- Existing audio editing supports clip splitting at the playhead, volume, start frame, in/out frame and synchronized playback.

Limitations are explicit: YouTube tracks do not expose local waveform samples; CORS-restricted external audio cannot be decoded for waveform display; TTS currently exposes the local Phương Linh voice only; and the mixer does not include EQ, multiband compression or loudness normalization. Local file upload from ChatGPT is not implemented by this MCP bridge.

The browser bridge now accepts only public HTTPS audio URLs and rejects YouTube domains from the generic audio URL operation; use the dedicated YouTube operation for those.


## Durable long-running workflows

The connector's `run_editor_workflow` accepts up to 500 validated editor actions and stores the plan and checkpoints in Supabase. It returns a `workflowId` rather than holding one MCP request open for the entire project. Call `continue_editor_workflow` to advance one verified step at a time, `get_editor_workflow` to inspect progress, and `cancel_editor_workflow` to stop. Workflows do not have a fixed wall-clock deadline or automatic expiry. The signed-in GEED browser tab must be online to execute each editor action; a paused workflow can resume after the tab is reopened. A running browser action is never silently replayed after an uncertain disconnect.




### Audio track controls

`manage_audio_tracks.set_track_properties` supports volume, timeline start, in/out frames, and fade-in/fade-out. Fade lengths can be passed as `fadeInSeconds` / `fadeOutSeconds` or frame counts. YouTube remains an embedded reference; it is not downloaded into GEED.
