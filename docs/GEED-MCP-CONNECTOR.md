# GEED Studio MCP Connector

GEED's authenticated MCP endpoint is hosted in the existing Supabase project. It connects ChatGPT to the active GEED Studio browser tab; the editor's project and image data remain in the browser unless the user explicitly saves or exports them.

## Server URL

`https://rdzitdoarrfjugzogkrf.supabase.co/functions/v1/geed-mcp`

Transport: MCP Streamable HTTP.

Authorization server:

`https://rdzitdoarrfjugzogkrf.supabase.co/auth/v1`

Protected-resource metadata:

`https://rdzitdoarrfjugzogkrf.supabase.co/functions/v1/geed-mcp/oauth-protected-resource`

## Required Supabase Auth setup

The Edge Function is deployed with gateway JWT verification disabled so OAuth discovery can answer unauthenticated requests. The function itself requires a valid user token through `withSupabase({ auth: "user" })`.

The Supabase project currently publishes an ES256 JWKS signing key. The OAuth 2.1 server must still be enabled in the Supabase Dashboard:

1. Open the GEED Supabase project.
2. Go to **Authentication → OAuth Server**.
3. Enable the OAuth 2.1 server.
4. Set the authorization path to `/oauth/consent`.
5. Enable dynamic client registration for MCP clients.
6. In **Authentication → URL Configuration**, set the Site URL to `https://geed-hardwin.vercel.app`.
7. Confirm the consent page is available at `https://geed-hardwin.vercel.app/oauth/consent/`.

Do not disable Google sign-in. The consent page reuses the existing GEED Supabase Auth session and storage key.

## ChatGPT setup

In a ChatGPT workspace that supports custom MCP servers, enable Developer Mode, add a custom server, and paste the Server URL above. Use OAuth when prompted. No desktop application, local runtime, CLI, or project download is required.

## Tools

- `get_editor_status`: read the live editor snapshot from the signed-in user's active GEED tab.
- `execute_editor_action`: dispatch a validated action to that tab and return the editor's verified result.
- `get_editor_action_result`: check a queued action if the browser did not finish before the initial MCP request timed out.
- `search_community_assets`: search approved public community materials.
- `get_private_materials`: read the signed-in user's Notion materials.
- `add_material_link`: create a Notion material record from public HTTPS links; it does not upload or duplicate the source file.

## Browser bridge behavior

The GEED tab registers a short-lived editor session in Supabase and refreshes its heartbeat every five seconds. MCP commands are scoped by the authenticated user's Supabase identity and the active browser session. The browser validates actions using the existing `validateBrowserAgentAction` logic and verifies the editor state after execution.

The browser tab must remain open and signed in while editor actions run. If it closes or becomes inactive, the MCP server refuses to queue new editor actions. The command queue is user-scoped with Row Level Security and expired rows are cleaned up by the browser bridge.

Deleting selected layers still opens GEED's in-editor confirmation dialog. Export tools start the export in the browser; downloads are handled by that browser session.

## Security boundaries

- No anonymous write tools.
- No access to another user's materials or editor queue.
- MCP can operate only the user's active GEED editor tab.
- The browser's action validator is the final gate for editor operations.
- Notion material creation stores metadata and links only; no source image is copied to a new storage bucket.
- Private material endpoints continue to validate the Supabase user token server-side.

## Deployment

The Edge Function name is `geed-mcp` in Supabase project `rdzitdoarrfjugzogkrf`. Its gateway `verify_jwt` is false only because the MCP OAuth protected-resource middleware must serve discovery; user authentication is enforced by the function middleware on every MCP request.
