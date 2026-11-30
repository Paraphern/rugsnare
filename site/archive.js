/* Public scan records, newest first. Keep previously loaded rows on a failed request. */
(() => {
  const archive = document.getElementById('scanArchive');
  const status = document.getElementById('archStatus');
  const more = document.getElementById('archMore');
  let page = 0;
  let sequence = 0;
  let loading = false;

  function summary(entry) {
    if (entry.failed) return ['Failed', 'failed'];
    if (entry.checked === 0) return ['No data', ''];
    if (entry.checked === 1) return ['One version only', ''];
    if (typeof entry.silentChanges !== 'number') return ['Recorded', ''];
    if (entry.silentChanges === 0) return ['No changes in compared versions', 'clean'];
    return [entry.silentChanges + (entry.silentChanges === 1 ? ' change' : ' changes'), 'changed'];
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function record(entry) {
    const row = element('article', 'record');
    const heading = element('h3', 'package');
    const toggle = element('button', 'arch-toggle', entry.package);
    const panel = element('div', 'record-more');
    panel.id = 'record-' + ++sequence;
    panel.style.display = 'none';
    toggle.type = 'button';
    toggle.setAttribute('aria-controls', panel.id);
    toggle.setAttribute('aria-expanded', 'false');
    toggle.addEventListener('click', () => {
      toggleArchiveRow(panel.id, entry.package);
      toggle.setAttribute('aria-expanded', String(panel.style.display !== 'none'));
    });
    heading.append(toggle);
    const [label, verdict] = summary(entry);
    const outcome = element('span', 'verdict ' + verdict, label);
    row.append(heading, outcome);
    const context = element('div', 'record-meta');
    if (Number.isInteger(entry.checked)) {
      context.append(element('span', '', entry.checked + (entry.checked === 1 ? ' version checked' : ' versions checked')));
    }
    const date = new Date(entry.ts);
    if (entry.ts && !Number.isNaN(date.getTime())) {
      const time = element('time', '', date.toISOString().slice(0, 10));
      time.dateTime = date.toISOString();
      context.append(time);
    }
    if (typeof entry.commitUrl === 'string' && /^https:\/\/github\.com\/Paraphern\/rugsnare\/commit\/[a-f0-9]+$/i.test(entry.commitUrl)) {
      const link = element('a', '', 'Scan commit');
      link.href = entry.commitUrl;
      link.setAttribute('aria-label', 'Scan commit for ' + entry.package);
      context.append(link);
    }
    const detail = element('div', 'detail-section');
    const labelNode = element('p', 'detail-label', 'Latest package result');
    detail.append(labelNode, panel);
    row.append(context, detail);
    return row;
  }

  async function loadPage() {
    if (loading) return;
    loading = true;
    more.disabled = true;
    status.textContent = 'Loading scan records…';
    try {
      const response = await fetch('/api/history-archive?page=' + (page + 1));
      const data = await response.json();
      if (!response.ok || data.error || !Array.isArray(data.entries)) {
        throw new Error('Scan records are temporarily unavailable.');
      }
      const rows = document.createDocumentFragment();
      for (const entry of data.entries) rows.append(record(entry));
      archive.append(rows);
      page++;
      status.textContent = archive.childElementCount ? '' : 'No runtime scans have been recorded yet.';
      // Cached responses can omit hasMore. One extra empty page is harmless.
      more.hidden = page >= 20 || !(data.hasMore ?? data.entries.length > 0);
      more.textContent = 'Load more records';
    } catch {
      status.textContent = 'The archive could not load these records.';
      more.hidden = false;
      more.textContent = 'Try again';
    } finally {
      loading = false;
      more.disabled = false;
    }
  }

  more.addEventListener('click', loadPage);
  loadPage();
})();
