export async function fetchAllMaterialPages(requestJson, headers, options = {}) {
  if (typeof requestJson !== "function") throw new TypeError("requestJson must be a function");
  const maxPages = Number.isInteger(options.maxPages)
    ? Math.min(100, Math.max(1, options.maxPages))
    : 25;
  const items = [];
  const seen = new Set();
  let cursor = null;
  let lastResult = { notionAvailable: false, items: [] };
  let pagesLoaded = 0;

  do {
    const url = "/api/materials" + (cursor ? "?cursor=" + encodeURIComponent(cursor) : "");
    lastResult = await requestJson(url, { headers });
    const pageItems = Array.isArray(lastResult?.items) ? lastResult.items : [];
    for (const item of pageItems) {
      const identity = item?.id || item?.url || null;
      if (identity && seen.has(identity)) continue;
      if (identity) seen.add(identity);
      items.push(item);
    }
    pagesLoaded += 1;
    cursor = typeof lastResult?.nextCursor === "string" && lastResult.nextCursor
      ? lastResult.nextCursor
      : null;
    if (!lastResult?.notionAvailable) cursor = null;
    if (pagesLoaded === 1 && typeof options.onFirstPage === "function") {
      options.onFirstPage({
        ...lastResult,
        items: items.slice(),
        pagesLoaded,
        paginationLimited: Boolean(cursor)
      });
    }
  } while (cursor && pagesLoaded < maxPages);

  return {
    ...lastResult,
    items,
    pagesLoaded,
    paginationLimited: Boolean(cursor)
  };
}
