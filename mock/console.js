// Mock of the Onboard Console's Skills panel. It behaves like the real console.js in the
// ways the game overlay depends on:
//  - speed sliders only react to "input" events while the page has focus
//  - one speed request is in flight at a time; newer changes replace queued ones
//  - after a change the sliders are redrawn with the speed the Console is aiming for
//  - Stop sends an explicit zero ahead of any queued speed
//  - hiding the tab withdraws the run
(() => {
  const $ = (id) => document.getElementById(id);
  const instance = document.querySelector('meta[name="console-instance"]').content;
  const action = $('walk-action');
  const start = $('walk-start');
  const zero = $('walk-speed-zero');
  const cancel = $('walk-stop');
  const checkHandback = $('walk-check-handback');
  const recoverRelease = $('walk-recover-release');
  const status = $('walk-status');
  const speed = $('walk-speed');
  const speedStatus = $('walk-speed-status');
  const adopted = $('walk-speed-adopted');
  const axes = [
    ['forward', 'forward_m_per_s', $('walk-speed-forward')],
    ['lateral', 'lateral_m_per_s', $('walk-speed-lateral')],
    ['yaw', 'yaw_rad_per_s', $('walk-speed-yaw')],
  ];
  let server = null;
  let target = { forward: 0, lateral: 0, yaw: 0 };
  let queued = null;
  let sending = false;
  let busy = false;
  let releasePending = false;

  const post = (path, body, type = 'application/json') => fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': type, 'X-Console-Instance': instance },
    body,
  });

  function show(text) {
    status.textContent = text;
    status.hidden = !text;
  }

  const walking = () => server?.run?.phase === 'walking';

  function render() {
    const active = walking();
    speed.hidden = zero.hidden = !active;
    zero.disabled = !active;
    const running = Boolean(server?.run);
    cancel.disabled = !running;
    cancel.hidden = !running;
    const needsRelease = !running && releasePending;
    if (checkHandback) {
      checkHandback.hidden = !needsRelease;
      checkHandback.disabled = busy;
    }
    if (recoverRelease) {
      recoverRelease.hidden = !needsRelease;
      recoverRelease.disabled = busy;
    }
    start.disabled = busy || running || !action.value;
    action.disabled = running;
    if (!active) return;
    const shown = queued?.target ?? target;
    for (const [name, field, input] of axes) {
      const [min, max] = server.limits[field];
      input.min = min;
      input.max = max;
      input.value = shown[name];
      input.disabled = false;
      input.nextElementSibling.value = Number(input.value).toFixed(3);
    }
    const c = server.command;
    adopted.textContent = `Adopted · Forward ${c.forward.toFixed(3)} m/s · Lateral ${c.lateral.toFixed(3)} m/s · Turn ${c.yaw.toFixed(3)} rad/s`;
  }

  async function send() {
    if (sending) return;
    sending = true;
    try {
      while (queued) {
        const intent = queued;
        queued = null;
        const response = await post('/api/mock/speed', JSON.stringify(intent.target));
        const value = await response.json().catch(() => ({}));
        if (response.ok) {
          target = { ...intent.target };
          speedStatus.textContent = '';
        } else {
          speedStatus.textContent = value.detail ?? 'Speed update could not be prepared.';
        }
        render();
      }
    } finally {
      sending = false;
    }
  }

  function adjust(name, value) {
    if (!walking() || !document.hasFocus()) return;
    const next = { ...(queued?.target ?? target) };
    if (name) next[name] = value;
    else for (const [axis] of axes) next[axis] = 0;
    queued = { target: next, zero: !name };
    render();
    void send();
  }

  for (const [name, , input] of axes) {
    input.addEventListener('input', () => adjust(name, input.valueAsNumber));
  }
  zero.addEventListener('click', () => {
    speed.focus();
    adjust();
  });
  speed.addEventListener('focusout', (event) => {
    if (!speed.contains(event.relatedTarget) && queued && !queued.zero) queued = null;
  });

  action.addEventListener('change', render);
  start.addEventListener('click', async () => {
    if (start.disabled) return;
    busy = true;
    render();
    show('Starting…');
    const response = await post('/api/mock/start', action.value, 'text/plain');
    const value = await response.json().catch(() => ({}));
    show(response.ok ? '' : value.detail ?? 'Could not start.');
    busy = false;
    target = { forward: 0, lateral: 0, yaw: 0 };
    await refresh();
  });
  cancel.addEventListener('click', async () => {
    await post('/api/mock/cancel', '');
    show('Run cancelled.');
    await refresh();
  });
  for (const button of [checkHandback, recoverRelease]) {
    button?.addEventListener('click', () => {
      releasePending = false;
      show('Device released.');
      render();
    });
  }

  function withdraw() {
    if (!server?.run) return;
    void fetch('/api/mock/cancel', {
      method: 'POST', keepalive: true, headers: { 'X-Console-Instance': instance }, body: '',
    }).catch(() => {});
  }
  window.addEventListener('pagehide', withdraw);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) withdraw();
  });

  async function refresh() {
    try {
      const response = await fetch('/api/mock/state');
      server = await response.json();
      if (server.status) {
        if (/device release/i.test(server.status) && status.textContent !== 'Device released.') releasePending = true;
        if (status.textContent !== 'Device released.' || !/device release/i.test(server.status)) show(server.status);
      } else {
        releasePending = false;
        if (server.run?.phase === 'starting') show('Enabling motors and checking the pose…');
        else if (server.run?.phase === 'transition') show('Changing stance…');
        else if (server.run?.phase === 'holding') show('Stance reached and holding. Cancel the skill to finish.');
        else if (status.textContent.startsWith('Enabling') || status.textContent.startsWith('Changing') || status.textContent.startsWith('Stance') || status.textContent === 'Device released.') show('');
      }
      $('body-motion-gravity').textContent = server.gravity ? server.gravity.map((n) => n.toFixed(3)).join(', ') : '—';
      if (!walking()) {
        queued = null;
        target = { forward: 0, lateral: 0, yaw: 0 };
      }
      render();
    } catch {
      show('Skill service unavailable.');
    }
  }
  setInterval(refresh, 250);

  fetch('/api/motion/actions').then((response) => response.json()).then((value) => {
    action.replaceChildren(...value.actions.map(({ id, name }) => new Option(name, id)));
    action.disabled = false;
    render();
  });
  refresh();
})();
