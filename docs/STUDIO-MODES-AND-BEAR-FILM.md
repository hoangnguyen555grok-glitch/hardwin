# Geed Hardwin — Short Studio, Film Studio and bear animation workflow

## Scope of this upgrade

This change introduces the first adaptive-studio layer without removing the existing 2D animation editor or changing production directly.

- Short Studio and Film Studio are separate workspace modes using the same project, scene, symbol and asset data. Entering Short Studio selects the 9:16 preset; entering Film Studio selects 16:9. Users can then choose another supported aspect ratio.
- Stage presets: YouTube landscape (1280×720, 16:9), Shorts/TikTok portrait (720×1280, 9:16), square (1080×1080, 1:1), and social portrait (1080×1350, 4:5).
- Stage dimensions and selected studio mode are saved in project JSON. Older projects without canvas metadata continue to load as 1280×720.
- Changing to another preset scales existing artwork, keyframe geometry, path anchors, pivots and symbol content uniformly around the center. This preserves proportions and avoids stretching characters. Review and recompose the scene after changing aspect ratio; automatic intelligent reframing is not claimed.
- Export PNG sequence now counts and renders each scene using that scene's own duration and writes per-scene frame counts into the manifest.

## Bear animation production checklist

1. **Create a reusable character bible.** Decide bear silhouette, fur palette, muzzle/eyes, clothing, accessories, body proportions, face variants and personality. Keep the same design across all shots.
2. **Prepare the source artwork.** Use a clean full-body front/three-quarter character image with a transparent background where possible. Keep an untouched source in the Resource Library.
3. **Cut out and inspect.** Use the local cut-out tool when the source is suitable. Check head, torso, arms, legs and overlap; stop rather than accepting a broken segmentation.
4. **Rig and skin.** Create/inspect the skeleton, mesh-skin and IK chain. The generated spine is the parent of both upper arms and thighs; forearms and shins attach to their upper segments so torso movement carries the limbs. Verify shoulder, elbow, hip, knee and neck movement. Reuse the existing rig instead of generating a second rig.
5. **Build reusable actions.** Create idle, blink, walk, run, wave, jump, dance, crouch, turn and reaction poses. The current rig presets include stand/idle, walk, run, jump, wave, dance and crouch; refine timing and poses with editable bone keyframes. Package repeatable sequences as MovieClip symbols and save variants for facial expressions.
6. **Create the scene kit.** Make reusable backgrounds, props, foreground layers and camera moves. Assign background/character/prop roles and sort the stack.
7. **Direct the episode.** Write a premise, beginning, escalation, climax and payoff; split it into shots and scenes with duration, camera framing, character action and reusable assets.
8. **Produce scene by scene.** Let the AI Agent add or modify one bounded step at a time, inspect the editor observation, and checkpoint continuity before moving on. Keep human review between major scenes.
9. **Reframe for each platform.** Produce the main 16:9 film, then create a 9:16 cut by changing stage preset and manually reframing important characters, titles and action. Do not stretch the artwork.
10. **Preview and export.** Review the full episode, confirm each scene's timing and render compatibility, save the project JSON, then export video or PNG sequence. Large exports remain subject to browser codec, memory and frame-count constraints.

## Current boundaries

- The two studio modes are a first-pass workspace distinction, not yet separate NLE-grade editing applications.
- Adaptive stage sizing preserves geometry but does not automatically recompose each shot for portrait framing.
- The automatic cut-out tool relies on MediaPipe's human-like pose landmarks and segmentation mask. Some stylized bear illustrations will not be detected; use pre-separated transparent PNG parts or a manual bone rig in that case. The AI must stop rather than claim a failed detection succeeded. A single flat image can receive pan/zoom/rotation, but that is not independent limb animation; articulated movement requires separated parts or a valid cut-out, a connected rig and pose keys.
- The agent can orchestrate existing editor tools, but it does not yet have a robust visual critique loop that analyses rendered frames and autonomously revises them.
- Video export still uses browser MediaRecorder. For lengthy, high-resolution projects, a resumable server-side render/mux pipeline is a future milestone.
- Voice generation, music composition, automatic lip-sync and subtitle timing remain intentionally deferred to a later milestone.
- New API provider credentials must be stored in encrypted server environment variables. Never commit keys, paste them into chat, expose them in browser code, or print them in logs.
- Community images and audio are inserted by external URL when the provider allows it; they are not uploaded into the Geed repository or written to the user's computer. The browser still decodes images for display and the project may retain references/metadata. The MediaPipe pose model is loaded only when Auto Cutout is used and released when the image editor closes. Large cut-out PNG parts and saved project exports can increase browser memory or project-file size, so keep source artwork, create only the needed rig parts and clean unused project assets.

## Acceptance checks for this milestone

- Existing version 25 and earlier projects open using their saved scene/timeline data and default to the legacy 1280×720 stage.
- New projects persist the stage dimensions and studio mode in saved JSON.
- Switching presets preserves aspect ratio and transforms layer/keyframe/path geometry without deforming artwork.
- Switching workspace modes does not discard scene/layer/symbol data.
- PNG sequence exports all frames from every scene using independent scene duration metadata.
- AI Director prompt includes actual canvas dimensions and reusable cut-out bear animation guidance.
