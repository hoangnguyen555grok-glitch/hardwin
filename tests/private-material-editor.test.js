'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const editor = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const page = fs.readFileSync(path.join(root, 'materials.html'), 'utf8');
const library = fs.readFileSync(path.join(root, 'lib/material-library.js'), 'utf8');

test('personal material cards offer Edit handoff for image, texture and audio assets', () => {
  assert.match(page, /id="materialsGrid"/);
  assert.match(library, /function supportsEditor\(item\)/);
  assert.match(library, /AUDIO_MATERIAL_TYPES/);
  assert.match(library, /getMaterialPreviewKind\(item\) === "image"/);
  assert.match(library, /"＋ Dùng ảnh xem trước trong Edit"/);
  assert.match(library, /use\.disabled = !\(item\.previewUrl \|\| item\.fileUrl\)/);
});

test('personal handoff stores only the material ID, not a temporary signed file URL', () => {
  assert.match(library, /sessionStorage\.setItem\("geedPrivateMaterialHandoff", String\(item\.id\)\)/);
  assert.doesNotMatch(library, /sessionStorage\.setItem\("geedPrivateMaterialHandoff",\s*item\.(?:previewUrl|fileUrl)/);
  assert.match(editor, /sessionStorage\.getItem\('geedPrivateMaterialHandoff'\)/);
  assert.match(editor, /await fetchPrivateMaterials\(\)/);
});

test('unlabeled private image URLs can be inserted without trusting the browser-side material catalog', () => {
  assert.ok(editor.includes('function isPrivateMaterialImage(item)'));
  assert.ok(editor.includes('const items=await fetchPrivateMaterials()'));
  assert.ok(editor.includes('unlabeled image URLs are valid'));
  assert.ok(editor.includes('result?.created?.privateMaterialId===action.args.materialId'));
  assert.ok(!editor.includes('agentSnapshot().privateMaterials.find(entry=>entry.id===materialId&&entry.supportsEditor)'));
});
test('editor rechecks private material access with the signed-in Supabase access token', () => {
  assert.match(editor, /async function waitForGeedHardwinAuth\(timeoutMs=/);
  assert.match(editor, /const auth=await waitForGeedHardwinAuth\(\)/);
  assert.match(editor, /let token=await auth\.getAccessToken\(\)/);
  assert.match(editor, /const request=\(\)=>fetch\('\/api\/materials'/);
  assert.match(editor, /authorization:'Bearer '\+token/);
  assert.match(editor, /response\.status===401&&token/);
  assert.match(editor, /isOperatorAuthenticated/);
  assert.match(editor, /materials\.find\(entry=>entry&&entry\.id===materialId\)/);
});

test('personal images enter both the stage and reusable project resource library', () => {
  assert.match(editor, /resource=\{id:localAssetId,name,dataUrl:url,privateMaterialId:materialId/);
  assert.match(editor, /makeObject\('image',[\s\S]*privateMaterialId:materialId/);
  assert.match(editor, /privateMaterialId:asset\.privateMaterialId\|\|undefined/);
  assert.match(editor, /makeObject\('audio'.*privateMaterialId:materialId/);
});

test('Notion temporary URLs are refreshed for saved personal material references', () => {
  assert.match(editor, /async function refreshSavedPrivateMaterialUrls/);
  assert.match(editor, /resourceLibrary\.images\|\|[\s\S]*privateMaterialId/);
  assert.match(editor, /for\(const sc of scenes\)[\s\S]*privateMaterialId/);
  assert.match(editor, /for\(const definition of symbolLibrary\)[\s\S]*privateMaterialId/);
  assert.match(editor, /await refreshSavedPrivateMaterialUrls\(\)/);
  assert.match(editor, /autosaveRestorePromise=restoreAutosave\(\)/);
});

test('editor inline JavaScript remains syntactically valid', () => {
  const match = editor.match(/<script>\s*([\s\S]*?)<\/script>/);
  assert.ok(match, 'editor inline script should exist');
  assert.doesNotThrow(() => new vm.Script(match[1], { filename: 'index.html inline script' }));
});

test('private library handoff does not upload or copy source files into GitHub or R2', () => {
  assert.doesNotMatch(library, /FileReader|localStorage|indexedDB|R2/);
  assert.match(editor, /tệp không được tải lên Geed Hardwin/);
});

test('editor accepts a real image cover for records whose original project type is Khác', () => {
  assert.match(library, /getMaterialPreviewKind\(item\) === "image"/);
  assert.match(library, /Dùng ảnh xem trước trong Edit/);
  assert.match(editor, /function isPrivateMaterialImage\(item\)/);
  assert.match(editor, /fetchPrivateMaterialImageUrl\(materialId\)/);
  assert.match(editor, /Ảnh đã được đưa lên sân khấu/);
  assert.match(editor, /Layer ảnh đã được chọn/);
  assert.match(editor, /x:W\/2,y:H\/2/);
});

test('workspace splitters have a usable hit area and track pointer drags reliably', () => {
  assert.match(editor, /--splitter-size:14px/);
  assert.match(editor, /\.workspace-splitter\.vertical:after\{width:4px;height:52px\}/);
  assert.match(editor, /document\.addEventListener\('pointermove',move,\{passive:false\}\)/);
  assert.match(editor, /document\.addEventListener\('pointerup',end\)/);
  assert.match(editor, /save\(axis==='horizontal'\?'timeline-v2'/);
});

test('imported images stay visible across the timeline and are offset from existing images', () => {
  assert.match(editor, /function nextStageImagePlacement\(width,height\)/);
  assert.match(editor, /const placement=nextStageImagePlacement\(width,height\)/);
  assert.match(editor, /outFrame:type==='image'\?MAX/);
  assert.match(editor, /x:placement\.x,y:placement\.y/);
  assert.match(editor, /Ảnh mới đã được đặt lệch để không che kín ảnh trước/);
});

test('preview-only materials do not claim that the original animation file is running', () => {
  assert.match(editor, /Đây là ảnh xem trước; tệp nguồn chưa được chạy thành hoạt ảnh trong editor/);
});


test('community asset handoff is only cleared after successful stage insertion', () => {
  const start = editor.indexOf('async function consumeCommunityAssetHandoff(){');
  const end = editor.indexOf('\n}\nwindow.addEventListener(\'load\'', start);
  assert.ok(start >= 0 && end > start, 'community handoff function should exist');
  const handoff = editor.slice(start, end);
  assert.ok(handoff.indexOf('await bridgeAddCommunityAsset') < handoff.indexOf("sessionStorage.removeItem('geedCommunityAssetHandoff')"));
  assert.match(handoff, /Tài nguyên vẫn được giữ để bạn có thể thử lại/);
});


test('stage has an editable pasteboard while preview and export remain cropped to the stage', () => {
  assert.match(editor, /const PASTEBOARD_MARGIN=160/);
  assert.match(editor, /W\+PASTEBOARD_MARGIN\*2/);
  assert.match(editor, /H\+PASTEBOARD_MARGIN\*2/);
  assert.match(editor, /VÙNG NHÁP/);
  assert.match(editor, /function rawCanvasPoint\(e\)[\s\S]*?-PASTEBOARD_MARGIN/);
  assert.match(editor, /if\(exportMode\)\{ctx\.clearRect\(0,0,W,H\)\}/);
  assert.match(editor, /if\(!exportMode\)ctx\.restore\(\)/);
  assert.match(editor, /function exportCanvasSurface\(scale=1\)[\s\S]*target\.width=Math\.round\(W\*scale\)/);
});


test('pasteboard coordinates are accepted by editor actions and remain bounded to the visible draft area', () => {
  assert.match(editor, /Math\.max\(-PASTEBOARD_MARGIN,Math\.min\(W\+PASTEBOARD_MARGIN,Number\(args\.x\)\|\|W\/2\)\)/);
  assert.match(editor, /Math\.max\(-PASTEBOARD_MARGIN,Math\.min\(H\+PASTEBOARD_MARGIN,Number\(args\.y\)\|\|H\/2\)\)/);
  assert.match(editor, /\['x',-160,1440\],\['y',-160,880\],\['radius',12,220\]/);
  assert.match(editor, /case 'transformSelected':[\s\S]*?\['x',-160,1440\],\['y',-160,880\]/);
});


test('Face Rig MCP validation accepts the same bounded values as the editor bridge', () => {
  const start = editor.indexOf("case 'controlFaceRig':{");
  const end = editor.indexOf("case 'imageEditorAction':", start);
  assert.ok(start >= 0 && end > start, 'Face Rig action validator should exist');
  const validator = editor.slice(start, end);
  assert.match(validator, /eyeScale:\[\.45,1\.7\]/);
  assert.match(validator, /faceEyeY:\[-\.42,\.12\]/);
  assert.match(validator, /x:\[-160,1440\]/);
  assert.match(validator, /y:\[-160,880\]/);
  assert.match(validator, /const value=number\(key,min,max\)/);
});


test('stage viewport zoom is independent from camera and export dimensions', () => {
  assert.match(editor, /let W=1280,H=720;let FPS=24,DURATION=5,MAX=FPS\*DURATION,timelineZoom=1\.5,stageViewZoom=1/);
  assert.match(editor, /function setStageViewZoom\(value\)[\s\S]*zoom<\.5\|\|zoom>3/);
  assert.match(editor, /function updateStageViewport\(\)[\s\S]*fitWidth\*stageViewZoom/);
  assert.match(editor, /id="stageZoomOut"[\s\S]*id="stageZoomIn"[\s\S]*id="fitStage"/);
  assert.match(editor, /case 'setViewportZoom':[\s\S]*number\('zoom',\.5,3,true\)/);
  assert.match(editor, /setViewportZoom:bridgeSetViewportZoom/);
  assert.match(editor, /target\.width=Math\.round\(W\*scale\)/);
});


test('MCP can create an editable text layer with bounded position and typography', () => {
  assert.match(editor, /function bridgeCreateText\(args=\{\}\)/);
  assert.match(editor, /case 'createText':\{[\s\S]*?text\('text',500,true\)/);
  assert.match(editor, /case 'createText':result=window\.GeedHardwinBridge\.createText\(action\.args\)/);
  assert.match(editor, /createText:bridgeCreateText/);
  assert.match(editor, /fontSize<8\|\|fontSize>200/);
  assert.match(editor, /content\.length>500/);
});

test('MCP exposes safe layer parenting, pivot editing, bone reconnection and image merge', () => {
  assert.match(editor, /function bridgeSetObjectParent\(args=\{\}\)/);
  assert.match(editor, /function bridgeSetObjectPivot\(args=\{\}\)/);
  assert.match(editor, /function bridgeReconnectBone\(args=\{\}\)/);
  assert.match(editor, /async function bridgeMergeSelectedImages\(\)/);
  for (const action of ['setObjectParent','setObjectPivot','reconnectBone','mergeSelectedImages']) {
    assert.match(editor, new RegExp("case '" + action + "':"));
    assert.match(editor, new RegExp(action + ":bridge"));
  }
  assert.match(editor, /originalLayers:selectedBefore/);
});

test('MCP can insert, update and delete bounded Bézier vector path anchors', () => {
  assert.match(editor, /function bridgeEditVectorPoints\(args=\{\}\)/);
  assert.match(editor, /insertPathAnchor\(points,segmentIndex,t,closed\)/);
  assert.match(editor, /points\.splice\(pointIndex,1\)/);
  assert.match(editor, /case 'editVectorPoints':\{/);
  assert.match(editor, /case 'editVectorPoints':result=window\.GeedHardwinBridge\.editVectorPoints\(action\.args\)/);
  assert.match(editor, /editVectorPoints:bridgeEditVectorPoints/);
  assert.match(editor, /Thao tác điểm vector phải là insert, update hoặc delete/);
  assert.match(editor, /Tay nắm Bézier phải nằm trong khoảng -600 đến 600/);
});

test('MCP can create image motion and configure or disable sprite-sheet animation', () => {
  assert.match(editor, /function bridgeApplyImageMotion\(args=\{\}\)/);
  assert.match(editor, /function bridgeConfigureSpriteSheet\(args=\{\}\)/);
  assert.match(editor, /function bridgeDisableSpriteSheetAnimation\(\)/);
  assert.match(editor, /case 'applyImageMotion':\{/);
  assert.match(editor, /case 'configureSpriteSheet':\{/);
  assert.match(editor, /case 'disableSpriteSheetAnimation':/);
  assert.match(editor, /applyImageMotion:bridgeApplyImageMotion/);
  assert.match(editor, /configureSpriteSheet:bridgeConfigureSpriteSheet/);
  assert.match(editor, /disableSpriteSheetAnimation:bridgeDisableSpriteSheetAnimation/);
  assert.match(editor, /durationSeconds<\.1\|\|durationSeconds>10/);
  assert.match(editor, /columns\*rows<2/);
  assert.match(editor, /\['loop','pingpong','once'\]/);
});
