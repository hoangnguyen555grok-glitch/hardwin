'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');

test('Facial Rig exposes adjustable eye spacing and vertical anchors as keyframed properties',()=>{
 for(const property of ['faceEyeGap','faceEyeY','faceMouthY'])assert.ok(html.includes(property+':mix('+JSON.stringify(property)+')')||html.includes(property+':mix(\''+property+'\')'));
 for(const id of ['faceEyeGap','faceEyeY','faceMouthY'])assert.ok(html.includes("id='"+id+"'"));
 assert.ok(html.includes("setNumeric('faceEyeGap','faceEyeGap'"));
 assert.ok(html.includes("setNumeric('faceEyeY','faceEyeY'"));
 assert.ok(html.includes("setNumeric('faceMouthY','faceMouthY'"));
});

test('Facial renderer supports distinct A E I O U M F L mouth visemes',()=>{
 const start=html.indexOf('function drawFaceRig(o,s,w,h){');
 const end=html.indexOf('\nfunction ',start+10);
 const source=html.slice(start,end);
 assert.ok(source.includes("['A','E','I','O','U','M','F','L'].includes(shape)"));
 for(const shape of ['A','E','I','O','U','M','F','L'])assert.ok(source.includes(shape+':{width:'));
});

test('Vietnamese transcript maps vowels and consonants into mouth visemes',()=>{
 const start=html.indexOf('function mapVietnameseViseme(character){');
 const end=html.indexOf('\nfunction createTranscriptVisemeKeys',start);
 assert.ok(start>=0&&end>start);
 const source=html.slice(start,end);
 assert.ok(source.includes("normalize('NFD')"));
 assert.ok(source.includes("return 'A'"));
 assert.ok(source.includes("return 'E'"));
 assert.ok(source.includes("return 'I'"));
 assert.ok(source.includes("return 'O'"));
 assert.ok(source.includes("return 'U'"));
 assert.ok(source.includes("return 'M'"));
});

test('transcript viseme generator uses the selected audio clip duration and creates reversible timeline keys',()=>{
 const start=html.indexOf('function createTranscriptVisemeKeys(face,audioId,transcript){');
 const end=html.indexOf('\nfunction bindFaceRigInspector',start);
 assert.ok(start>=0&&end>start);
 const source=html.slice(start,end);
 assert.ok(source.includes('audio.audioStartFrame'));
 assert.ok(source.includes('audio.outFrame'));
 assert.ok(source.includes('writeFaceKey(face,at,{mouthShape:shape,mouthOpen:open,mouthSmile:0})'));
 assert.ok(source.includes('recordHistory()'));
 assert.ok(source.includes("method:'transcript-timed-visemes'"));
});

test('transcript lip-sync controls are wired to the selected audio track and transcript field',()=>{
 assert.ok(html.includes("id='faceTranscript'"));
 assert.ok(html.includes("id='faceGenerateVisemes'"));
 assert.ok(html.includes("createTranscriptVisemeKeys(face,$('faceAudioSource')?.value||'',$('faceTranscript')?.value||'')"));
});

test('inline editor JavaScript parses after viseme and calibration changes',()=>{
 const start=html.indexOf('<script>');
 const end=html.indexOf('</script>',start);
 assert.ok(start>=0&&end>start);
 assert.doesNotThrow(()=>new vm.Script(html.slice(start+8,end)));
});
