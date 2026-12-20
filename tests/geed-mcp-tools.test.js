'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'functions', 'geed-mcp', 'index.ts'), 'utf8');
const docs = fs.readFileSync(path.join(__dirname, '..', 'docs', 'GEED-MCP-CONNECTOR.md'), 'utf8');

test('GEED MCP exposes focused tools for each major Studio workflow', () => {
  for (const name of [
    'manage_stage_objects', 'manage_layers', 'manage_character_rig',
    'manage_animation_timeline', 'manage_audio_tracks', 'manage_scenes_camera',
    'insert_materials_into_studio', 'export_geed_media', 'run_editor_workflow'
  ]) assert.match(source, new RegExp('"' + name + '"'));
});

test('grouped tools dispatch only through the existing validated editor action queue', () => {
  assert.match(source, /function registerGroupedActionTool/);
  assert.match(source, /const action = \(tool: EditorAction, args: Record<string, unknown> = \{\}\) => runEditorCommand\(supabase, user\.id, tool, args\)/);
  assert.match(source, /queueWorkflowStep\(workflow: any\)/);
  assert.match(source, /workflow_id: workflow\.id/);
  assert.match(source, /const EDITOR_ACTIONS = \[/);
  assert.match(source, /current\.result\?\.verified === true/);
});

test('audio MCP exposes local TTS, waveform analysis and validated multitrack mixing', () => {
  assert.match(source, /generate_voice_track/);
  assert.match(source, /get_audio_waveform/);
  assert.match(source, /mix_tracks: a => action\("applyAudioMix", a\)/);
  assert.match(source, /waveform display and analysis/);
  assert.match(source, /local Phương Linh text-to-speech/);
  assert.match(docs, /generate_voice_track/);
  assert.match(docs, /get_audio_waveform/);
  assert.match(docs, /mix_tracks/);
  assert.match(docs, /not a full mastering suite/);
  const editor = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(editor, /function bridgeGenerateVoiceTrack/);
  assert.match(editor, /function bridgeAnalyzeAudioWaveform/);
  assert.match(editor, /function bridgeApplyAudioMix/);
  assert.match(editor, /className='audio-waveform'/);
  assert.match(editor, /action\.tool==='generateVoiceTrack'.*after\.audioTracks/);
  assert.match(editor, /action\.tool==='analyzeAudioWaveform'.*result\.samples/);
  assert.match(editor, /action\.tool==='applyAudioMix'.*updatedTracks/);
  assert.match(editor, /samples:result\.samples/);
  assert.match(editor, /updatedTracks:result\.updatedTracks/);
  assert.match(source, /optional master object with enabled, gain, thresholdDb, ratio, kneeDb, attackSeconds and releaseSeconds/);
  assert.match(editor, /audioExportMasterSettings/);
  assert.match(editor, /createDynamicsCompressor/);
  assert.match(editor, /masterSettings:result\.masterSettings/);
});

test('GEED MCP workflows are durable, resumable and not capped at six actions', () => {
  assert.match(source, /steps: z\.array\(workflowStepSchema\)\.min\(1\)\.max\(500\)/);
  assert.match(source, /server\.registerTool\("continue_editor_workflow"/);
  assert.match(source, /server\.registerTool\("get_editor_workflow"/);
  assert.match(source, /server\.registerTool\("cancel_editor_workflow"/);
  assert.match(source, /mcp_editor_workflows/);
  assert.match(source, /current_command_id/);
  assert.match(source, /expires_at: null/);
  assert.match(source, /status: "paused"/);
  assert.match(source, /current\.result\?\.verified === true/);
  assert.doesNotMatch(source, /\.min\(1\)\.max\(6\)/);
});

test('audio MCP can add a YouTube track and split a selected clip', () => {
  assert.match(source, /"addYouTubeAudioTrack", "addAudioUrlTrack", "splitAudioClip"/);
  assert.match(source, /add_youtube_track: a => action\("addYouTubeAudioTrack", \{ videoId:/);
  assert.match(source, /split_at_playhead: \(\) => action\("splitAudioClip"\)/);
  const editor = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(editor, /function bridgeAddYouTubeAudioTrack/);
  assert.match(editor, /function bridgeSplitAudioClip/);
  assert.match(editor, /case 'addYouTubeAudioTrack'/);
  assert.match(editor, /case 'splitAudioClip'/);
});

test('GEED MCP supports safe YouTube URL parsing and public HTTPS audio links', () => {
  assert.match(source, /function extractYouTubeVideoId/);
  assert.match(source, /youtube-nocookie\.com/);
  assert.match(source, /add_youtube_track: a => action\("addYouTubeAudioTrack"/);
  assert.match(source, /add_audio_url: a => action\("addAudioUrlTrack", a\)/);
  assert.match(source, /server\.registerTool\("search_my_materials"/);
  assert.match(source, /server\.registerTool\("get_editor_capabilities"/);
  const editor = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(editor, /function bridgeAddAudioUrlTrack/);
  assert.match(editor, /parsed\.protocol!=='https:'/);
  assert.match(editor, /case 'addAudioUrlTrack':result=/);
  assert.match(editor, /if\(action\.tool==='addAudioUrlTrack'\)verified=/);
});

test('MCP recognizes unlabeled private image URLs as insertable materials', () => {
  assert.ok(source.includes('function isImageMaterialUrl(value: unknown): boolean'));
  assert.ok(source.includes('isImageMaterialUrl(item.previewUrl)'));
  assert.ok(source.includes('isImageMaterialUrl(item.fileUrl)'));
  assert.ok(source.includes('canInsertIntoStudio: ('));
});
test('audio capability documentation distinguishes linked YouTube from downloaded audio', () => {
  assert.match(docs, /does not download or extract a standalone audio file/);
  assert.match(docs, /YouTube tracks do not expose local waveform samples/);
  assert.match(docs, /not a full mastering suite/);
  assert.match(docs, /generate_voice_track/);
});

test('live editor status exposes audio track source and timeline controls', () => {
  const editor = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(editor, /audioTracks:all\.filter\(o=>o\.type==='audio'\)/);
  assert.match(editor, /audioStartFrame:Number\(o\.audioStartFrame/);
  assert.match(editor, /sourceType:o\.youtubeVideoId\?'youtube'/);
  assert.match(editor, /audioTracks:\(Array\.isArray\(status\.audioTracks\)/);
});

test('MCP audio controls expose validated fade-in and fade-out in frames or seconds', () => {
  assert.match(source, /"fadeInFrames", "fadeOutFrames"/);
  assert.match(source, /fadeInSeconds/);
  assert.match(source, /fadeOutSeconds/);
  const editor = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(editor, /\['fadeInFrames',0,7199\]/);
  assert.match(editor, /\['fadeOutFrames',0,7199\]/);
  assert.match(editor, /o\[key\]=args\[key\]/);
});

test('MCP audio fade conversion reads FPS from the active editor session', () => {
  assert.match(source, /const session = await activeEditorSession\(supabase, user\.id\);[\s\S]*?const fps = Number\(session\.editor_state\?\.fps\) \|\| 60/);
  assert.doesNotMatch(source, /const fps = Number\(status\.editor_state\?\.fps\)/);
});

test('selected property editing safely initializes a base state when an audio layer has no current key state', () => {
  const editor = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(editor, /const state=currentState\(o\)\|\|baseState\(o\),stateKeys=/);
});

test('each durable workflow MCP tool is registered with its own name and callback', () => {
  assert.match(source, /server\.registerTool\("run_editor_workflow", \{/);
  assert.match(source, /server\.registerTool\("continue_editor_workflow", \{/);
  assert.match(source, /server\.registerTool\("get_editor_workflow", \{/);
  assert.match(source, /server\.registerTool\("cancel_editor_workflow", \{/);
  assert.doesNotMatch(source, /server\.registerTool\("run_editor_workflow",\s*"continue_editor_workflow"/);
});


test('all character motion presets and duration-aware speech are exposed through MCP', () => {
  const editor = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(editor, /'stand','walk','run','jump','wave','dance','crouch','breathe','nod','lookaround','speak'/);
  assert.match(editor, /Number\.isInteger\(durationFrames\).*agentSnapshot\(\)\.maxFrame/);
  assert.match(editor, /breathe:\{frames:\[0,8,16,24,32\]/);
  assert.match(editor, /lookAround:\{frames:\[0,8,16,24,32,40\]/);
  assert.match(editor, /speak:\{frames:\[0,6,12,18,24,30,36,42,48,54,60\]/);
  assert.match(editor, /const requestedDuration=Number\(options\.durationFrames\),schedule=Number\.isFinite\(requestedDuration\)&&requestedDuration>0\?buildMotionFrameSchedule\(spec\.frames,requestedDuration\)/);
  assert.match(editor, /const schedule=durationFrames\?buildMotionFrameSchedule\(offsets,durationFrames\)/);
  assert.match(editor, /applyCharacterMotionPreset\(preset,\{durationFrames\}\)/);
  assert.match(editor, /requestedPreset==='lookaround'\?'lookAround':requestedPreset/);
  assert.match(source, /motion_preset \(preset stand\/walk\/run\/jump\/wave\/dance\/crouch\/breathe\/nod\/lookAround\/speak, optional durationFrames\)/);
});

test('manual rig is available through the authenticated GEED MCP character tool', () => {
  assert.match(source, /"manualCharacterRig", "autoSkeleton"/);
  assert.match(source, /manual_rig: a => action\("manualCharacterRig", a\)/);
  const editor = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(editor, /function bridgeManualCharacterRig\(args=\{\}\)/);
  assert.match(editor, /case 'manualCharacterRig':result=window\.GeedHardwinBridge\.manualCharacterRig\(action\.args\)/);
});

test('Auto Skeleton accepts a short stylized neck without weakening other joint validation', () => {
  const editor = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(editor, /function characterCutoutCreateBone\(name,start,end,parent,characterId,rigId,minLength=8\)/);
  assert.match(editor, /characterCutoutCreateBone\('Neck',shoulder,headBase,bones\.spine,context\.characterId,rigId,2\)/);
  assert.match(editor, /characterCutoutCreateBone\('Left Upper Arm',points\[11\],points\[13\],bones\.spine,context\.characterId,rigId\)/);
});
