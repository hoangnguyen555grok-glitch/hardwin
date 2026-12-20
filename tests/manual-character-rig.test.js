'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function sourceFunction(name, nextName) {
  const start = html.indexOf('function ' + name + '(');
  const end = html.indexOf('\nfunction ' + nextName + '(', start);
  assert.ok(start >= 0 && end > start, name + ' source block exists');
  return html.slice(start, end);
}

test('project load repairs duplicate and missing layer IDs without deleting objects', () => {
  const source = sourceFunction('normalizeSceneObjectIds', 'applyProject');
  let next = 900;
  const context = { uid: () => 'obj-' + next++ };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.normalize = normalizeSceneObjectIds;', context);

  const hiddenBackup = { id: 'obj-177', name: 'source backup', visible: false };
  const visibleTorso = { id: 'obj-177', name: 'torso', visible: true };
  const missingId = { name: 'unnamed image', visible: true };
  const secondSceneDuplicate = { id: 'obj-177', name: 'another scene object', visible: true };
  const scenes = [{ objects: [hiddenBackup, visibleTorso, missingId] }, { objects: [secondSceneDuplicate] }];
  const selected = context.normalize(scenes);

  assert.equal(scenes[0].objects.length, 3, 'all original layers remain');
  assert.equal(hiddenBackup.id, 'obj-177', 'first ID keeps legacy reference behavior');
  assert.notEqual(visibleTorso.id, hiddenBackup.id, 'duplicate receives a unique ID');
  assert.equal(missingId.id, 'obj-901', 'missing ID is generated after duplicate repair');
  assert.equal(secondSceneDuplicate.id, 'obj-177', 'ID scope is per scene');
  assert.equal(selected.get('obj-177'), visibleTorso.id, 'ambiguous selection prefers visible duplicate');
  assert.equal(new Set(scenes[0].objects.map(item => item.id)).size, 3);
});

test('project restore applies repaired selection IDs to the active scene', () => {
  const source = sourceFunction('applyProject', 'travelHistory');
  assert.match(source, /const repairedSelectionIds=normalizeSceneObjectIds\(scenes\)/);
  assert.match(source, /repairedSelectionIds\.get\(data\.selectedId\)\|\|data\.selectedId/);
  assert.match(source, /repairedSelectionIds\.get\(id\)\|\|id/);
});

test('manual rig picker excludes hidden, mask and source-backup images and prefers semantic part metadata', () => {
  const source = sourceFunction('openManualCharacterRig', 'createManualCharacterRig');
  assert.match(source, /item\.type==='image'&&item\.visible!==false&&!item\.isMask&&!item\.cutoutSourceBackup/);
  assert.match(source, /images\.find\(item=>item\.characterPart===partKey\)\|\|images\.find\(item=>pattern\.test/);
});

test('manual rig picker filters hidden backups and masks, then prefers semantic part metadata', () => {
  const source = sourceFunction('openManualCharacterRig', 'createManualCharacterRig');
  const elements = Object.fromEntries([
    'manualRigHead', 'manualRigTorso', 'manualRigLeftArm',
    'manualRigRightArm', 'manualRigLeftLeg', 'manualRigRightLeg'
  ].map(id => [id, { value: '', innerHTML: '' }]));
  const dialog = { opened: false, showModal() { this.opened = true; } };
  const context = {
    objects: () => [
      { id: 'hidden-head', name: 'Head', type: 'image', visible: false },
      { id: 'backup-torso', name: 'Torso', type: 'image', visible: true, cutoutSourceBackup: true },
      { id: 'mask-arm', name: 'Left arm', type: 'image', visible: true, isMask: true },
      { id: 'semantic-head', name: 'Image 01', type: 'image', visible: true, characterPart: 'head' },
      { id: 'semantic-torso', name: 'Image 02', type: 'image', visible: true, characterPart: 'torso' },
      { id: 'semantic-left-arm', name: 'Image 03', type: 'image', visible: true, characterPart: 'leftArm' },
      { id: 'semantic-right-arm', name: 'Image 04', type: 'image', visible: true, characterPart: 'rightArm' },
      { id: 'semantic-left-leg', name: 'Image 05', type: 'image', visible: true, characterPart: 'leftLeg' },
      { id: 'semantic-right-leg', name: 'Image 06', type: 'image', visible: true, characterPart: 'rightLeg' },
      { id: 'named-head', name: 'Head legacy', type: 'image', visible: true }
    ],
    $: id => id === 'manualRigDialog' ? dialog : elements[id],
    toast(message) { throw new Error(message); }
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.openPicker = openManualCharacterRig;', context);

  assert.equal(context.openPicker(), true);
  assert.equal(dialog.opened, true);
  assert.equal(elements.manualRigHead.value, 'semantic-head', 'semantic metadata wins over a name-based guess');
  assert.equal(elements.manualRigTorso.value, 'semantic-torso');
  assert.equal(elements.manualRigLeftArm.value, 'semantic-left-arm');
  assert.equal(elements.manualRigRightArm.value, 'semantic-right-arm');
  assert.equal(elements.manualRigLeftLeg.value, 'semantic-left-leg');
  assert.equal(elements.manualRigRightLeg.value, 'semantic-right-leg');
  for (const id of Object.keys(elements)) {
    assert.doesNotMatch(elements[id].innerHTML, /hidden-head|backup-torso|mask-arm/, 'unsafe layer is absent from the picker');
  }
});

test('manual rig picker reports insufficient parts without opening its dialog', () => {
  const source = sourceFunction('openManualCharacterRig', 'createManualCharacterRig');
  let message = '';
  const dialog = { opened: false, showModal() { this.opened = true; } };
  const context = {
    objects: () => Array.from({ length: 5 }, (_, index) => ({
      id: 'part-' + index, name: 'Image ' + index, type: 'image', visible: true
    })),
    $: id => id === 'manualRigDialog' ? dialog : { value: '', innerHTML: '' },
    toast(value) { message = value; }
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.openPicker = openManualCharacterRig;', context);
  assert.equal(context.openPicker(), false);
  assert.equal(dialog.opened, false);
  assert.match(message, /ít nhất 6 layer ảnh/);
});

test('manual rig validates six distinct visible unlocked image parts and builds an 11-bone hierarchy', () => {
  const source = sourceFunction('createManualCharacterRig', 'createCharacterAutoSkeleton');
  assert.match(source, /new Set\(ids\)\.size!==6/);
  assert.match(source, /images\.find\(item=>item\.id===id\)/);
  assert.match(source, /item\.locked\|\|item\.isMask\|\|item\.cutoutSourceBackup/);
  assert.equal([...source.matchAll(/\bmake\('/g)].length, 3, 'spine, neck and head are created directly');
  for (const chain of ["make(side+'UpperArm'", "make(side+'Forearm'", "make(side+'Thigh'", "make(side+'Shin'"]) assert.ok(source.includes(chain));
  for (const call of ["arm('left'", "arm('right'", "leg('left'", "leg('right'"]) assert.ok(source.includes(call));
  for (const part of ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg']) {
    assert.ok(source.includes(part + ':['), 'rig binds ' + part);
  }
  assert.match(source, /part\.characterRig=rig;part\.characterRigId=rigId/);
  assert.match(source, /Manual Cartoon Rig hoàn tất · 11 xương · 6 layer đã gắn/);
  assert.match(source, /if\(length<8\.5\)[\s\S]*end=\{x:start\.x\+dx\*scale,y:start\.y\+dy\*scale\}/, 'short cropped joints receive a finite minimum-length endpoint');
});

test('Mesh & Skinning commits all six validated meshes with normalized bounded weights', () => {
  const source = sourceFunction('createCharacterMeshSkinning', 'drawImageMeshTriangle');
  const parts = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'].map((characterPart, index) => ({
    id: 'part-' + characterPart, name: characterPart, type: 'image', characterPart,
    width: 80 + index * 20, height: 100 + index * 10
  }));
  const bones = [];
  const bindings = {};
  for (const part of parts) {
    const names = [part.characterPart + '-bone'];
    const bone = { id: 'bone-' + part.characterPart, type: 'bone', x: 0, y: 0, width: 20, rotation: 0 };
    bones.push(bone);
    bindings[part.characterPart] = names;
  }
  const rig = { bones: Object.fromEntries(parts.map((part, index) => [bindings[part.characterPart][0], bones[index].id])), partBindings: bindings };
  const all = [...parts, ...bones];
  const context = {
    frame: 0, selectedIds: [], selectedId: null, renderCount: 0, historyCount: 0,
    characterCutoutFindContext: () => ({ all, parts, rig }),
    characterCutoutMatrixPlain: matrix => ({ ...matrix }),
    objectWorldMatrix: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    invertMatrix: matrix => matrix,
    matrixPoint: (matrix, x, y) => ({ x: x + matrix.e, y: y + matrix.f }),
    stateAt: part => ({ width: part.width, height: part.height }),
    characterCutoutDistanceToSegment: (point, start, end) => Math.hypot(point.x - start.x, point.y - start.y),
    boneTipWorld: bone => ({ x: bone.x + bone.width, y: bone.y }),
    renderAll() { context.renderCount++; },
    recordHistory() { context.historyCount++; },
    toast(message) { context.lastToast = message; }
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.runMesh = createCharacterMeshSkinning;', context);

  assert.equal(context.runMesh(), true);
  assert.equal(parts.length, 6);
  for (const part of parts) {
    const mesh = part.meshSkinning;
    assert.equal(mesh.enabled, true);
    assert.ok(mesh.columns >= 5 && mesh.columns <= 9);
    assert.ok(mesh.rows >= 6 && mesh.rows <= 11);
    assert.equal(mesh.vertices.length, mesh.columns * mesh.rows);
    assert.ok(mesh.vertices.every(vertex => vertex.weights.length >= 1 && vertex.weights.length <= 3));
    assert.ok(mesh.vertices.every(vertex => Math.abs(vertex.weights.reduce((sum, weight) => sum + weight.weight, 0) - 1) < 1e-8));
  }
  assert.equal(context.renderCount, 1);
  assert.equal(context.historyCount, 1);
  assert.match(context.lastToast, /Mesh & Skinning hoàn tất/);
});

test('Mesh & Skinning rolls back by committing nothing when a later part has a missing bone', () => {
  const source = sourceFunction('createCharacterMeshSkinning', 'drawImageMeshTriangle');
  const parts = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'].map(characterPart => ({
    id: 'part-' + characterPart, name: characterPart, type: 'image', characterPart,
    width: 80, height: 100, meshSkinning: null
  }));
  const bones = parts.slice(0, 5).map(part => ({ id: 'bone-' + part.characterPart, type: 'bone', x: 0, y: 0, width: 20, rotation: 0 }));
  const all = [...parts, ...bones];
  const partBindings = Object.fromEntries(parts.map(part => [part.characterPart, [part.characterPart + '-bone']]));
  const rigBones = Object.fromEntries(parts.slice(0, 5).map(part => [part.characterPart + '-bone', 'bone-' + part.characterPart]));
  const context = {
    frame: 0, renderCount: 0, historyCount: 0,
    characterCutoutFindContext: () => ({ all, parts, rig: { bones: rigBones, partBindings } }),
    characterCutoutMatrixPlain: matrix => ({ ...matrix }),
    objectWorldMatrix: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    invertMatrix: matrix => matrix,
    matrixPoint: (matrix, x, y) => ({ x, y }),
    stateAt: part => ({ width: part.width, height: part.height }),
    characterCutoutDistanceToSegment: () => 5,
    boneTipWorld: bone => ({ x: bone.x + bone.width, y: bone.y }),
    renderAll() { context.renderCount++; },
    recordHistory() { context.historyCount++; },
    toast(message) { context.lastToast = message; }
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.runMesh = createCharacterMeshSkinning;', context);

  assert.equal(context.runMesh(), false);
  assert.ok(parts.every(part => part.meshSkinning === null), 'no earlier part is left partially skinned');
  assert.equal(context.renderCount, 0);
  assert.equal(context.historyCount, 0);
  assert.match(context.lastToast, /Mesh & Skinning chưa thay đổi/);
});

test('Mesh & Skinning rejects non-finite dimensions without changing any part', () => {
  const source = sourceFunction('createCharacterMeshSkinning', 'drawImageMeshTriangle');
  const parts = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'].map(characterPart => ({
    id: 'part-' + characterPart, name: characterPart, type: 'image', characterPart,
    width: 80, height: 100, meshSkinning: null
  }));
  const bones = parts.map(part => ({ id: 'bone-' + part.characterPart, type: 'bone', x: 0, y: 0, width: 20, rotation: 0 }));
  const partBindings = Object.fromEntries(parts.map(part => [part.characterPart, [part.characterPart + '-bone']]));
  const rigBones = Object.fromEntries(parts.map(part => [part.characterPart + '-bone', 'bone-' + part.characterPart]));
  const context = {
    frame: 0, renderCount: 0, historyCount: 0,
    characterCutoutFindContext: () => ({ all: [...parts, ...bones], parts, rig: { bones: rigBones, partBindings } }),
    characterCutoutMatrixPlain: matrix => ({ ...matrix }),
    objectWorldMatrix: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    invertMatrix: matrix => matrix,
    matrixPoint: (matrix, x, y) => ({ x, y }),
    stateAt: part => ({ width: part.characterPart === 'rightLeg' ? NaN : part.width, height: part.height }),
    characterCutoutDistanceToSegment: () => 5,
    boneTipWorld: bone => ({ x: bone.x + bone.width, y: bone.y }),
    renderAll() { context.renderCount++; },
    recordHistory() { context.historyCount++; },
    toast(message) { context.lastToast = message; }
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.runMesh = createCharacterMeshSkinning;', context);

  assert.equal(context.runMesh(), false);
  assert.ok(parts.every(part => part.meshSkinning === null));
  assert.equal(context.renderCount, 0);
  assert.equal(context.historyCount, 0);
  assert.match(context.lastToast, /Kích thước layer không hợp lệ/);
});

test('Mesh & Skinning rejects non-finite object transforms before committing', () => {
  const source = sourceFunction('createCharacterMeshSkinning', 'drawImageMeshTriangle');
  const parts = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'].map(characterPart => ({
    id: 'part-' + characterPart, name: characterPart, type: 'image', characterPart,
    width: 80, height: 100, meshSkinning: null
  }));
  const bones = parts.map(part => ({ id: 'bone-' + part.characterPart, type: 'bone', x: 0, y: 0, width: 20, rotation: 0 }));
  const partBindings = Object.fromEntries(parts.map(part => [part.characterPart, [part.characterPart + '-bone']]));
  const rigBones = Object.fromEntries(parts.map(part => [part.characterPart + '-bone', 'bone-' + part.characterPart]));
  const context = {
    frame: 0, renderCount: 0, historyCount: 0,
    characterCutoutFindContext: () => ({ all: [...parts, ...bones], parts, rig: { bones: rigBones, partBindings } }),
    characterCutoutMatrixPlain: matrix => ({ ...matrix }),
    objectWorldMatrix: object => object === parts[3]
      ? ({ a: 1, b: 0, c: 0, d: 1, e: NaN, f: 0 })
      : ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    invertMatrix: matrix => matrix,
    matrixPoint: (matrix, x, y) => ({ x, y }),
    stateAt: part => ({ width: part.width, height: part.height }),
    characterCutoutDistanceToSegment: () => 5,
    boneTipWorld: bone => ({ x: bone.x + bone.width, y: bone.y }),
    renderAll() { context.renderCount++; },
    recordHistory() { context.historyCount++; },
    toast(message) { context.lastToast = message; }
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.runMesh = createCharacterMeshSkinning;', context);

  assert.equal(context.runMesh(), false);
  assert.ok(parts.every(part => part.meshSkinning === null));
  assert.equal(context.renderCount, 0);
  assert.equal(context.historyCount, 0);
  assert.match(context.lastToast, /Ma trận layer không hợp lệ/);
});

test('manual rig creation executes and binds six parts to an 11-bone hierarchy', () => {
  const source = sourceFunction('createManualCharacterRig', 'createCharacterAutoSkeleton');
  const ids = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];
  const bounds = {
    head: { left: 40, top: 0, right: 60, bottom: 20 },
    torso: { left: 30, top: 20, right: 70, bottom: 70 },
    leftArm: { left: 5, top: 25, right: 30, bottom: 65 },
    rightArm: { left: 70, top: 25, right: 95, bottom: 65 },
    leftLeg: { left: 30, top: 70, right: 48, bottom: 110 },
    rightLeg: { left: 52, top: 70, right: 70, bottom: 110 }
  };
  const parts = ids.map((part, index) => ({
    id: 'part-' + part, name: part, type: 'image', visible: true, locked: false,
    box: bounds[part], characterPart: part, groupId: 'old-group', characterId: 'old-character'
  }));
  const sceneObjects = [...parts];
  const elements = Object.fromEntries([
    'manualRigHead', 'manualRigTorso', 'manualRigLeftArm',
    'manualRigRightArm', 'manualRigLeftLeg', 'manualRigRightLeg'
  ].map((id, index) => [id, { value: parts[index].id }]));
  const dialog = { closed: false, close() { this.closed = true; } };
  let uid = 0;
  const context = {
    objects: () => sceneObjects,
    $: id => id === 'manualRigDialog' ? dialog : elements[id],
    frame: 0,
    uid: () => String(++uid),
    bridgeObjectBounds: item => item.box,
    characterCutoutCreateBone(name, start, end, parent, characterId, rigId) {
      const bone = { id: 'bone-' + name, name, start: { ...start }, end: { ...end }, parent, characterId, rigId, type: 'bone', visible: true };
      sceneObjects.push(bone);
      return bone;
    },
    bridgeSortFilmObjects() {},
    renderAll() {},
    recordHistory() {},
    toast(message) { context.lastToast = message; }
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.createRig = createManualCharacterRig;', context);

  assert.equal(context.createRig(), true);
  const bones = sceneObjects.filter(item => item.type === 'bone');
  assert.equal(bones.length, 11);
  assert.equal(new Set(bones.map(item => item.id)).size, 11);
  assert.ok(bones.every(item => item.characterId && item.rigId));
  assert.ok(parts.every(item => item.characterRigId && item.characterRig && item.meshSkinning === null));
  assert.equal(new Set(parts.map(item => item.groupId)).size, 1, 'all six parts receive one shared character group');
  assert.equal(new Set(parts.map(item => item.characterId)).size, 1, 'all six parts receive one shared character ID');
  assert.equal(context.selectedId, parts[1].id, 'torso becomes the active selection');
  assert.equal(context.selectedIds.length, 6);
  assert.equal(dialog.closed, true);
  assert.match(context.lastToast, /11 xương · 6 layer đã gắn/);
});

test('manual rig creation rolls back all partial bones when an invalid joint is encountered', () => {
  const source = sourceFunction('createManualCharacterRig', 'createCharacterAutoSkeleton');
  const parts = [
    { id: 'head', type: 'image', visible: true, box: { left: 0, top: 0, right: 20, bottom: 20 } },
    { id: 'torso', type: 'image', visible: true, box: { left: 0, top: 20, right: 20, bottom: 70 } },
    { id: 'left-arm', type: 'image', visible: true, box: { left: -20, top: 25, right: 0, bottom: 65 } },
    { id: 'right-arm', type: 'image', visible: true, box: { left: 20, top: 25, right: 40, bottom: 65 } },
    { id: 'left-leg', type: 'image', visible: true, box: { left: 0, top: 70, right: 10, bottom: 110 } },
    { id: 'right-leg', type: 'image', visible: true, box: { left: 10, top: 70, right: 20, bottom: 110 } }
  ];
  const sceneObjects = [...parts];
  const elements = Object.fromEntries([
    'manualRigHead', 'manualRigTorso', 'manualRigLeftArm',
    'manualRigRightArm', 'manualRigLeftLeg', 'manualRigRightLeg'
  ].map((id, index) => [id, { value: parts[index].id }]));
  const context = {
    objects: () => sceneObjects,
    $: id => id === 'manualRigDialog' ? { close() {} } : elements[id],
    frame: 0, uid: (() => { let n = 0; return () => String(++n); })(),
    bridgeObjectBounds: item => item.id === 'head'
      ? { left: Number.NaN, top: 0, right: Number.NaN, bottom: 20 }
      : item.box,
    characterCutoutCreateBone(name, start, end) {
      const bone = { id: 'bone-' + name, name, start, end, type: 'bone' };
      sceneObjects.push(bone);
      return bone;
    },
    bridgeSortFilmObjects() {}, renderAll() {}, recordHistory() {},
    toast(message) { context.lastToast = message; }
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.createRig = createManualCharacterRig;', context);

  assert.equal(context.createRig(), false);
  assert.equal(sceneObjects.filter(item => item.type === 'bone').length, 0, 'partial rig bones are removed');
  assert.match(context.lastToast, /Không thể tạo bộ xương/);
  assert.ok(parts.every(item => !item.characterRigId), 'parts are not marked rigged after rollback');
});

test('manual rig edits preserve original source assets and retain undo history', () => {
  const source = sourceFunction('createManualCharacterRig', 'createCharacterAutoSkeleton');
  assert.match(source, /recordHistory\(\)/);
  assert.doesNotMatch(source, /removeObjectsByIds|\.filter\([^\n]*cutoutSourceBackup[^\n]*\)\.forEach/);
});

test('MediaPipe face detector uses the published BlazeFace short-range model asset', () => {
  assert.ok(html.includes('https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite'));
  assert.ok(!html.includes('https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/face_detector.tflite'));
});

test('resource library can preview and insert URL-only image links without embedding binary data', () => {
  const previewSource = html.slice(html.indexOf('function renderResourceLibrary()'), html.indexOf('function addImageResourceToStage('));
  const insertSource = sourceFunction('addImageResourceToStage', 'applyFontToSelectedText');
  assert.match(previewSource, /preview\.src=asset\.externalUrl\|\|asset\.dataUrl\|\|''/);
  assert.match(insertSource, /const resourceUrl=asset\.externalUrl\|\|asset\.dataUrl/);
  assert.match(insertSource, /if\(!resourceUrl\)/);
  assert.match(insertSource, /img\.src=resourceUrl/);
  assert.match(insertSource, /dataUrl:resourceUrl/);
  assert.match(insertSource, /externalUrl:asset\.externalUrl\|\|undefined/);
});

test('project snapshots store image bytes once in the resource library, not again in every layer/history snapshot', () => {
  const source = sourceFunction('snapshotProjectObject', 'hydrateProjectImageSources');
  const context = {};
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.snapshot = snapshotProjectObject;', context);
  const sharedData = 'data:image/png;base64,AAAB';
  const assetIndex = new Map([['img-1', { id: 'img-1', dataUrl: sharedData }]]);
  const layer = { id: 'obj-1', type: 'image', assetId: 'img-1', dataUrl: sharedData, name: 'Character head', img: { runtime: true } };
  const saved = context.snapshot(layer, assetIndex);
  assert.equal(Object.hasOwn(saved, 'dataUrl'), false, 'layer does not repeat the resource payload');
  assert.equal(Object.hasOwn(saved, 'img'), true);
  assert.equal(saved.img, undefined, 'runtime Image object is never serialized');
  assert.equal(layer.dataUrl, sharedData, 'live editor layer remains unchanged');
  const unrelated = context.snapshot({ ...layer, assetId: 'missing' }, assetIndex);
  assert.equal(unrelated.dataUrl, sharedData, 'unknown resource references retain their source for backward compatibility');
  const changed = context.snapshot({ ...layer, dataUrl: 'data:image/png;base64,DIFFERENT' }, assetIndex);
  assert.equal(changed.dataUrl, 'data:image/png;base64,DIFFERENT', 'edited image payloads are not replaced by stale library data');
});

test('project restore rehydrates image layer sources from their resource IDs', () => {
  const source = sourceFunction('hydrateProjectImageSources', 'normalizeSceneObjectIds');
  const context = {};
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.hydrate = hydrateProjectImageSources;', context);
  const linked = { id: 'obj-1', type: 'image', assetId: 'img-1' };
  const legacy = { id: 'obj-2', type: 'image', dataUrl: 'data:image/png;base64,OLD' };
  const assets = new Map([['img-1', { id: 'img-1', dataUrl: 'https://cdn.example.test/character.png' }]]);
  context.hydrate([linked, legacy], assets);
  assert.equal(linked.dataUrl, 'https://cdn.example.test/character.png');
  assert.equal(legacy.dataUrl, 'data:image/png;base64,OLD', 'legacy project layers remain readable');
});

test('undo snapshots share image payloads instead of copying them into every history entry', () => {
  const key = sourceFunction('historyAssetKey', 'compactHistorySnapshot');
  const compact = sourceFunction('compactHistorySnapshot', 'hydrateHistorySnapshot');
  const hydrate = sourceFunction('hydrateHistorySnapshot', 'pruneHistoryAssetStore');
  const context = {};
  vm.createContext(context);
  vm.runInContext('const historyAssetStore = new Map(), historyAssetFingerprints = new Map();\n' + key + '\n' + compact + '\n' + hydrate + '\nglobalThis.compact = compactHistorySnapshot; globalThis.hydrate = hydrateHistorySnapshot;', context);
  const payload = 'data:image/png;base64,VERY_LARGE_IMAGE_PAYLOAD';
  const project = { resourceLibrary: { images: [{ id: 'img-1', name: 'head', dataUrl: payload, width: 800, height: 800 }], fonts: [] }, scenes: [] };
  const first = context.compact(project);
  const second = context.compact(project);
  assert.equal(Object.hasOwn(first.resourceLibrary.images[0], 'dataUrl'), false, 'history metadata excludes binary image text');
  assert.equal(Object.hasOwn(second.resourceLibrary.images[0], 'dataUrl'), false, 'later history entries also exclude binary image text');
  assert.equal(context.hydrate(JSON.stringify(first)).resourceLibrary.images[0].dataUrl, payload, 'undo restores the shared image payload');
  assert.equal(project.resourceLibrary.images[0].dataUrl, payload, 'live project data is not mutated');
  const older = context.compact({ resourceLibrary: { images: [{ id: 'img-1', dataUrl: payload }] }, scenes: [] });
  const changedPayload = 'data:image/png;base64,NEW_EDITED_IMAGE';
  const newer = context.compact({ resourceLibrary: { images: [{ id: 'img-1', dataUrl: changedPayload }] }, scenes: [] });
  assert.equal(context.hydrate(JSON.stringify(older)).resourceLibrary.images[0].dataUrl, payload, 'older undo state keeps the original bytes after the same asset ID is edited');
  assert.equal(context.hydrate(JSON.stringify(newer)).resourceLibrary.images[0].dataUrl, changedPayload, 'newer undo state restores the edited bytes');
});

test('history snapshots preserve external URLs and current autosave keeps a full project snapshot', () => {
  const compact = sourceFunction('compactHistorySnapshot', 'hydrateHistorySnapshot');
  const record = sourceFunction('recordHistory', 'prunePrivateMaterialObjectUrls');
  assert.match(compact, /const copy=\{\.\.\.asset\}/);
  assert.match(compact, /delete copy\.dataUrl/);
  assert.match(record, /autosaveSnapshot=JSON\.stringify\(project\)/);
  assert.match(record, /scheduleAutosave\(autosaveSnapshot\)/);
});

test('resource library refuses to remove image assets still referenced by layers', () => {
  assert.match(html, /const used=\[\.\.\.scenes\.flatMap\(sc=>sc\.objects\|\|\[\]\),\.\.\.symbolLibrary\.flatMap\(def=>def\.objects\|\|\[\]\)\]\.some\(object=>object\.type==='image'&&String\(object\.assetId\|\|'\'\)===String\(asset\.id\)\)/);
  assert.match(html, /Không thể xóa tài nguyên đang được layer sử dụng/);
});

test('Auto Skeleton recovers collapsed forearm landmarks with hand points or a measured fallback', () => {
  const source = sourceFunction('characterCutoutResolveArmEndpoint', 'createCharacterAutoSkeleton');
  const context = {};
  vm.createContext(context);
  vm.runInContext('function characterCutoutDistance(a,b){return Math.hypot(a.x-b.x,a.y-b.y)}\n' + source + '\nglobalThis.resolve = characterCutoutResolveArmEndpoint;', context);
  const shoulder = { x: 0, y: 0 };
  const elbow = { x: 20, y: 0 };
  const validWrist = { x: 32, y: 0 };
  const regular = context.resolve(elbow, validWrist, shoulder, { x: 36, y: 0 }, 8, 'right');
  assert.deepEqual({ point: { ...regular.point }, estimated: regular.estimated }, { point: validWrist, estimated: false }, 'valid wrist remains unchanged');
  const collapsedWrist = { x: 22, y: 1 };
  const hand = { x: 35, y: 4 };
  const recovered = context.resolve(elbow, collapsedWrist, shoulder, hand, 8, 'right');
  assert.deepEqual({ point: { ...recovered.point }, estimated: recovered.estimated }, { point: hand, estimated: true }, 'hand landmarks recover an overlapping wrist');
  const inferred = context.resolve(elbow, collapsedWrist, shoulder, null, 8, 'right');
  assert.equal(Math.hypot(inferred.point.x - elbow.x, inferred.point.y - elbow.y), 8);
  assert.equal(inferred.estimated, true, 'fallback stays finite and preserves a usable forearm bone');
});
test('Auto Skeleton uses recovered forearm endpoints and reports when it estimates a collapsed joint', () => {
  const source = sourceFunction('createCharacterAutoSkeleton', 'characterCutoutDistanceToSegment');
  assert.match(source, /leftForearmEnd=characterCutoutResolveArmEndpoint/);
  assert.match(source, /rightForearmEnd=characterCutoutResolveArmEndpoint/);
  assert.match(source, /leftForearmEnd\.point/);
  assert.match(source, /rightForearmEnd\.point/);
  assert.match(source, /một cẳng tay được ước lượng vì khớp chồng lấn/);
});

test('splitting an image selection registers both generated parts as private resource assets', () => {
  const source = sourceFunction('imageEditorExtractSelection', 'imageEditorUpdateHistoryButtons');
  assert.match(source, /const makeLayer=\(name,key,dataUrl,image\)=>/);
  assert.match(source, /kind:'character-part',characterId,characterPart:key/);
  assert.match(source, /resourceLibrary\.images\.push\(asset\)/);
  assert.match(source, /dataUrl,assetId,width:state\.width,height:state\.height/);
  assert.match(source, /ảnh gốc được giữ ẩn để khôi phục/);
  assert.doesNotMatch(source, /communityAssetId|privateMaterialId/);
});


test('manual rig short-bone recovery executes with finite 8.5px endpoints', () => {
  const source = sourceFunction('createManualCharacterRig', 'createCharacterAutoSkeleton');
  const makeStart = source.indexOf('const make=');
  const makeEnd = source.indexOf(';\n try{', makeStart) + 1;
  assert.ok(makeStart >= 0 && makeEnd > makeStart, 'manual rig bone factory exists');
  const factory = source.slice(makeStart, makeEnd);
  const created = [];
  const context = {
    characterId: 'test-character',
    rigId: 'test-rig',
    rigBones: {},
    characterCutoutCreateBone(name, start, end, parent) {
      const bone = { name, start: { ...start }, end: { ...end }, parent };
      created.push(bone);
      return bone;
    }
  };
  vm.createContext(context);
  vm.runInContext(factory + '\nglobalThis.makeBone = make;', context);

  const short = context.makeBone('leftForearm', { x: 10, y: 20 }, { x: 11, y: 20 }, null);
  assert.ok(Math.abs(Math.hypot(short.end.x - short.start.x, short.end.y - short.start.y) - 8.5) < 1e-9);
  assert.ok(Number.isFinite(short.end.x) && Number.isFinite(short.end.y));
  assert.ok(short.end.x > short.start.x && short.end.y === short.start.y, 'short nonzero bones preserve their original direction');

  const normal = context.makeBone('spine', { x: 0, y: 0 }, { x: 0, y: 20 }, null);
  assert.deepEqual(normal.end, { x: 0, y: 20 }, 'bones already above the minimum retain their anatomical endpoint');
  assert.throws(() => context.makeBone('invalid', { x: 0, y: 0 }, { x: Number.NaN, y: 1 }, null), /Tọa độ khớp invalid không hợp lệ/);
  assert.throws(() => context.makeBone('invalid-start', { x: Number.POSITIVE_INFINITY, y: 0 }, { x: 10, y: 1 }, null), /Tọa độ khớp invalid-start không hợp lệ/);
  assert.throws(() => context.makeBone('invalid-end', { x: 0, y: 0 }, { x: Number.NEGATIVE_INFINITY, y: 1 }, null), /Tọa độ khớp invalid-end không hợp lệ/);

  const collapsedHead = context.makeBone('head', { x: 4, y: 9 }, { x: 4, y: 9 }, null);
  assert.ok(Math.abs(Math.hypot(collapsedHead.end.x - collapsedHead.start.x, collapsedHead.end.y - collapsedHead.start.y) - 8.5) < 1e-9);
  assert.ok(collapsedHead.end.y < collapsedHead.start.y, 'collapsed head joint extends upward');

  const collapsedArm = context.makeBone('rightUpperArm', { x: -3, y: 7 }, { x: -3, y: 7 }, null);
  assert.ok(Math.abs(Math.hypot(collapsedArm.end.x - collapsedArm.start.x, collapsedArm.end.y - collapsedArm.start.y) - 8.5) < 1e-9);
  assert.ok(collapsedArm.end.x > collapsedArm.start.x, 'collapsed right arm joint extends right');

  const collapsedLeftArm = context.makeBone('leftForearm', { x: 3, y: 7 }, { x: 3, y: 7 }, null);
  assert.ok(collapsedLeftArm.end.x < collapsedLeftArm.start.x, 'collapsed left arm joint extends left');

  const collapsedLeftLeg = context.makeBone('leftThigh', { x: 3, y: 7 }, { x: 3, y: 7 }, null);
  const collapsedRightLeg = context.makeBone('rightShin', { x: 3, y: 7 }, { x: 3, y: 7 }, null);
  assert.ok(collapsedLeftLeg.end.y > collapsedLeftLeg.start.y, 'collapsed left leg joint extends downward');
  assert.ok(collapsedRightLeg.end.y > collapsedRightLeg.start.y, 'collapsed right leg joint extends downward');

  const collapsedRightThigh = context.makeBone('rightThigh', { x: 3, y: 7 }, { x: 3, y: 7 }, null);
  const collapsedLeftShin = context.makeBone('leftShin', { x: 3, y: 7 }, { x: 3, y: 7 }, null);
  assert.ok(collapsedRightThigh.end.y > collapsedRightThigh.start.y, 'collapsed right thigh extends downward');
  assert.ok(collapsedLeftShin.end.y > collapsedLeftShin.start.y, 'collapsed left shin extends downward');

  const collapsedLeftUpperArm = context.makeBone('leftUpperArm', { x: 3, y: 7 }, { x: 3, y: 7 }, null);
  const collapsedRightForearm = context.makeBone('rightForearm', { x: 3, y: 7 }, { x: 3, y: 7 }, null);
  assert.ok(collapsedLeftUpperArm.end.x < collapsedLeftUpperArm.start.x, 'collapsed left upper arm extends left');
  assert.ok(collapsedRightForearm.end.x > collapsedRightForearm.start.x, 'collapsed right forearm extends right');

  const collapsedSpine = context.makeBone('spine', { x: 3, y: 7 }, { x: 3, y: 7 }, null);
  assert.ok(collapsedSpine.end.y < collapsedSpine.start.y, 'collapsed spine joint extends upward');

  const collapsedNeck = context.makeBone('neck', { x: 3, y: 7 }, { x: 3, y: 7 }, null);
  assert.ok(collapsedNeck.end.y < collapsedNeck.start.y, 'collapsed neck joint extends upward');

  assert.equal(created.length, 13, 'only valid bone inputs reach the bone creator');
});


test('IK drag commits one undoable history snapshot on pointerup and pointercancel', () => {
  const pointerUp = html.slice(html.indexOf("canvas.addEventListener('pointerup'"), html.indexOf("canvas.addEventListener('wheel'"));
  assert.match(pointerUp, /if\(ikDrag\)\{ikDrag=null;renderAll\(\);recordHistory\(\);return\}/,
    'a completed IK drag must be recorded so Undo and autosave can restore the previous pose');
  const pointerCancel = html.slice(html.indexOf("canvas.addEventListener('pointercancel'"), html.indexOf("canvas.addEventListener('wheel'"));
  assert.match(pointerCancel, /hadIKDrag=!!ikDrag/);
  assert.match(pointerCancel, /if\(hadCameraDrag\|\|hadIKDrag\)recordHistory\(\)/,
    'a cancelled IK gesture must still leave its final pose recoverable through history');
});


test('IK FABRIK solver preserves the root and every segment length for reachable targets', () => {
  const source = sourceFunction('solveFABRIKPoints', 'solveBoneChainIK');
  const context = {};
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.solve = solveFABRIKPoints;', context);
  const pose = [{ x: 10, y: 20 }, { x: 30, y: 20 }, { x: 45, y: 35 }];
  const lengths = [20, Math.hypot(15, 15)];
  const target = { x: 38, y: 52 };
  const points = context.solve(pose, lengths, target, 64);
  assert.deepEqual({ ...points[0] }, pose[0], 'root remains fixed');
  assert.equal(points.length, lengths.length + 1);
  points.slice(1).forEach((point, index) => {
    const measured = Math.hypot(point.x - points[index].x, point.y - points[index].y);
    assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
    assert.ok(Math.abs(measured - lengths[index]) < 1e-6, 'segment ' + index + ' retains its bind length');
  });
});

test('manual rig bridge populates the six selectors before assigning layer IDs', () => {
  const source = sourceFunction('bridgeManualCharacterRig', 'bridgeAutoSkeleton');
  const ids = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];
  const layers = ids.map((part, index) => ({
    id: 'part-' + index, name: part, type: 'image', visible: true, locked: false
  }));
  const selectors = Object.fromEntries(ids.map(part => [part, { value: '' }]));
  const dialog = { open: false };
  let opened = 0;
  const context = {
    objects: () => layers,
    $: id => id === 'manualRigDialog' ? dialog : selectors[id.replace('manualRig', '').replace(/^./, value => value.toLowerCase())],
    openManualCharacterRig() {
      opened++; dialog.open = true;
      Object.values(selectors).forEach(select => { select.value = 'populated-option'; });
      return true;
    },
    createManualCharacterRig() { dialog.open = false; return true; },
    bridgeCurrentCharacterRig: () => ({ id: 'rig-1', boneCount: 11, partCount: 6 }),
    bridgeStatus: () => ({ sceneCount: 1 })
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.runBridge = bridgeManualCharacterRig;', context);
  const args = Object.fromEntries(ids.map((part, index) => [part + 'Id', 'part-' + index]));
  const result = context.runBridge(args);
  assert.equal(result.ok, true);
  assert.equal(opened, 1, 'the bridge initializes the manual rig dialog when it is closed');
  assert.deepEqual(ids.map(part => selectors[part].value), ids.map((_, index) => 'part-' + index),
    'all six selector values are assigned after options exist');
  assert.equal(dialog.open, false, 'the rig creation flow closes the dialog after committing');
});

test('IK bone-chain solver applies FABRIK joint angles to the connected editor bones', () => {
  const start = html.indexOf('function solveFABRIKPoints(');
  const end = html.indexOf("\ncanvas.addEventListener('pointerdown'", start);
  assert.ok(start >= 0 && end > start, 'FABRIK and connected bone-chain solver source exists');
  const source = html.slice(start, end);
  const bones = [
    { id: 'root', type: 'bone', parentId: null, width: 40, state: { rotation: 0 } },
    { id: 'upper', type: 'bone', parentId: 'root', width: 30, state: { rotation: 0 } },
    { id: 'forearm', type: 'bone', parentId: 'upper', width: 20, state: { rotation: 0 } }
  ];
  const context = {
    frame: 0,
    objects: () => bones,
    stateAt: bone => ({ width: bone.width, ...(bone.state || {}) }),
    writeBoneState(bone, patch) { bone.state = { ...(bone.state || {}), ...patch }; },
    identityMatrix: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    objectWorldMatrix(bone) {
      let angle = 0, current = bone, guard = 0;
      while (current && guard++ < 8) {
        angle += Number(current.state?.rotation || 0) * Math.PI / 180;
        current = current.parentId ? bones.find(item => item.id === current.parentId) : null;
      }
      return { a: Math.cos(angle), b: Math.sin(angle), c: -Math.sin(angle), d: Math.cos(angle), e: 100, f: 100 };
    }
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.solveChain = solveBoneChainIK; globalThis.solve = solveFABRIKPoints;', context);
  const pose = [{ x: 100, y: 100 }, { x: 140, y: 100 }, { x: 170, y: 100 }, { x: 190, y: 100 }];
  const lengths = [40, 30, 20];
  const target = { x: 150, y: 145 };
  const solved = context.solve(pose, lengths, target, 40);
  assert.equal(context.solveChain({ boneIds: bones.map(bone => bone.id), pose, lengths }, target), true);
  assert.equal(bones.every(bone => Number.isFinite(bone.state.rotation)), true, 'every connected bone receives a finite IK rotation');
  bones.forEach((bone, index) => {
    const actual = Math.atan2(context.objectWorldMatrix(bone).b, context.objectWorldMatrix(bone).a);
    const expected = Math.atan2(solved[index + 1].y - solved[index].y, solved[index + 1].x - solved[index].x);
    assert.ok(Math.abs(Math.atan2(Math.sin(actual - expected), Math.cos(actual - expected))) < 1e-6,
      'each editor bone follows the corresponding FABRIK segment direction');
  });
});

test('Mesh Skinning converts posed bone world coordinates directly into layer-local draw coordinates', () => {
  const start = html.indexOf('function drawCharacterSkinnedMesh(');
  const end = html.indexOf('\nfunction activateCharacterIK(', start);
  assert.ok(start >= 0 && end > start, 'skinned mesh renderer exists');
  const source = html.slice(start, end);
  const identity = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  let layerMatrix = { a: 1, b: 0, c: 0, d: 1, e: 100, f: 40 };
  let boneMatrix = { a: 0, b: 1, c: -1, d: 0, e: 100, f: 40 };
  const layer = {
    id: 'torso', img: { naturalWidth: 100, naturalHeight: 100 },
    meshSkinning: {
      enabled: true, columns: 2, rows: 2, bindObjectMatrix: identity,
      boneBindings: [{ id: 'bone-1', inverseBindMatrix: identity }],
      vertices: [
        { u: 0, v: 0, bindWorld: { x: -10, y: -5 }, weights: [{ boneIndex: 0, weight: 1 }] },
        { u: 1, v: 0, bindWorld: { x: 10, y: -5 }, weights: [{ boneIndex: 0, weight: 1 }] },
        { u: 0, v: 1, bindWorld: { x: -10, y: 5 }, weights: [{ boneIndex: 0, weight: 1 }] },
        { u: 1, v: 1, bindWorld: { x: 10, y: 5 }, weights: [{ boneIndex: 0, weight: 1 }] }
      ]
    }
  };
  const bone = { id: 'bone-1', type: 'bone' };
  const triangles = [];
  const context = {
    ctx: {},
    selectedIds: [],
    matrixPoint(matrix, x, y) { return { x: matrix.a*x + matrix.c*y + matrix.e, y: matrix.b*x + matrix.d*y + matrix.f }; },
    invertMatrix(matrix) { return { a: 1, b: 0, c: 0, d: 1, e: -matrix.e, f: -matrix.f }; },
    multiplyMatrix(left, right) { return { a:left.a*right.a+left.c*right.b,b:left.b*right.a+left.d*right.b,c:left.a*right.c+left.c*right.d,d:left.b*right.c+left.d*right.d,e:left.a*right.e+left.c*right.f+left.e,f:left.b*right.e+left.d*right.f+left.f }; },
    objectWorldMatrix(item) { return item.id === 'torso' ? layerMatrix : boneMatrix; },
    drawImageMeshTriangle(_ctx, _image, _source, destination) { triangles.push(destination); }
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.drawMesh = drawCharacterSkinnedMesh;', context);
  assert.equal(context.drawMesh(layer, { width: 20, height: 20 }, 20, 20, 0, [layer, bone], false), true);
  assert.equal(triangles.length, 2, 'the quad is drawn as two textured triangles');
  const drawn = triangles.flat();
  assert.ok(drawn.every(point => Math.abs(point.x) <= 10.000001 && Math.abs(point.y) <= 10.000001),
    'a translated and rotated character mesh stays aligned in layer-local coordinates');
  boneMatrix = { ...layerMatrix };
  triangles.length = 0;
  assert.equal(context.drawMesh(layer, { width: 20, height: 20 }, 20, 20, 0, [layer, bone], false), false,
    'rigidly translated character parts bypass unnecessary mesh deformation');
  assert.equal(triangles.length, 0);
  layerMatrix = { ...identity };
  boneMatrix = { a: 0, b: 1, c: -1, d: 0, e: 0, f: 0 };
  triangles.length = 0;
  assert.equal(context.drawMesh(layer, { width: 20, height: 20 }, 20, 20, 0, [layer, bone], false), true);
  const rotated = triangles.flat();
  assert.ok(rotated.some(point => Math.abs(point.y - 10) < 1e-6 && Math.abs(point.x - 5) < 1e-6),
    'rotating a bound bone must rotate its mesh vertices in the layer-local canvas');
});

test('audio export mixes multiple voice and music players into one synchronized output track', async () => {
  const start = html.indexOf('async function createAudioExportMix(');
  const end = html.indexOf('\nfunction splitAudioClip(', start);
  assert.ok(start >= 0 && end > start, 'Web Audio export mixer exists');
  const source = html.slice(start, end);
  const context = {
    window: {},
    audioMixContext: null,
    audioMixSources: new WeakMap(),
    audioExportMasterSettings: { enabled: true, gain: 1.1, thresholdDb: -6, ratio: 3, kneeDb: 12, attackSeconds: .003, releaseSeconds: .25 },
    AudioContext: null,
    toast() {}
  };
  class FakeAudioContext {
    constructor() {
      this.state = 'suspended';
      this.currentTime = 1;
      this.destination = { kind: 'speakers' };
      this.gains = [];
      this.sources = [];
      this.outputTrack = { kind: 'audio', stopped: false, stop() { this.stopped = true; } };
    }
    createMediaStreamDestination() {
      const track = this.outputTrack;
      return {
        connections: 0,
        stream: {
          getAudioTracks: () => [track],
          getTracks: () => [track]
        }
      };
    }
    createMediaElementSource(player) {
      const node = { player, connected: [], connect(target) { this.connected.push(target); } };
      this.sources.push(node);
      return node;
    }
    createGain() {
      const node = {
        gain: { value: 1, setTargetAtTime(value) { this.value = value; } },
        connected: [],
        connect(target) { this.connected.push(target); },
        disconnect(target) { this.connected = target === undefined ? [] : this.connected.filter(item => item !== target); }
      };
      this.gains.push(node);
      return node;
    }
    createDynamicsCompressor() {
      const node = {
        threshold: { value: 0 }, ratio: { value: 1 }, knee: { value: 0 },
        attack: { value: 0 }, release: { value: 0 }, connected: [],
        connect(target) { this.connected.push(target); },
        disconnect() { this.connected = []; }
      };
      this.compressor = node;
      return node;
    }
    async resume() { this.state = 'running'; }
  }
  context.window.AudioContext = FakeAudioContext;
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.mix = createAudioExportMix; globalThis.setMixVolume = updateAudioExportMixVolume;', context);
  const voice = { volume: 0.7 };
  const music = { volume: 0.35 };
  const mix = await context.mix([voice, music, voice]);
  assert.equal(mix.sourceCount, 2, 'duplicate player references are included only once');
  assert.equal(mix.stream.getAudioTracks().length, 1, 'the recorder receives one mixed audio track');
  assert.equal(context.audioMixContext.sources.length, 2, 'voice and music both feed the mixer');
  assert.deepEqual(context.audioMixContext.gains.slice(1).map(node => node.gain.value), [0.7, 0.35]);
  assert.equal(context.audioMixContext.gains[0].gain.value, 1.1, 'master output gain is applied after per-track gains');
  assert.equal(context.audioMixContext.compressor.threshold.value, -6);
  assert.equal(context.audioMixContext.compressor.ratio.value, 3);
  assert.equal(mix.masterSettings.enabled, true);
  context.setMixVolume(voice, 0.2);
  assert.equal(context.audioMixContext.gains[1].gain.value, 0.2, 'timeline volume automation reaches the voice mixer gain');
  mix.disconnect();
  assert.equal(mix.stream.getAudioTracks()[0].stopped, true, 'the mixed stream is released after export');
  assert.equal(context.audioMixContext.gains.slice(1).every(node => node.connected.length === 1), true,
    'per-track gains remain connected to live speaker output after export cleanup');
  assert.equal(context.audioMixContext.gains[0].connected.length, 0, 'the temporary master bus is disconnected after export');
});

test('audio playback honors clip offsets, fades, and scene end boundaries', () => {
  const source = sourceFunction('syncAudioPlayback', 'tick');
  const audio = {
    id: 'voice', type: 'audio', audioStartFrame: 60, outFrame: 180,
    audioOffsetFrame: 30, fadeInFrames: 30, fadeOutFrames: 30, volume: 0.8
  };
  const player = {
    paused: true, ended: false, currentTime: 0, volume: 1, plays: 0, pauses: 0,
    play() { this.paused = false; this.plays++; return Promise.resolve(); },
    pause() { this.paused = true; this.pauses++; }
  };
  const mixVolumes = [];
  const context = {
    frame: 60, MAX: 600, FPS: 60,
    objects: () => [audio],
    createAudioPlayer: () => player,
    stateAt: (_item, _frame) => ({ volume: audio.volume }),
    updateAudioExportMixVolume: (_player, volume) => mixVolumes.push(volume),
    syncYouTubeAudioPlayback() {}
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.sync = syncAudioPlayback;', context);
  context.sync(true);
  assert.equal(player.currentTime, 0.5, 'clip starts at its source offset');
  assert.equal(player.plays, 1, 'audio starts when the timeline reaches its clip start');
  assert.equal(player.volume, 0, 'fade-in starts silent');
  context.frame = 75;
  context.sync();
  assert.equal(player.volume, 0.4, 'fade-in reaches half volume after half its duration');
  context.frame = 165;
  context.sync();
  assert.equal(player.volume, 0.4, 'fade-out begins at half volume near the clip end');
  context.frame = 180;
  context.sync();
  assert.equal(player.paused, true, 'audio pauses exactly at its out-frame');
  assert.ok(mixVolumes.includes(0.4), 'the Web Audio mixer receives timeline fade automation');
});

test('waveform lip sync preserves transcript viseme shapes on shared frames', () => {
  const source = sourceFunction('writeFaceKey', 'applyFaceExpression');
  const face = { keys: [
    { frame: 60, state: { mouthShape: 'A', mouthOpen: 0.88 }, easing: 'linear' },
    { frame: 120, state: { mouthShape: 'M', mouthOpen: 0 }, easing: 'linear' }
  ] };
  const context = {
    MAX: 600,
    stateAt: () => ({ mouthShape: 'auto', mouthOpen: 0 }),
    easingAt: () => 'easeInOut'
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.write = writeFaceKey;', context);
  context.write(face, 60, { mouthOpen: 0.42 });
  assert.equal(face.keys[0].state.mouthShape, 'A', 'audio amplitude updates must retain the transcript vowel viseme');
  assert.equal(face.keys[0].state.mouthOpen, 0.42, 'audio amplitude controls mouth opening');
  context.write(face, 90, { mouthOpen: 0.2 });
  assert.deepEqual(face.keys.map(key => key.frame), [60, 90, 120], 'combined lip-sync keyframes remain sorted');
});

test('Face Rig defaults to an audible voice track but preserves an explicit source choice', () => {
  const source = sourceFunction('chooseFaceAudioSource', 'bindFaceRigInspector');
  const context = {};
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.choose = chooseFaceAudioSource;', context);
  const muted = { id: 'old-muted-voice', type: 'audio', volume: 0 };
  const active = { id: 'hoai-my-voice', type: 'audio', volume: 0.8 };
  const music = { id: 'music', type: 'audio', volume: 0.35 };
  assert.equal(context.choose([muted, active, music], muted.id, null), active.id,
    'a muted default voice track must yield to the audible voice track');
  assert.equal(context.choose([muted, active, music], muted.id, active.id), active.id,
    'an explicitly saved voice track must remain selected');
  assert.equal(context.choose([muted, active, music], music.id, null), music.id,
    'an already audible manual selection must be preserved');
  assert.equal(context.choose([muted], muted.id, null), muted.id,
    'if no audible source exists, retain the current track for manual correction');
});

test('SRT and VTT cues generate Vietnamese visemes at the voice track timeline offset', () => {
  const start = html.indexOf('function parseSubtitleTimestamp(');
  const end = html.indexOf('\nfunction bindFaceRigInspector(', start);
  assert.ok(start >= 0 && end > start, 'subtitle timing and viseme helpers exist');
  const source = html.slice(start, end);
  const audio = { id: 'voice-track', type: 'audio', audioStartFrame: 30, audioOffsetFrame: 0, outFrame: 330 };
  const face = { type: 'face', keys: [] };
  const context = {
    FPS: 60,
    MAX: 600,
    objects: () => [audio],
    writeFaceKey(target, frame, state) {
      const existing = target.keys.find(key => key.frame === frame);
      if (existing) existing.state = { ...existing.state, ...state };
      else target.keys.push({ frame, state: { ...state } });
    },
    renderAll() {},
    recordHistory() {},
    toast() {}
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.create = createSubtitleVisemeKeys;', context);
  const subtitles = '1\n00:00:00,500 --> 00:00:01,500\nMình đang thử nghiệm.\n\nWEBVTT\n\n00:00:01.500 --> 00:00:02.000\nXin chào.';
  const result = context.create(face, audio.id, subtitles);
  assert.equal(result.cues, 2, 'both timestamped subtitle cues are used');
  assert.equal(result.startFrame, 60, 'subtitle timing begins at the voice track start plus cue offset');
  assert.equal(result.endFrame, 150, 'the final viseme ends at the second cue boundary');
  assert.ok(face.keys.some(key => key.frame === 60), 'the first viseme is placed on the timeline');
  assert.ok(face.keys.some(key => key.frame === 150), 'the final closed-mouth keyframe is placed on the timeline');
  assert.ok(face.keys.every(key => key.frame >= 60 && key.frame <= 150), 'no viseme is written outside the timed cues');
  assert.ok(face.keys.every((key, index, keys) => index === 0 || keys[index - 1].frame <= key.frame), 'viseme keyframes remain sorted');
});

test('YouTube audio timeline position applies source offset, fades, and exact clip bounds', () => {
  const start = html.indexOf('function youtubeAudioPlaybackPosition(');
  const end = html.indexOf('\nasync function captureYouTubeTabAudio(', start);
  assert.ok(start >= 0 && end > start, 'YouTube audio timeline helper exists');
  const source = html.slice(start, end);
  const track = {
    type: 'audio', youtubeVideoId: 'abcdefghijk', audioStartFrame: 120,
    outFrame: 300, audioOffsetFrame: 60, fadeInFrames: 30,
    fadeOutFrames: 60, volume: 0.8
  };
  const context = {
    FPS: 60, frame: 135, MAX: 600,
    stateAt: (_item, _frame) => ({ volume: track.volume })
  };
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.position = youtubeAudioPlaybackPosition;', context);
  const fadeIn = context.position(track, 135);
  assert.equal(fadeIn.active, true);
  assert.equal(fadeIn.sourceSeconds, 1.25, 'YouTube source playback includes its trim offset');
  assert.equal(fadeIn.volume, 0.4, 'YouTube fade-in follows the timeline frame');
  const fadeOut = context.position(track, 270);
  assert.equal(fadeOut.volume, 0.4, 'YouTube fade-out is applied before the out-frame');
  const ended = context.position(track, 300);
  assert.equal(ended.active, false, 'YouTube playback stops exactly at the clip out-frame');
  assert.equal(ended.volume, 0, 'the track is silent at its out-frame');
});

test('video export frame counts match each scene duration without an extra terminal frame', () => {
  const source = sourceFunction('exportSceneFrameCount', 'activateSceneTimeline');
  const context = {};
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.count = exportSceneFrameCount;', context);
  assert.equal(context.count(2, 30), 60, 'two seconds at 30 FPS must render exactly 60 frames');
  assert.equal(context.count(5, 60), 300, 'five seconds at 60 FPS must render exactly 300 frames');
  assert.equal(context.count(2.5, 24), 60, 'fractional durations must use the requested output FPS');
  assert.equal(context.count(10, 24), 240, 'the actual 10-second intro scene renders exactly 240 frames at 24 FPS');
  assert.equal(context.count(59, 24), 1416, 'the actual 59-second main scene renders exactly 1416 frames at 24 FPS');
  assert.equal(context.count(10, 60), 600, 'the 10-second scene retains 600 frames at 60 FPS');
  assert.equal(context.count(59, 60), 3540, 'the 59-second scene retains 3540 frames at 60 FPS');
  assert.equal(context.count(1, 1), 1, 'the minimum supported frame rate still renders one frame');
  assert.equal(context.count(0, 30), 0, 'invalid zero-duration scenes are rejected');
});

test('video export adapts frame rate to measured rendering performance without exceeding the requested rate', () => {
  const source = sourceFunction('chooseExportFrameRate', 'advanceExportSceneCursor');
  const context = {};
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.choose = chooseExportFrameRate;', context);
  assert.equal(context.choose(24, 10), 24, 'fast rendering keeps the requested frame rate');
  assert.equal(context.choose(24, 50), 10, 'slower rendering selects a sustainable cadence');
  assert.equal(context.choose(24, 100), 5, 'heavy scenes reduce cadence to protect total film duration');
  assert.equal(context.choose(12, 10), 12, 'adaptive cadence never increases the requested rate');
  assert.equal(context.choose(24, 0), 24, 'missing benchmark data preserves the requested rate');
});

test('multi-scene export advances every frame in scene order with no gaps or extra frames', () => {
  const source = sourceFunction('exportSceneFrameCount', 'advanceExportSceneCursor') + '\n' + sourceFunction('advanceExportSceneCursor', 'activateSceneTimeline');
  const context = {};
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.advance = advanceExportSceneCursor; globalThis.count = exportSceneFrameCount;', context);
  const frameCounts = [context.count(2, 30), context.count(3, 30)];
  assert.deepEqual(frameCounts, [60, 90]);
  const productionSceneFrameCounts = [context.count(59, 24), context.count(10, 24)];
  assert.deepEqual(productionSceneFrameCounts, [1416, 240],
    'the actual 59-second and 10-second scenes retain their exact durations and order');
  const production60FpsFrameCounts = [context.count(59, 60), context.count(10, 60)];
  assert.deepEqual(production60FpsFrameCounts, [3540, 600],
    'the same production scene order remains exact at 60 FPS');
  const sequence = [];
  let sceneCursor = 0, frameCursor = 0, done = false;
  while (!done) {
    sequence.push({ scene: sceneCursor, frame: frameCursor });
    const next = context.advance(sceneCursor, frameCursor, frameCounts[sceneCursor], frameCounts.length);
    sceneCursor = next.sceneCursor;
    frameCursor = next.frameCursor;
    done = next.done;
  }
  assert.equal(sequence.length, 150, 'two scenes render exactly 150 output frames');
  assert.equal(productionSceneFrameCounts.reduce((sum, count) => sum + count, 0), 1656,
    'the real 69-second project timeline has no dropped or extra scene frames');
  assert.equal(production60FpsFrameCounts.reduce((sum, count) => sum + count, 0), 4140,
    'the 69-second timeline also remains exact at 60 FPS');
  assert.ok(sequence.slice(0, 60).every((item, index) => item.scene === 0 && item.frame === index),
    'all first-scene frames render in order before the next scene');
  assert.ok(sequence.slice(60).every((item, index) => item.scene === 1 && item.frame === index),
    'all second-scene frames render in order after the first scene');
  assert.equal(sequence.at(-1).frame, 89, 'the final scene ends on its exact last frame');
});

test('IK FABRIK solver safely extends toward unreachable targets and handles a target at the root', () => {
  const source = sourceFunction('solveFABRIKPoints', 'solveBoneChainIK');
  const context = {};
  vm.createContext(context);
  vm.runInContext(source + '\nglobalThis.solve = solveFABRIKPoints;', context);
  const pose = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }];
  const lengths = [10, 10];
  const far = context.solve(pose, lengths, { x: 100, y: 0 });
  assert.deepEqual(far.map(point => Math.round(point.x * 1e6) / 1e6), [0, 10, 20]);
  assert.ok(far.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)));
  const rootTarget = context.solve(pose, lengths, { x: 0, y: 0 });
  assert.deepEqual({ ...rootTarget[0] }, { x: 0, y: 0 });
  rootTarget.slice(1).forEach((point, index) => {
    const measured = Math.hypot(point.x - rootTarget[index].x, point.y - rootTarget[index].y);
    assert.ok(Math.abs(measured - lengths[index]) < 1e-6);
  });
});
