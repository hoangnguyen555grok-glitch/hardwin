# Community asset catalog — owner workflow

## What the public library shows

Geed Hardwin does **not** receive or store community media files in this workflow. The public library merges the static catalog at `assets/community-library.json` with metadata from the Notion source-material database. It reads all database pages (with pagination) so the community can discover the available backgrounds, characters, props, effects, audio, and fonts.

The Notion catalog uses three visibility levels:

- **Public preview — licence “Miễn phí”, status “Mới” or “Đang dùng”:** show the asset title, category, public cover/preview image, and creator/source page. Do not expose the gated original-download URL or enable editor insertion until the owner has approved the file and its direct usage rights.
- **Usable file — status “Đã duyệt” and licence “Tự tạo”, “Được cấp phép”, or “Miễn phí”:** show the Notion file or a safe public file link. The editor can use only approved image/audio assets with a real file URL. Notion file links are refreshed by the server on each page load.
- **Metadata only — missing/unclear licence, or private account-owned draft:** show only a restricted information card when appropriate; do not expose preview, download or source links. Private UUID-owned drafts remain hidden unless explicitly approved with an allowed public licence.

This lets the community explore the whole public catalogue without turning a thumbnail, source page, or “free” label into permission to redistribute the original source project. A source webpage may have its own download gate or additional terms. The public library links to that source page for pending materials; it does not bypass the gate.

## Storage model

The browser reads the catalog from Geed, then loads each published image/audio/video directly from its external host or Notion. Geed does not proxy the media bytes, copy them into Supabase, save them to R2, or embed them as base64 in the project. A project stores external URLs and a small amount of resource metadata.

This removes Geed's object-storage usage for these assets. It does **not** make hosting free for the creator: their provider still stores the file and serves the bytes to each viewer. The host may apply bandwidth, request, CORS or access restrictions.

## Add an owner-curated asset

1. Create or edit the graphic/audio in the cloud tools you use.
2. Put the finished file on a public HTTPS object/CDN host that you control. Use a direct file URL, not a share-page URL that needs a login.
3. For images/audio intended to be used by the editor, configure CORS to allow `https://geed-hardwin.vercel.app` (or `*` for intentionally public assets). The editor uses anonymous cross-origin loading so canvas export can read the image.
4. Add metadata to the Notion material database or `assets/community-library.json`. Commit metadata only; do not commit large media binaries to this repository.
5. Mark the Notion row `Đã duyệt` only after checking rights, attribution, file type, dimensions, size and stable access.
6. Check the live community page, preview and editor import before keeping the item published.

Example static catalog record:

```json
{
  "id": "forest-dawn-bg",
  "title": "Rừng thông buổi sớm",
  "category": "backgrounds",
  "mediaType": "image",
  "url": "https://cdn.example.com/geed/forest-dawn.webp",
  "thumbnailUrl": "https://cdn.example.com/geed/forest-dawn-thumb.webp",
  "description": "Bối cảnh rừng thông có sương nhẹ, khung ngang 16:9.",
  "tags": ["rừng thông", "sương", "buổi sáng"],
  "author": "Geed Hardwin",
  "license": "Geed Hardwin original",
  "attribution": "Thiết kế và sở hữu bởi Geed Hardwin",
  "supportsEditor": true,
  "status": "published"
}
```

Supported categories: `backgrounds`, `characters`, `props`, `audio`, `effects`, `fonts`.

Supported media types in the catalog: `image`, `audio`, `video`, `font`.

In the current editor bridge:
- Approved images and audio with `supportsEditor: true` can be inserted into the editor by the user or an allow-listed AI action. A newly inserted community image can then receive one bounded start/end motion via AI, but only while that same unanimated image is selected and identified by its catalog ID. This action does not overwrite an existing animation.
- Video clips can be previewed in the library but are not video layers in the editor timeline yet.
- Fonts can be listed but are not yet loaded from the community catalog.
- Use only direct, public HTTPS file URLs. Avoid URLs containing temporary signatures that expire in static records.

## Community suggestions

The "Đề xuất tài nguyên bằng link" form creates a GitHub issue containing metadata and an external URL. It does not upload the file. The submitter must have a GitHub account. The issue is a review request, not automatic publication.

Only publish an item as an editor-ready file after checking:
- the URL is publicly reachable and stable;
- the submitter owns the work or has permission to share it;
- the licence/attribution is recorded;
- the file type, dimensions and size are reasonable;
- the host provides CORS headers for editor-capable images/audio.

## Privacy and operating costs

Do not put private project files, personal data, private bucket URLs or account tokens in this public catalog. The catalog and all published media URLs are public. Do not use a user's private upload for AI training or publish it without an explicit rights grant.

Geed's static manifest consumes a small amount of repository/deployment bandwidth, but the image/audio/video bytes stay with the external host. Every viewer downloads from that host directly; hosting and egress cost/limits belong to the external provider/account holder. If we later proxy media through Geed or mirror it into R2, this no-Geed-media-storage model changes and must be reviewed separately.
