'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const pages={
  materials:fs.readFileSync(path.join(__dirname,'..','materials.html'),'utf8'),
  library:fs.readFileSync(path.join(__dirname,'..','library.html'),'utf8'),
  audio:fs.readFileSync(path.join(__dirname,'..','audio.html'),'utf8')
};

test('secondary workspaces provide consistent navigation between editor, personal assets, community assets and audio',()=>{
  assert.match(pages.materials, /href="\/library\.html"/);
  assert.match(pages.materials, /href="\/audio\.html"/);
  assert.match(pages.library, /href="\/materials\.html"/);
  assert.match(pages.library, /href="\/audio\.html"/);
  assert.match(pages.audio, /href="\/materials\.html"/);
  assert.match(pages.audio, /href="\/library\.html"/);
  assert.match(pages.materials, /aria-label=/);
  assert.match(pages.library, /aria-label="Điều hướng khu vực"/);
  assert.match(pages.audio, /aria-label="Điều hướng khu vực"/);
});
