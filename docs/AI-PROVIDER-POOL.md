# Geed Hardwin — expanded AI provider pool

Reviewed: 2026-12-05

## Provider support

The router uses a small OpenAI-compatible adapter wherever the provider supports chat completions, plus dedicated adapters already present for Gemini and Anthropic.

| Provider | Adapter / endpoint | Enablement |
|---|---|---|
| OpenRouter | OpenAI-compatible; `openrouter/free` or a `:free` model ID | Free model IDs only by default; subject to provider rate limits |
| Groq | OpenAI-compatible | Requires explicit Free-tier and billing-disabled confirmations |
| Cloudflare Workers AI | OpenAI-compatible account endpoint | Requires Free allocation, endpoint, and billing-disabled confirmations |
| Gemini Developer API | Native Gemini adapter | Requires a model with Free-tier pricing plus billing-disabled confirmation |
| Doubao Ark | OpenAI-compatible `/chat/completions` at the Ark data-plane endpoint | Promotional free token quota is opt-in only: owner must confirm the exact quota and disable billing in Geed |
| DeepSeek | OpenAI-compatible | Existing adapter; paid/credited account only unless provider grants account-specific credits |
| Z.ai | OpenAI-compatible at `https://api.z.ai/api/paas/v4` | New adapter; paid/resource-package or separately entitled Coding Plan only |
| GLM / BigModel | OpenAI-compatible | Existing adapter; account entitlement required |
| xAI / Grok | OpenAI-compatible | Existing adapter; paid API |
| Anthropic / Claude | Native Messages adapter | Existing adapter; paid API or credits explicitly granted to the owner's own account |
| Qwen / DashScope | OpenAI-compatible | Existing adapter; account entitlement required |
| OpenAI | OpenAI-compatible | Existing adapter; paid API |

The default router now appends Doubao as a final fallback when its free-quota and no-billing flags are explicitly set, even if an older provider-order variable predates this addition. A task-specific provider order still controls the requested order; confirmed Doubao remains available as the final fallback.

## Required environment variables

All credentials stay server-side in Vercel. Never place them in Git, browser code, public issues, logs, or chat messages.

- Doubao: `GEED_AI_DOUBAO_API_KEY`, `GEED_AI_DOUBAO_MODEL`, `GEED_AI_DOUBAO_FREE_QUOTA_CONFIRMED=true`, `GEED_AI_DOUBAO_BILLING_DISABLED=true`. Optional `GEED_AI_DOUBAO_BASE_URL` overrides the default Beijing Ark endpoint for the owner's region.
- Z.ai: `GEED_AI_ZAI_API_KEY`, `GEED_AI_ZAI_MODEL`. It stays disabled unless the owner explicitly turns on `GEED_AI_ALLOW_PAID_PROVIDERS=true`.
- DeepSeek, xAI, Anthropic, Qwen, GLM and OpenAI already have provider adapters and their corresponding `GEED_AI_<PROVIDER>_API_KEY` / `_MODEL` settings. Paid adapters also remain gated behind the global paid-provider switch.

For Doubao's promotional quota, verify model-specific remaining credits and account billing state in the owner's Volcengine Ark console. The public Ark product page advertises 500,000 free text tokens for selected Seed models; this is a promotional quota, not an unlimited recurring tier. If the selected model or account does not show a free balance, do not enable the flags.

## Credential and community safety

GitHub repository access is for source code, licenses, SDKs and integration examples. GitHub App connections do not expose Actions Secrets, and the project must not harvest API keys accidentally committed by third parties. A key found in a public repository is compromised, not a community grant. Use only credentials issued to the project owner or a provider's documented public endpoint that explicitly allows anonymous use.

No provider is called until both the provider key/model and the relevant enablement flags are present. Paid providers remain excluded unless the owner explicitly allows them. Usage accounting continues to record every model request and token; provider limits are not bypassed.
