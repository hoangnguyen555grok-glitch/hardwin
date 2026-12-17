# Music library — URL-only workflow

Geed Hardwin exposes the Notion-backed music library at `/music.html`.

## Storage model

- Music records use the existing Notion material data source. The dedicated Notion page is a filtered view, not a second copy of the materials database.
- A record stores only a title, type, license status, duration, notes and HTTPS source URL.
- Direct audio is played from its source URL in the browser. Geed does not upload the audio binary to Vercel or duplicate it in Notion.
- The browser may still hold temporary playback buffers in memory/cache.

## Supported sources

### YouTube

A YouTube URL is saved as a reference and displayed through the visible, standard YouTube embedded player. It is not converted into an audio-only track. YouTube audio/video extraction, background playback and downloading are not implemented.

### Direct audio URL

For a soundtrack that can be placed on the editor timeline, use a public HTTPS URL pointing to a direct audio resource. The remote host must allow CORS so that the browser can play and capture the audio track during video export. The editor stores the source URL in the audio layer metadata and reuses the existing timeline controls (move, trim, volume, fade and split).

Use only audio that the project owner created, licensed or otherwise has permission to use.

## Editor handoff

The music page validates the URL and reads media metadata through an anonymous-CORS audio element, then passes a small sessionStorage handoff (URL, name, duration and Notion record ID) back to the editor. No audio bytes are placed in that handoff.
