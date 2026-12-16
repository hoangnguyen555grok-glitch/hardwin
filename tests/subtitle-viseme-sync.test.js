'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');

function loadSubtitleHelpers(audio={id:'voice',type:'audio',audioStartFrame:120,outFrame:900,audioOffsetFrame:0}){
 const start=html.indexOf('function parseSubtitleTimestamp(value){');
 const end=html.indexOf('\nfunction bindFaceRigInspector(face){',start);
 assert.ok(start>=0&&end>start,'subtitle helper block exists');
 const written=[];
 const context={FPS:30,MAX:1800,objects:()=>[audio],writeFaceKey:(face,frame,state)=>written.push({frame,state}),renderAll:()=>{},recordHistory:()=>{},toast:()=>{},written};
 vm.createContext(context);
 vm.runInContext(html.slice(start,end)+'\nglobalThis.api={parseSubtitleTimestamp,parseSubtitleCues,vietnameseWordVisemes,createSubtitleVisemeKeys};',context);
 return {api:context.api,context,written};
}

test('SRT parser reads millisecond timestamps and sorts subtitle cues',()=>{
 const {api}=loadSubtitleHelpers();
 const cues=api.parseSubtitleCues('2\n00:00:03,500 --> 00:00:04,250\nTạm biệt!\n\n1\n00:00:00,000 --> 00:00:02,000\nXin chào các bạn!');
 assert.equal(cues.length,2);
 assert.equal(cues[0].start,0);
 assert.equal(cues[0].end,2);
 assert.equal(cues[1].start,3.5);
 assert.equal(cues[1].text,'Tạm biệt!');
});

test('WebVTT parser accepts cue settings, dot timestamps and strips markup',()=>{
 const {api}=loadSubtitleHelpers();
 const cues=api.parseSubtitleCues('WEBVTT\n\n00:00:01.200 --> 00:00:03.600 align:start\n<v Narrator>Xin chào <b>bạn</b>!</v>');
 assert.equal(cues.length,1);
 assert.equal(cues[0].start,1.2);
 assert.equal(cues[0].end,3.6);
 assert.equal(cues[0].text,'Xin chào bạn !');
});

test('subtitle parser ignores malformed and empty cues',()=>{
 const {api}=loadSubtitleHelpers();
 const cues=api.parseSubtitleCues('00:00:04,000 --> 00:00:02,000\nWrong order\n\n00:00:01,000 --> 00:00:02,000\n   ');
 assert.equal(cues.length,0);
});

test('Vietnamese word mapping produces mouth closure, consonant and vowel shapes',()=>{
 const {api}=loadSubtitleHelpers();
 const xin=Array.from(api.vietnameseWordVisemes('xin'));
 const ba=Array.from(api.vietnameseWordVisemes('bạn'));
 assert.ok(xin.includes('L'));
 assert.ok(xin.includes('I'));
 assert.ok(ba.includes('M'));
 assert.ok(ba.includes('A'));
});

test('SRT cues create timeline keys aligned to subtitle timestamps and clip offset',()=>{
 const audio={id:'voice',type:'audio',audioStartFrame:120,outFrame:900,audioOffsetFrame:30};
 const {api,written}=loadSubtitleHelpers(audio);
 const result=api.createSubtitleVisemeKeys({type:'face',keys:[]},'voice',
  '1\n00:00:01,000 --> 00:00:02,000\nXin chào!\n\n2\n00:00:03,000 --> 00:00:04,000\nTạm biệt!');
 assert.equal(result.method,'srt-vtt-timestamp-alignment');
 assert.equal(result.cues,2);
 assert.ok(written.some(key=>key.frame===120),'subtitle start before trimmed audio is clamped to clip start');
 assert.ok(written.some(key=>key.frame===180),'second cue starts at source second 3 less 1 second trim, plus timeline frame 120');
 assert.ok(written.every(key=>key.frame>=120&&key.frame<=900));
});

test('subtitle synchronization refuses a track with no overlapping timed captions',()=>{
 const {api}=loadSubtitleHelpers({id:'voice',type:'audio',audioStartFrame:120,outFrame:300,audioOffsetFrame:0});
 assert.throws(()=>api.createSubtitleVisemeKeys({type:'face',keys:[]},'voice','1\n00:00:20,000 --> 00:00:21,000\nHello'),/không trùng thời gian/);
});

test('Face Rig exposes SRT/VTT import and timestamp sync controls',()=>{
 assert.ok(html.includes("id='faceSubtitleText'"));
 assert.ok(html.includes("id='faceSubtitleFile'"));
 assert.ok(html.includes("id='faceLoadSubtitleFile'"));
 assert.ok(html.includes("id='faceGenerateSubtitles'"));
 assert.ok(html.includes("createSubtitleVisemeKeys(face,$('faceAudioSource')?.value||'',$('faceSubtitleText')?.value||'')"));
});

test('inline editor script parses after subtitle sync changes',()=>{
 const start=html.indexOf('<script>');
 const end=html.indexOf('</script>',start);
 assert.ok(start>=0&&end>start);
 assert.doesNotThrow(()=>new vm.Script(html.slice(start+8,end)));
});
