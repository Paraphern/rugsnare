/* runtime scan: dispatch a sandboxed GitHub Actions run, poll for the result */
function runHistory() {
  var pkg = document.getElementById('histPkg').value.trim();
  var status = document.getElementById('histStatus');
  var out = document.getElementById('histResult');
  var btn = document.getElementById('histRunBtn');
  if (!pkg) { status.textContent = 'Type a package name first.'; return; }
  out.replaceChildren();
  btn.disabled = true;
  status.textContent = 'Checking the published npm package before requesting a scan…';
  out.innerHTML = '';
  var requestedAt = Date.now();
  fetch('/api/history-run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ package: pkg }) })
    .then(function (r) {
      requestedAt = Date.parse(r.headers.get('date')) || requestedAt;
      return r.json();
    })
    .then(function (r) {
      if (!r.started) { btn.disabled = false; status.textContent = ''; out.innerHTML = card('#fef2f2,#dc2626', 'Runtime scan not started: ' + esc(r.error === 'pass a valid npm package name' ? 'Enter a name without a version, for example @azure/mcp.' : r.error || 'unknown error')); return; }
      pkg = r.package;
      var tries = 0;
      (function poll() {
        tries++;
        if (tries > 300) { btn.disabled = false; status.textContent = ''; out.innerHTML = card('#fff7ed,#ea580c', 'Timed out waiting for the sandbox run - it may still finish; check the <a href="https://github.com/Paraphern/rugsnare/actions" target="_blank" rel="noopener">Actions log</a>.'); return; }
        fetch('/api/history-result?package=' + encodeURIComponent(pkg), { cache: 'no-store' })
          .then(function (r) { if (!r.ok) throw new Error('Result unavailable'); return r.json(); })
          .then(function (res) {
            if (res.status === 'pending') { status.textContent = 'Waiting for a published result (checking every 5 seconds).'; setTimeout(poll, 5000); return; }
            if (Date.parse(res.ts) <= requestedAt) {

              status.textContent = 'Scan requested for ' + pkg + '. Waiting for a new report.';
              setTimeout(poll, 5000);
              return;
            }
            btn.disabled = false;
            status.textContent = 'Latest published result for ' + pkg + (res.ts ? ' · ' + res.ts : '') + '.';
            renderRuntimeResult(res);
          })
          .catch(function () { setTimeout(poll, 5000); });
      })();
    })
    .catch(function (e) {
      btn.disabled = false; status.textContent = '';
      out.innerHTML = card('#fef2f2,#dc2626', 'Dispatch failed: ' + esc(String(e)));
    });
}
function renderRuntimeResult(res) {
  document.getElementById('histResult').innerHTML = runtimeResultHtml(res);
}

document.getElementById('history-form').addEventListener('submit', function (event) {
  event.preventDefault();
  if (!document.getElementById('histRunBtn').disabled) runHistory();
});

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const block = document.getElementById(button.dataset.copy);
    try {
      await navigator.clipboard.writeText(block.textContent.trim());
      button.textContent = 'Copied';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(block);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = 'Select & copy';
    }
    setTimeout(() => { button.textContent = 'Copy'; }, 1800);
  });
}
