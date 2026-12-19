# GEED Studio Connector — MCP

## Purpose

Expose a small, read-only GEED Studio connector to ChatGPT using the existing Vercel application. The endpoint is `POST https://geed-hardwin.vercel.app/api/mcp`.

## Initial tools

- `get_geed_status`: reports public GEED availability and connector scope.
- `search_community_assets`: searches the public, published community catalog and approved public Notion assets.
- `get_community_asset`: returns one public asset by ID.

All tools are marked read-only. The endpoint does not expose account-specific materials, private projects, browser sessions, editor state, AI provider credentials, or write/delete operations.

## Transport and security

- JSON-RPC 2.0 over HTTP POST (MCP Streamable HTTP request/response mode).
- Supports MCP protocol versions `2025-03-26`, `2025-06-18`, and `2025-11-25`.
- Validates any supplied Origin header against the exact ChatGPT and GEED origins.
- Uses no authentication because the first tools only expose already-public community data.
- Does not implement OAuth or claim to authenticate a GEED account. Customer-specific data and any write action must wait for a separately reviewed OAuth 2.1 resource-server flow.

## Deployment

Changes are developed on `feature/geed-chatgpt-mcp`. Do not merge to `main` or promote to Production until the preview endpoint, tool discovery, public-asset privacy behavior, and ChatGPT connection scan have been verified.

## Known limits

The initial connector is intentionally read-only. It is not yet an editor-control bridge and cannot add assets to a user's stage, modify a project, or export media. Those features require a user-authorized identity and explicit per-action permission checks.
