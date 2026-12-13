# Geed Hardwin — local browser TTS

## Active implementation

The Audio workspace offers three distinct engines: **Geed / KorvaTTS Phương Linh** runs locally in the browser; **Edge TTS** restores the former Vietnamese voices **Hoài My** and **Nam Minh** through the protected Cloudflare Worker; and **Piper VIVOS** is an optional short-text fallback. Only the local Phương Linh engine keeps text on-device. Edge TTS and Piper send text to their upstream providers after the user explicitly selects that engine and clicks Generate.

- Model repository: https://huggingface.co/dogenthq/KorvaTTS
- Open-source source code: https://github.com/dogenthq/KorvaTTS
- Voice model licence: Apache-2.0; source and weights are separately licensed. See `third_party/KORVATTS-MODEL-LICENSE.md`.
- Browser runtime lineage: adapted from Supertonic Web (MIT). See `third_party/KORVATTS-NOTICE.md` and `third_party/SUPERTONIC-MIT-LICENSE.txt`.
- ONNX Runtime Web is MIT licensed. See `third_party/ONNXRUNTIME-WEB-MIT-LICENSE.txt`.

## Model and storage behaviour

The ONNX weights and Phương Linh voice-style file are fetched from the public model repository only after the user presses **Tạo giọng Phương Linh**. Model requests use `cache: no-store`, are read into memory and passed to ONNX Runtime. Model weights are not committed to GitHub, included in the Vercel deployment bundle, or written to IndexedDB / Cache Storage. Leaving the page releases the in-memory ONNX sessions.

The largest single graph, `vector_estimator.onnx`, is approximately 256 MB. The other three ONNX graphs, voice-style JSON, text indexer/configuration and ONNX Runtime/WASM files add to the first-run download. A modern desktop browser with sufficient available RAM is recommended. WebGPU is preferred where available; otherwise the engine falls back to WASM and may take longer.

Vercel serves only the application code and UI. GitHub stores source, tests and licence/attribution documents. Neither service performs TTS inference or stores generated speech.

## Audio handoff to Edit

Before the user clicks **Đưa vào Edit**, the WAV Blob exists only in the current browser tab's memory. The button uses the existing one-time browser handoff:

1. Store the generated Blob in IndexedDB in the current browser with a 15-minute TTL.
2. Navigate to the existing editor handoff route.
3. The editor reads the File from IndexedDB and dispatches it through the existing audio input to create a normal audio timeline layer.
4. `takeGeneratedAudio` deletes the IndexedDB record after it is read; expired records are also cleaned up.

This is temporary browser-local handoff storage only. Generated audio is not sent to GitHub, Vercel, Cloudflare, R2, Supabase, Notion or an external TTS provider.

## Deliberate limits

- Local engine: Vietnamese female voice Phương Linh.
- Restored community Edge TTS voices: Hoài My (female) and Nam Minh (male); unofficial upstream, may be throttled or return 403.
- Piper VIVOS fallback: 3–500 characters per request.
- Vietnamese speech synthesis in the UI.
- Text input limited to 5,000 characters per generation.
- Speed control is a client-side inference setting.
- No voice cloning or audio-library feature is part of this integration. Edge TTS is an unofficial community integration, not a Microsoft-supported API; it has no guaranteed quota or SLA and may stop working without notice. Text submitted through Edge TTS is sent to Microsoft's consumer speech endpoint. Do not submit confidential text through Edge TTS or Piper.
- Generated audio is previewed and can be sent to Edit; it is not automatically uploaded or saved to a server.

## Validation still required

Automated tests cover Vietnamese text normalization, 300-character chunk boundaries, WAV encoding, browser-only provider wiring and temporary handoff. A live end-to-end browser generation with the full ONNX weights is still required to validate model loading, CORS, memory headroom, audio clarity and performance on the user's desktop.


## Optional fast fallback — Piper VIVOS

The voice workspace also exposes a separate **Piper VIVOS** fallback button for short text (3–500 characters). This option does not download a local model. Only after the user explicitly clicks the Piper button does the browser send the text through the existing protected Cloudflare Worker to TTS.ai. The Worker is configured with `TTSAI_TTS_ENABLED=true`, Turnstile verification and a rate limiter. The upstream provider returns the generated audio to the browser; the Worker does not persist the audio. TTS.ai is a third party, so users should not send confidential text through this option. Its free limits and availability may change.

KorvaTTS remains the default and private on-device option. It now defaults to an 8-step fast draft, with 16-step balanced and 24-step high-quality choices. Fewer denoising steps reduce synthesis work but can reduce naturalness; the 24-step option remains available. This does not reduce the first-run model download, because the same four ONNX graphs are still needed. The large model is intentionally not persisted to disk: after closing the tab, the next session may need to download it again.

Generated WAV/MP3 audio remains in tab memory until the user explicitly sends it to Edit. The existing one-time IndexedDB handoff remains local to the browser and is deleted when the editor receives the file or after its 15-minute expiry. No generated audio is committed to GitHub or included in Vercel deployments.


## Restored legacy voices — Edge TTS

The former community voice engine is restored as a separate choice in the UI:
- `vi-VN-HoaiMyNeural` — Hoài My (female).
- `vi-VN-NamMinhNeural` — Nam Minh (male).

The Cloudflare Worker imports the existing MIT-attributed `cloudflare/edge-tts-engine.js` module, applies the existing Turnstile and per-IP rate limiter, chunks text to at most 12 chunks of 1,000 characters, and returns MP3 with `cache-control: no-store`. It does not store generated audio. This is an unofficial community integration against Microsoft consumer speech endpoints; upstream 403/throttling remains possible and there is no guaranteed quota or SLA. Use only text you are allowed to send to that third-party service.

The UI now has one consistent flow: choose the engine (local Phương Linh / Edge TTS / Piper), choose an Edge voice when applicable, set speed, generate, preview, then explicitly transfer to Edit. Piper remains capped at 500 characters. Phương Linh's 8/16/24-step quality control is shown only for the local engine.
