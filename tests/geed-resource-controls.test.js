import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const bridge = fs.readFileSync(path.join(root, "lib/mcp-editor-bridge.js"), "utf8");
const edge = fs.readFileSync(path.join(root, "supabase/functions/geed-mcp/index.ts"), "utf8");

test("resource-page control action is registered in the connector", () => {
  assert.match(edge, /"operateResourcePage"/);
  assert.match(edge, /same-origin GEED pages/);
  assert.match(bridge, /function resourcePageDocument\(\)/);
  assert.match(bridge, /\["\/materials\.html", "\/library\.html", "\/audio\.html"\]/);
  assert.doesNotMatch(bridge, /eval\(|new Function\(/);
});

test("resource navigation only permits the three GEED resource pages", () => {
  assert.match(bridge, /operation === "navigate"/);
  assert.match(bridge, /operation === "close"/);
  assert.match(bridge, /window\.GeedResourceHost\?\.open\?\./);
});

test("resource page clicks block destructive and external navigation", () => {
  assert.match(bridge, /delete\|remove\|trash\|logout/);
  assert.match(bridge, /link\.origin !== window\.location\.origin/);
  assert.match(bridge, /target\.click\(\)/);
});

test("resource form interaction blocks password, file and hidden inputs", () => {
  assert.match(bridge, /operation === "setValue"/);
  assert.match(bridge, /\["password", "file", "hidden"\]\.includes\(target\.type\)/);
  assert.match(bridge, /dispatchEvent\(new doc\.defaultView\.Event\("change"/);
});

test("resource scrolling is bounded", () => {
  assert.match(bridge, /Math\.abs\(deltaY\) > 1600/);
  assert.match(bridge, /target\.scrollBy\(/);
});

test("inspect reads the embedded resource page when it is open", () => {
  assert.match(bridge, /command\.tool === "inspect" && window\.GeedResourceHost\?\.getDocument\?\.\(\)/);
  assert.match(bridge, /result = \{ verified: true, page: sharedPageSnapshot\(\) \}/);
});

test("resource control indices use the same visibility filter as page inspection", () => {
  const start = bridge.indexOf("function resourceControlElements");
  const end = bridge.indexOf("async function operateResourcePage", start);
  const helper = bridge.slice(start, end);
  assert.match(helper, /style\.display !== "none" && style\.visibility !== "hidden" && rect\.width > 0 && rect\.height > 0/);
  assert.doesNotMatch(helper, /opacity/);
});
