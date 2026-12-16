'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('character skinning adapts grid density to the dimensions of each body part', () => {
  const start = html.indexOf('function createCharacterMeshSkinning(){');
  const end = html.indexOf('\nfunction drawImageMeshTriangle', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);

  assert.match(source, /Math\.max\(9,Math\.min\(15,Math\.ceil\(width\/56\)\+1\)\)/);
  assert.match(source, /Math\.max\(11,Math\.min\(17,Math\.ceil\(height\/48\)\+1\)\)/);
  assert.match(source, /columns,rows,createdAt/);
  assert.doesNotMatch(source, /columns=7,rows=9/);
});

test('each mesh vertex blends up to three nearest bones and normalizes its weights', () => {
  const start = html.indexOf('function createCharacterMeshSkinning(){');
  const end = html.indexOf('\nfunction drawImageMeshTriangle', start);
  const source = html.slice(start, end);
  assert.match(source, /\.slice\(0,Math\.min\(3,segments\.length\)\)/);
  assert.match(source, /weight:raw\[index\]\/total/);
});

test('skinned mesh renderer consumes the stored adaptive grid and all vertex weights', () => {
  const start = html.indexOf('function drawCharacterSkinnedMesh(');
  const end = html.indexOf('\nfunction activateCharacterIK', start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  assert.match(source, /const cols=mesh\.columns\|0,rows=mesh\.rows\|0/);
  assert.match(source, /for\(const weight of vertex\.weights\|\|\[\]\)/);
  assert.match(source, /for\(let row=0;row<rows-1;row\+\+\)/);
});
