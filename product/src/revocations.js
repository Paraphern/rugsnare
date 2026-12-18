import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 1024 * 1024;
const MAX_ENTRIES = 10000;
const validName = value => typeof value === 'string' && value.length > 0 && value.length <= 1024;

// Read one bounded, regular local policy file. A missing optional file is
// common. Keep that path exception-free, but never treat a broken link or
// a file that disappeared between inspection and opening as absent.
export function readPolicyFile(file, optional = false) {
  if (optional || !fs.constants.O_NOFOLLOW) {
    const entry = fs.lstatSync(file, { throwIfNoEntry: !optional });
    if (!entry && optional) return null;
    if (!entry.isFile()) throw new Error('Expected a regular local policy file.');
  }
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | (fs.constants.O_NOFOLLOW || 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('Expected a regular policy file up to 1 MiB.');
    const buffer = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const n = fs.readSync(fd, buffer, length, buffer.length - length, null);
      if (!n) break;
      length += n;
    }
    if (length !== stat.size) throw new Error('The local policy changed while it was being read.');
    return buffer.toString('utf8', 0, length);
  } finally { fs.closeSync(fd); }
}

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
    try {
      const data = readPolicyFile(file, !seen);
      if (data === null) return true;
      seen = true;
      const doc = JSON.parse(data);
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
    } catch {
      // Once seen, deletion or unreadable data cannot lift restrictions.
      seen = true;
      return false;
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
