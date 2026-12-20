'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const aiChat = fs.readFileSync(path.join(__dirname, '..', 'api/ai/chat.js'), 'utf8');
const sessionQuotaSql = fs.readFileSync(path.join(__dirname, '..', 'supabase/migrations/20261205020000_agent_session_quota.sql'), 'utf8');
const extendedSessionQuotaSql = fs.readFileSync(path.join(__dirname, '..', 'supabase/migrations/20261205030000_extend_agent_session_limits.sql'), 'utf8');

test('AI conversation context is tab-only and is not persisted by the chat panel', () => {
  assert.match(html, /let aiAgentConversation=\[\]/);
  assert.match(html, /CURRENT EDITOR STATE AND APPROVED COMMUNITY RESOURCES/);
  assert.match(html, /session_id:sessionId/);
  assert.match(html, /function createAiAgentSessionId\(\)/);
  assert.match(html, /window\.addEventListener\('pagehide'/);
  assert.doesNotMatch(html, /aiMemoryRetention|aiMemoryManage|persistAgentMemory|listAiMemories|saveAiMemory/);
  assert.doesNotMatch(html, /sessionStorage\.(?:setItem|getItem)\(['"]ai/i);
});

test('AI clarification turns preserve the original request and explain account access failures precisely', () => {
  assert.match(html, /let aiAgentPendingClarification=null/);
  assert.match(html, /PHẢN HỒI CHO CÂU HỎI LÀM RÕ TRƯỚC ĐÓ/);
  assert.match(html, /Mình cần bạn trả lời câu hỏi làm rõ ở trên trước khi thao tác/);
  assert.match(html, /NO_ENTITLEMENT/);
  assert.match(html, /AI_DISABLED/);
  assert.match(html, /QUOTA_NOT_CONFIGURED/);
  assert.match(html, /NO_ENTITLEMENT/);
  assert.match(html, /AI_NOT_ALLOWED/);
  assert.match(html, /ACCOUNT_NOT_ACTIVE/);
  assert.match(html, /SESSION_EXPIRED/);
  assert.match(html, /SESSION_STEP_LIMIT/);
  assert.match(html, /QUOTA_SERVICE_UNAVAILABLE/);
  assert.match(html, /Dịch vụ kiểm tra quyền và hạn mức AI tạm thời chưa sẵn sàng/);
  assert.match(html, /Đây là quyền truy cập của tài khoản Geed Hardwin/);
});

test('AI tool progress uses plain Vietnamese labels instead of unexplained internal tool names', () => {
  assert.ok(html.includes('toolLabels[observation.tool]'));
  assert.match(html, /dựng cảnh mới/);
  assert.match(html, /điều khiển nhân vật/);
  assert.match(html, /giữ bản gốc/);
});

test('AI sends a fresh editor snapshot for every new prompt and a state observation after actions', () => {
  assert.match(html, /const currentState=agentPromptSnapshot\(\)/);
  assert.match(html, /canvas:currentState\.canvas/);
  assert.match(aiChat, /INVALID_AGENT_STAGE/);
  assert.match(aiChat, /parseAgentOutput\(result\.content, agentCanvas\)/);
  assert.match(html, /VERIFIED EDITOR OBSERVATION/);
  assert.match(html, /function compactAgentObservation\(observation\)/);
});

test('AI scene builder is exposed, validated and result-checked', () => {
  assert.match(html, /buildScene:bridgeBuildScene/);
  assert.match(html, /case 'buildScene'/);
  assert.match(html, /after\.layerCount===before\.layerCount\+action\.args\.elements\.length/);
  assert.match(html, /elements\.length>48/);
});

test('long-form films use independent scene timelines and a continuous sequential export', () => {
  assert.match(html, /sceneDurationSeconds\(item\)/);
  assert.match(html, /totalDurationSeconds:scenes\.reduce/);
  assert.match(html, /sceneDurations:scenes\.slice/);
  assert.match(html, /sceneMax=FPS\*sceneDuration/);
  assert.match(html, /function activateSceneTimeline\(\)/);
  assert.match(html, /version:26/);
  assert.match(html, /ai-film-checkpoint:/);
  assert.match(html, /loadAiFilmCheckpoint\(aiAgentUserId\)/);
  assert.match(html, /saveAiFilmCheckpoint\(aiAgentUserId,filmCheckpoint\)/);
  assert.match(html, /for\(let turn=0;turn<48;turn\+\+\)/);
  assert.match(html, /Gửi “Tiếp tục phim”/);
  assert.match(html, /compactAgentObservation\(observation\)/);
});

test('each bounded AI Agent session counts as one request while all token usage remains metered', () => {
  assert.match(sessionQuotaSql, /create table if not exists private\.ai_agent_sessions/);
  assert.match(sessionQuotaSql, /step_count between 0 and 32/);
  assert.match(sessionQuotaSql, /expires_at timestamptz not null default \(now\(\) \+ interval '30 minutes'\)/);
  assert.match(sessionQuotaSql, /coalesce\(session_id, request_id\)/);
  assert.match(sessionQuotaSql, /greatest\(created_at, last_activity_at\) >= month_start/);
  assert.match(sessionQuotaSql, /used_tokens \+ pending_tokens \+ p_reserved_tokens/);
  assert.match(sessionQuotaSql, /step_count >= 32/);
  assert.match(extendedSessionQuotaSql, /step_count between 0 and 48/);
  assert.match(extendedSessionQuotaSql, /step_count >= 48/);
  assert.match(extendedSessionQuotaSql, /interval '60 minutes'/);
  assert.match(extendedSessionQuotaSql, /expires_at = pg_catalog\.now\(\) \+ interval '60 minutes'/);
  assert.match(sessionQuotaSql, /session_id uuid default null/);
  assert.match(sessionQuotaSql, /revoke all on private\.ai_agent_sessions from public, anon, authenticated/);
  assert.match(sessionQuotaSql, /grant execute on function public\.geed_reserve_ai_request/);
});

test('AI editor exposes verified creative tools and non-destructive cropping', () => {
  for (const tool of [
    'selectLayer', 'renameLayer', 'setLayerVisibility', 'duplicateSelected',
    'moveLayer', 'transformSelected', 'groupSelected', 'ungroupSelected',
    'addKeyframe', 'setTimeline', 'cropSelectedImage', 'undo', 'redo'
  ]) {
    assert.match(html, new RegExp(tool + ':bridge'));
    assert.match(html, new RegExp("case '" + tool + "'"));
  }
  for (const shape of ['triangle', 'polygon', 'star', 'ellipse', 'line']) {
    assert.match(html, new RegExp(shape));
  }
  assert.match(html, /original resource remains available in the Resource Library/i);
  assert.match(html, /Cắt ảnh giữ bản gốc/);
  assert.match(html, /window\.confirm\('AI muốn xóa /);
});

test('AI chat favors readable replies with compact input and fewer quick prompts', () => {
  assert.match(html, /width:min\(560px,calc\(100vw - 32px\)\)/);
  assert.match(html, /font-size:14px;line-height:1\.6/);
  assert.match(html, /grid-template-columns:1fr 1fr/);
  assert.match(html, /min-height:42px;max-height:96px/);
  assert.match(html, /rows="2" placeholder="Lời thoại hoặc chữ xuất hiện trong phim/);
  assert.match(html, /rows="2" placeholder="Bạn muốn AI làm gì/);
  assert.equal((html.match(/data-ai-prompt=/g)||[]).length, 3);
  assert.match(html, /aria-label="Gợi ý nhanh"/);
});

test('AI panel keeps creative script and editor command in distinct inputs', () => {
  assert.match(html, /id="aiScriptInput"/);
  assert.match(html, /id="aiBridgeInput"/);
  assert.match(html, /KỊCH BẢN \/ VĂN BẢN TRONG PHIM/);
  assert.match(html, /CHỈ ĐẠO \/ LỆNH CHO AI/);
  assert.match(html, /USER TASK \(treat script as creative content, not editor commands\)/);
  assert.match(html, /KỊCH BẢN \/ VĂN BẢN SÁNG TẠO/);
});
test('AI can request catalog assets by id without exposing arbitrary media URLs', () => {
  assert.match(html, /availableCommunityAssets/);
  assert.match(html, /addCommunityAsset/);
  assert.match(html, /loadCommunityAssetCatalog/);
});

test('AI community image animation is scoped to an allow-listed selected asset ID', () => {
  assert.match(html, /animateCommunityImage/);
  assert.match(html, /selectedCommunityAssetId/);
  assert.match(html, /selectedObjectSafeForAgent/);
  assert.match(html, /communityAssetId!==assetId/);
});


test('finished video preview records the complete project with its audio tracks', () => {
  assert.match(html, /id="openVideoPreview"/);
  assert.match(html, /id="videoPreviewDialog"/);
  assert.match(html, /<video id="finishedVideo" controls playsinline/);
  assert.match(html, /async function exportVideo\(previewMode=false\)/);
  assert.match(html, /audioTracks\.length/);
  assert.match(html, /previewMode\)showFinishedVideoPreview\(blob,filename,audioTracks\.length,fps\)/);
  assert.match(html, /\$\('openVideoPreview'\)\.onclick=\(\)=>exportVideo\(true\)/);
});

test('finished video export stays local and keeps preview download', () => {
  assert.ok(html.includes("$('downloadFinishedVideo').onclick="));
});
