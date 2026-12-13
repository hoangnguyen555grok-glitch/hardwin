'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAllMaterialPages } from '../lib/material-library-data.mjs';

test('loads all Notion material pages by following nextCursor', async () => {
  const urls = [];
  const requestJson = async url => {
    urls.push(url);
    if (urls.length === 1) {
      return {
        notionAvailable: true,
        items: [{ id: 'a' }, { id: 'b' }],
        nextCursor: 'cursor/second page'
      };
    }
    return {
      notionAvailable: true,
      items: [{ id: 'c' }],
      nextCursor: null
    };
  };

  const result = await fetchAllMaterialPages(requestJson, { authorization: 'Bearer test' });
  assert.deepEqual(urls, [
    '/api/materials',
    '/api/materials?cursor=cursor%2Fsecond%20page'
  ]);
  assert.deepEqual(result.items.map(item => item.id), ['a', 'b', 'c']);
  assert.equal(result.pagesLoaded, 2);
  assert.equal(result.paginationLimited, false);
});

test('deduplicates repeated rows and stops safely at the page limit', async () => {
  let calls = 0;
  const requestJson = async () => {
    calls += 1;
    return {
      notionAvailable: true,
      items: [{ id: 'same' }, { id: 'row-' + calls }],
      nextCursor: 'cursor-' + calls
    };
  };

  const result = await fetchAllMaterialPages(requestJson, {}, { maxPages: 2 });
  assert.equal(calls, 2);
  assert.deepEqual(result.items.map(item => item.id), ['same', 'row-1', 'row-2']);
  assert.equal(result.pagesLoaded, 2);
  assert.equal(result.paginationLimited, true);
});

test('does not request additional pages when Notion is not available', async () => {
  let calls = 0;
  const result = await fetchAllMaterialPages(async () => {
    calls += 1;
    return { notionAvailable: false, items: [], nextCursor: 'unused' };
  }, {});

  assert.equal(calls, 1);
  assert.equal(result.paginationLimited, false);
});
