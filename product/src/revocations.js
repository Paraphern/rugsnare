import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 1024 * 1024;
const MAX_ENTRIES = 10000;
const validName = value => typeof value === 'string' && value.length > 0 && value.length <= 1024;

/**
 * Local operator's deny-only emergency control. No entry can grant approval.
 * Revocations are sticky for the life of this proxy, even if an entry is
 * subsequently removed. Read at the call boundary; no file watcher races.
 */
export function createRevocationGuard(cwd, server) {
  const file = path.join(cwd, '.rugsnare', 'revocations.json');
  const revoked = new Set();
  let revokeServer = false;
  let seen = false;
  let overflow = false;

  function refresh() {
    let fd;
    try {
      fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
      seen = true;
      if (!fs.fstatSync(fd).isFile()) return false;
      const buffer = Buffer.alloc(MAX_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const n = fs.readSync(fd, buffer, length, buffer.length - length, null);
        if (!n) break;
        length += n;
      }
      if (length > MAX_BYTES) return false;
      const doc = JSON.parse(buffer.subarray(0, length).toString('utf8'));
      if (!doc || doc.version !== 1 || !Array.isArray(doc.revoked) || doc.revoked.length > MAX_ENTRIES ||
          Object.keys(doc).some(k => k !== 'version' && k !== 'revoked')) return false;
      // Validate the entire document before accepting any new entries.
      for (const entry of doc.revoked) {
        if (!entry || !validName(entry.server) || !(entry.tool === null || validName(entry.tool)) ||
            Object.keys(entry).some(k => k !== 'server' && k !== 'tool')) return false;
      }
      for (const entry of doc.revoked) {
        if (entry.server !== server) continue;
        if (entry.tool === null) revokeServer = true;
        else if (!overflow) {
          revoked.add(entry.tool);
          if (revoked.size > MAX_ENTRIES) overflow = true;
        }
      }
      return !overflow;
    } catch (error) {
      // Absent on first use is normal for existing deployments. Once seen,
      // deletion or unreadable data cannot silently lift active restrictions.
      if (error?.code === 'ENOENT' && !seen) return true;
      seen = true;
      return false;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }

  refresh(); // remember revocations already present at proxy startup

  return function check(message) {
    const calls = (Array.isArray(message) ? message : [message]).filter(m => m?.method === 'tools/call');
    if (!calls.length) return null;
    const healthy = refresh();
    for (const call of calls) {
      const tool = typeof call.params?.name === 'string' ? call.params.name : null;
      const reason = !healthy ? 'revocation-state-unavailable' : revokeServer ? 'server-revoked' :
        revoked.has(tool) ? 'tool-revoked' : null;
      if (reason) return { tool, reason };
    }
    return null;
  };
}
