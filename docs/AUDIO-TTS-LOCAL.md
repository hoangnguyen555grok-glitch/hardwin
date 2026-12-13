# Geed Hardwin — local browser TTS

## Active implementation

The Audio workspace uses **KorvaTTS** with the Vietnamese female voice **Phương Linh**. Text is not sent to a speech-generation API. Model inference runs in the user's browser through ONNX Runtime Web, using WebGPU first and a WASM fallback.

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

- One female Vietnamese voice: Phương Linh.
- Vietnamese speech synthesis in the UI.
- Text input limited to 5,000 characters per generation.
- Speed control is a client-side inference setting.
- No voice cloning, subscription, API key, remote speech-generation service or audio-library feature is part of this integration.
- Generated audio is previewed and can be sent to Edit; it is not automatically uploaded or saved to a server.

## Validation still required

Automated tests cover Vietnamese text normalization, 300-character chunk boundaries, WAV encoding, browser-only provider wiring and temporary handoff. A live end-to-end browser generation with the full ONNX weights is still required to validate model loading, CORS, memory headroom, audio clarity and performance on the user's desktop.


## Optional fast fallback — Piper VIVOS

The voice workspace also exposes a separate **Piper VIVOS** fallback button for short text (3–500 characters). This option does not download a local model. Only after the user explicitly clicks the Piper button does the browser send the text through the existing protected Cloudflare Worker to TTS.ai. The Worker is configured with `TTSAI_TTS_ENABLED=true`, Turnstile verification and a rate limiter. The upstream provider returns the generated audio to the browser; the Worker does not persist the audio. TTS.ai is a third party, so users should not send confidential text through this option. Its free limits and availability may change.

KorvaTTS remains the default and private on-device option. It now defaults to an 8-step fast draft, with 16-step balanced and 24-step high-quality choices. Fewer denoising steps reduce synthesis work but can reduce naturalness; the 24-step option remains available. This does not reduce the first-run model download, because the same four ONNX graphs are still needed. The large model is intentionally not persisted to disk: after closing the tab, the next session may need to download it again.

Generated WAV/MP3 audio remains in tab memory until the user explicitly sends it to Edit. The existing one-time IndexedDB handoff remains local to the browser and is deleted when the editor receives the file or after its 15-minute expiry. No generated audio is committed to GitHub or included in Vercel deployments.
