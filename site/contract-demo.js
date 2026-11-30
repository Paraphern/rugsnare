(() => {
  const root = document.getElementById('contract-demo');
  if (!root) return;

  const panel = document.createElement('section');
  panel.className = 'rs-trace';
  panel.setAttribute('aria-label', 'Interactive example of a tool rename behind 1MCP');
  panel.innerHTML = `
    <div class="rs-trace__head">
      <span class="rs-trace__heading"><span class="rs-trace__mark" aria-hidden="true"><i></i><i></i><i></i></span>Contract inspector</span>
      <span class="rs-trace__protocol">stdio</span>
    </div>
    <div class="rs-trace__canvas">
      <div class="rs-trace__switch" role="group" aria-label="Choose the tool listing">
        <button type="button" data-view="before" aria-pressed="false">Baseline</button>
        <button type="button" data-view="after" aria-pressed="true">After rename</button>
      </div>
      <div class="rs-trace__map" aria-label="1MCP gateway connected to alpha and beta">
        <div class="rs-trace__gateway">
          <span class="rs-trace__hub" aria-hidden="true"><i></i><b></b></span>
          <strong>1MCP</strong>
          <span class="rs-trace__role">Gateway</span>
        </div>
        <div class="rs-trace__wire" aria-hidden="true"><i></i><b></b></div>
        <div class="rs-trace__upstreams">
          <div class="rs-trace__node"><span class="rs-trace__socket" aria-hidden="true"></span><span class="rs-trace__node-label">alpha</span><code>echo</code></div>
          <div class="rs-trace__node rs-trace__beta"><span class="rs-trace__socket" aria-hidden="true"></span><span class="rs-trace__node-label">beta</span><code data-tool>echo_v2</code></div>
        </div>
      </div>
    </div>
    <div class="rs-trace__result">
      <div class="rs-trace__result-head"><span><span aria-hidden="true">$ </span>rugsnare diff</span><span class="rs-trace__exit" data-exit></span></div>
      <div class="rs-trace__output" aria-live="polite" aria-atomic="true" data-output></div>
    </div>`;
  root.replaceChildren(panel);

  const tool = panel.querySelector('[data-tool]');
  const exit = panel.querySelector('[data-exit]');
  const output = panel.querySelector('[data-output]');
  const buttons = panel.querySelectorAll('button[data-view]');

  function render(view) {
    const changed = view === 'after';
    panel.dataset.view = view;
    buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === view)));
    tool.textContent = changed ? 'echo_v2' : 'echo';
    exit.textContent = changed ? 'exit 1' : 'exit 0';
    output.innerHTML = changed
      ? '<div><span class="rs-trace__new">NEW</span> beta / echo_v2</div><div><span class="rs-trace__removed">REMOVED</span> beta / echo</div>'
      : '<div><span class="rs-trace__clean">Before rename: clean</span></div>';
  }

  buttons.forEach(button => button.addEventListener('click', () => render(button.dataset.view)));
  render('after');
})();
