# AI Agent clarification and workspace navigation

## Clarification flow
- Clear, non-destructive editor requests should begin with inspection or a supported editor action.
- If the agent needs one essential detail, it returns a short question without running an action.
- The pending question and original request remain in the active browser tab only. The user's next reply is sent with that context.
- A change of signed-in user clears pending clarification state.

## Account access messages
- Missing entitlement, disabled AI, inactive account, zero configured quota and exhausted monthly quota are distinct conditions.
- When the entitlement gate rejects a request, the UI states that no request reached the model.
- Account entitlement and quota values are never changed by the client.

## Workspace navigation
Personal materials, the community library and audio workspace link to each other, and each keeps a route back to the editor. These links are responsive and keyboard accessible.


The personal materials header uses a labeled navigation landmark for assistive technology; the three workspaces remain linked at desktop and narrow viewport widths.
