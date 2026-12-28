// A server can explicitly mark an incomplete page even without nextCursor.
export function validToolPage(result) {
  const status = result?._meta?.['app.1mcp/capability-pagination'];
  return Array.isArray(result?.tools) && status?.partial !== true && status?.complete !== false;
}

// Both transports must finish the same visible tool listing before committing
// a baseline or interpreting an absent tool as removed.
export async function collectToolPages(requestPage) {
  const tools = [];
  const seen = new Set();
  const names = new Set();
  let cursor;
  do {
    const page = await requestPage(cursor === undefined ? {} : { cursor }, seen.size);
    if (page.error) throw new Error(`tools/list failed: ${JSON.stringify(page.error)}`);
    const result = page.result;
    if (!validToolPage(result))
      throw new Error('Incomplete tools/list response');
    // A repeated name anywhere in the listing makes approval ambiguous.
    // Reject the whole observation before any pin can be refreshed.
    for (const tool of result.tools) {
      if (!tool || typeof tool.name !== 'string' || !tool.name.trim() || names.has(tool.name))
        throw new Error('Invalid or duplicate tool name in tools/list');
      names.add(tool.name);
      tools.push(tool);
    }
    cursor = result.nextCursor;
    if (cursor == null || cursor === '') return tools;
    if (typeof cursor !== 'string' || seen.has(cursor) || seen.size >= 99)
      throw new Error('Incomplete tools/list pagination');
    seen.add(cursor);
  } while (true);
}
