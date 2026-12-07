# Asset-first bear animation production workflow

Geed Hardwin's AI Agent is an animation editor assistant, not an image generator. It should build films from the project's Resource Library, the approved community catalog, and connected private materials.

## Production sequence

1. Read the supplied script as creative content. Keep editor commands separate from dialogue and narration.
2. Break the story into reviewable scenes and shots. Maintain a compact continuity bible for character appearance, locations, props, and unresolved story beats.
3. Search the approved asset catalog and Resource Library. Reuse existing character, background, prop, effect, and audio assets by their exact IDs. If an asset is missing, report the gap rather than inventing a URL or claiming to generate an image.
4. Assign film roles and order the stage: backgrounds behind props, characters in front. Reuse existing character groups, rigs, MovieClips, and pose presets.
5. Plan camera framing and movement for each shot. Use separate scenes for shots that need different timing or camera treatment.
6. Animate with keyframes, connected bone rigs, IK, easing, holds, and reusable motion presets. A flat image can move as a whole layer; independent limb movement requires separated body-part layers and a rig.
7. Review scene timing, continuity, audio placement, and the complete sequence before starting the user's export workflow. Export remains a user-confirmed action.

## Stage-aware AI actions

The editor sends its active canvas width and height with each Agent turn. The server validates those dimensions and applies them to coordinate bounds for scene elements, character bones, IK targets, image motion, circle tools, transforms, and character-group movement. Older callers that omit canvas dimensions retain the 1280×720 compatibility default.

Accepted stage dimensions are integer widths and heights from 160 to 4096 pixels. The production UI currently uses 720×1280, 1080×1080, 1080×1350, and 1280×720 presets.

## Limitations

- Auto Cutout relies on human-like pose landmarks and may not segment stylized bears. Prepared transparent PNG parts or manual rigging remain the fallback.
- Community asset references reduce repository storage, but browsers still decode media and projects may embed imported resources.
- The Agent only calls editor tools from its explicit allow-list. It does not run arbitrary scripts or control unrelated websites.
- Video export is still a user-confirmed editor workflow; the Agent must not claim an export or upload completed without a verified editor observation.
