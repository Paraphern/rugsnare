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
  let cursor;
  do {
    const page = await requestPage(cursor === undefined ? {} : { cursor }, seen.size);
    if (page.error) throw new Error(`tools/list failed: ${JSON.stringify(page.error)}`);
    const result = page.result;
    if (!validToolPage(result))
      throw new Error('Incomplete tools/list response');
    tools.push(...result.tools);
    cursor = result.nextCursor;
    if (cursor == null || cursor === '') return tools;
    if (typeof cursor !== 'string' || seen.has(cursor) || seen.size >= 99)
      throw new Error('Incomplete tools/list pagination');
    seen.add(cursor);
  } while (true);
}
