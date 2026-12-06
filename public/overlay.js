// Gorino Robot Battle — phone controller overlay.
//
// The game server injects this into the robot's own Onboard Web Console page. It hides
// the Console, shows the robot's camera full screen, and turns two thumb sticks into the
// Console's Walk speed controls. It never talks to the robot directly: it sets the same
// sliders and presses the same buttons a person would, so the Console keeps doing all of
// the session, heartbeat, speed-limit and release work.
//
// The page's Content Security Policy forbids inline styles, so all styling lives in
// overlay.css and positions are set through element.style.

(() => {
  'use strict';

  const PLAYER = document.querySelector('meta[name="gorino-player"]')?.content;
  if (!PLAYER || document.getElementById('gorino-hud')) return;

  const $ = (id) => document.getElementById(id);
  const consoleInstance = document.querySelector('meta[name="console-instance"]')?.content ?? '';
  const mediaOrigin = document.querySelector('meta[name="media-origin"]')?.content ?? '';

  // Console controls this overlay drives (ids from apps/operator-console/web/walk.html).
  const ui = {
    action: $('walk-action'),
    start: $('walk-start'),
    zero: $('walk-speed-zero'),
    cancel: $('walk-stop'),
    checkHandback: $('walk-check-handback'),
    recoverRelease: $('walk-recover-release'),
    status: $('walk-status'),
    speedPanel: $('walk-speed'),
    speedStatus: $('walk-speed-status'),
    axes: {
      forward: $('walk-speed-forward'),
      lateral: $('walk-speed-lateral'),
      yaw: $('walk-speed-yaw'),
    },
    gravity: $('body-motion-gravity'),
  };
  const hasWalkControls = Boolean(ui.action && ui.start && ui.speedPanel && ui.axes.forward && ui.axes.yaw);

  // ------------------------------------------------------------ HUD markup

  const hud = document.createElement('div');
  hud.id = 'gorino-hud';
  hud.dataset.team = PLAYER;
  hud.innerHTML = `
    <canvas class="gx-camera"></canvas>
    <div class="gx-nocam"><div class="gx-nocam-title">No camera</div><div class="gx-nocam-text">Connecting to the robot's camera…</div></div>
    <div class="gx-top">
      <div class="gx-team"></div>
      <div class="gx-phase"></div>
      <div class="gx-score"></div>
      <div class="gx-menu-button" role="button" aria-label="Menu">☰</div>
    </div>
    <div class="gx-tilt" aria-label="Your robot's tilt"><div class="gx-tilt-fill"></div><div class="gx-tilt-limit"></div><div class="gx-tilt-text"></div></div>
    <div class="gx-opponent"></div>
    <div class="gx-status"></div>
    <div class="gx-stick gx-stick-left" aria-label="Move and turn"><div class="gx-stick-label">MOVE · TURN</div><div class="gx-knob"></div></div>
    <div class="gx-stick gx-stick-right" aria-label="Step sideways"><div class="gx-stick-label">SIDESTEP</div><div class="gx-knob"></div></div>
    <div class="gx-stop" role="button">STOP</div>
    <div class="gx-charge" role="button"><span class="gx-charge-label">CHARGE</span><span class="gx-charge-fill"></span></div>
    <div class="gx-speed"></div>
    <div class="gx-banner"><div class="gx-banner-big"></div><div class="gx-banner-small"></div></div>
    <div class="gx-setup">
      <div class="gx-setup-card">
        <div class="gx-setup-banner"></div>
        <div class="gx-setup-title">Get your robot ready</div>
        <div class="gx-setup-text">Hold the robot still in its starting pose (or put it on its stand) and keep the area clear. Then pick a walk. Its motors switch on, and you can let go:</div>
        <div class="gx-walks"></div>
        <div class="gx-extras"></div>
        <div class="gx-extras-note">Change stance between rounds. Mid-round, the big body tilt would count as a knock-out.</div>
        <div class="gx-finish" role="button">Finish current run</div>
        <div class="gx-recover" role="button" hidden>Retry device release</div>
        <div class="gx-handback" role="button" hidden>Check device release</div>
        <div class="gx-setup-status"></div>
        <div class="gx-setup-hint">Keep this screen on. If the phone locks or you switch apps, the robot stops on purpose.</div>
      </div>
    </div>
    <div class="gx-menu">
      <div class="gx-menu-card">
        <div class="gx-menu-item" data-action="fullscreen" role="button">Full screen</div>
        <div class="gx-menu-item" data-action="console" role="button">Show the robot's full Console</div>
        <div class="gx-menu-item gx-danger" data-action="cancel" role="button">Cancel the robot's run</div>
        <div class="gx-menu-item" data-action="close" role="button">Close menu</div>
        <div class="gx-menu-help">Steer: left stick = forward/back and turn. Right stick = step sideways. CHARGE = full speed ahead for 1.5 s. Keyboard: W A S D, Q E, C = charge, Space = stop.</div>
      </div>
    </div>
  `;
  const back = document.createElement('div');
  back.id = 'gorino-back';
  back.setAttribute('role', 'button');
  back.textContent = 'Back to the game';
  document.body.append(hud, back);
  document.body.classList.add('gorino-active');

  const q = (selector) => hud.querySelector(selector);
  const el = {
    nocam: q('.gx-nocam'), nocamText: q('.gx-nocam-text'), team: q('.gx-team'), phase: q('.gx-phase'),
    score: q('.gx-score'), menuButton: q('.gx-menu-button'), tiltFill: q('.gx-tilt-fill'), tiltLimit: q('.gx-tilt-limit'),
    tiltText: q('.gx-tilt-text'), opponent: q('.gx-opponent'), status: q('.gx-status'), stop: q('.gx-stop'),
    charge: q('.gx-charge'), chargeLabel: q('.gx-charge-label'), chargeFill: q('.gx-charge-fill'),
    speed: q('.gx-speed'), banner: q('.gx-banner'), bannerBig: q('.gx-banner-big'), bannerSmall: q('.gx-banner-small'),
    setup: q('.gx-setup'), setupBanner: q('.gx-setup-banner'), walks: q('.gx-walks'), extras: q('.gx-extras'), finish: q('.gx-finish'),
    recover: q('.gx-recover'), handback: q('.gx-handback'),
    setupStatus: q('.gx-setup-status'), menu: q('.gx-menu'), back,
    left: q('.gx-stick-left'), right: q('.gx-stick-right'),
  };

  // Buttons are divs that cancel pointerdown, so a tap never moves keyboard focus. Moving
  // focus would make the Console throw away a queued speed change.
  function tap(node, handler) {
    node.addEventListener('pointerdown', (event) => event.preventDefault());
    node.addEventListener('click', (event) => {
      event.preventDefault();
      handler(event);
    });
  }

  // ------------------------------------------------------------ robot camera

  let cameraWorker;
  let cameraLive = false;
  let lastFrameAt = 0;

  function startCamera() {
    if (!mediaOrigin) {
      el.nocamText.textContent = 'This robot\'s Console has no camera set up. You can still drive.';
      return;
    }
    let canvas = q('.gx-camera');
    const fresh = canvas.cloneNode(false);
    canvas.replaceWith(fresh);
    canvas = fresh;
    try {
      // The Console's own camera reader. It fetches frames from the robot's media lane
      // and decodes them straight into our canvas.
      cameraWorker = new Worker('/camera-worker.js');
      const surface = canvas.transferControlToOffscreen();
      cameraWorker.onmessage = ({ data }) => {
        if (data.consoleChanged) {
          el.nocamText.textContent = 'The robot\'s Console restarted. Reload this page.';
          stopCamera();
          return;
        }
        if (data.sequence != null) {
          cameraLive = true;
          lastFrameAt = performance.now();
        }
      };
      cameraWorker.onerror = () => {
        el.nocamText.textContent = 'Camera display is not available in this browser.';
        stopCamera();
      };
      cameraWorker.postMessage({ canvas: surface, consoleInstance, mediaOrigin }, [surface]);
    } catch {
      el.nocamText.textContent = 'Camera display is not available in this browser.';
    }
  }

  function stopCamera() {
    cameraWorker?.terminate();
    cameraWorker = undefined;
    cameraLive = false;
  }

  setInterval(() => {
    if (cameraLive && performance.now() - lastFrameAt > 2500) cameraLive = false;
    if (!cameraLive && cameraWorker && lastFrameAt === 0) {
      el.nocamText.textContent = 'Waiting for the robot\'s camera… (no camera in the simulator is normal)';
    } else if (!cameraLive && cameraWorker) {
      el.nocamText.textContent = 'Camera feed paused. Waiting for new frames…';
    }
    hud.classList.toggle('gx-has-camera', cameraLive);
  }, 300);

  // ------------------------------------------------------------ thumb sticks

  const sticks = { left: { x: 0, y: 0 }, right: { x: 0, y: 0 } };
  const keys = new Set();

  function stick(node, state, { horizontalOnly = false } = {}) {
    const knob = node.querySelector('.gx-knob');
    let pointer = null;
    function update(event) {
      const box = node.getBoundingClientRect();
      const radius = box.width / 2;
      let x = (event.clientX - (box.left + radius)) / radius;
      let y = (event.clientY - (box.top + radius)) / radius;
      if (horizontalOnly) y = 0;
      const length = Math.hypot(x, y);
      if (length > 1) {
        x /= length;
        y /= length;
      }
      state.x = x;
      state.y = -y; // up is positive
      knob.style.transform = `translate(${x * radius * 0.6}px, ${y * radius * 0.6}px)`;
    }
    function release() {
      pointer = null;
      state.x = 0;
      state.y = 0;
      knob.style.transform = '';
      node.classList.remove('gx-active');
    }
    node.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      if (pointer !== null) return;
      pointer = event.pointerId;
      node.setPointerCapture?.(event.pointerId);
      node.classList.add('gx-active');
      update(event);
    });
    node.addEventListener('pointermove', (event) => {
      if (event.pointerId === pointer) update(event);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      node.addEventListener(type, (event) => {
        if (event.pointerId === pointer) release();
      });
    }
  }
  stick(el.left, sticks.left);
  stick(el.right, sticks.right, { horizontalOnly: true });

  const KEY_CODES = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
  window.addEventListener('keydown', (event) => {
    if (!hud.classList.contains('gx-visible') || event.target?.closest?.('input, textarea, select')) return;
    if (event.code === 'Space') {
      event.preventDefault();
      if (!event.repeat) emergencyStop();
      return;
    }
    if (event.code === 'KeyC') {
      event.preventDefault();
      if (!event.repeat) startCharge();
      return;
    }
    if (KEY_CODES.includes(event.code)) {
      event.preventDefault();
      keys.add(event.code);
    }
  });
  window.addEventListener('keyup', (event) => keys.delete(event.code));
  window.addEventListener('blur', () => keys.clear());

  function stickInput() {
    const key = (...codes) => (codes.some((code) => keys.has(code)) ? 1 : 0);
    const keyForward = key('KeyW', 'ArrowUp') - key('KeyS', 'ArrowDown');
    const keyTurn = key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft');
    const keySide = key('KeyE') - key('KeyQ');
    const deadzone = (value) => (Math.abs(value) < 0.18 ? 0 : value);
    return {
      forward: deadzone(sticks.left.y) || keyForward,
      turn: deadzone(sticks.left.x) || keyTurn,
      side: deadzone(sticks.right.x) || keySide,
    };
  }

  // ------------------------------------------------------------ driving the Console

  let gameState = null;
  let stopHeld = false;

  const range = (input) => {
    const min = Number(input?.min);
    const max = Number(input?.max);
    return Number.isFinite(min) && Number.isFinite(max) ? [min, max] : [0, 0];
  };
  // Robot walk mode is active and the Console is showing its speed controls.
  const walking = () => hasWalkControls && !ui.speedPanel.hidden;
  const buttonReady = (button) => Boolean(button && !button.hidden && !button.disabled);
  const runActive = () => buttonReady(ui.cancel);
  const canMove = () => {
    const phase = gameState?.phase ?? 'lobby';
    return !stopHeld && (phase === 'lobby' || phase === 'fight');
  };

  // Map a stick position (-1..1) onto the installed speed range, in 8 steps each way.
  function toSpeed(input, amount) {
    const [min, max] = range(input);
    const stepped = Math.round(amount * 8) / 8;
    const value = stepped >= 0 ? stepped * max : -stepped * min;
    return Math.round(value * 1000) / 1000;
  }

  function setAxis(input, value) {
    if (!input || input.disabled) return false;
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  function sendZero() {
    if (ui.zero && !ui.zero.disabled && !ui.zero.hidden) {
      ui.zero.click(); // the Console sends an explicit zero-speed command first
      return;
    }
    for (const input of Object.values(ui.axes)) {
      if (input && Number(input.value) !== 0) setAxis(input, 0);
    }
  }

  function emergencyStop() {
    stopHeld = true;
    chargeUntil = 0;
    el.stop.classList.add('gx-active');
    sendZero();
  }

  // CHARGE: full forward speed for a moment, still steerable with the left stick, then a
  // cooldown. It can't go faster than the robot's installed speed limit: it just puts the
  // robot's top speed on one button.
  const CHARGE_MS = 1500;
  const CHARGE_COOLDOWN_MS = 6000;
  let chargeUntil = 0;
  let chargeReadyAt = 0;

  const charging = () => performance.now() < chargeUntil;

  function startCharge() {
    const now = performance.now();
    if (!walking() || !canMove() || now < chargeReadyAt) return false;
    chargeUntil = now + CHARGE_MS;
    chargeReadyAt = now + CHARGE_MS + CHARGE_COOLDOWN_MS;
    buzz(80);
    return true;
  }
  tap(el.charge, () => startCharge());

  function renderCharge() {
    const now = performance.now();
    const ready = now >= chargeReadyAt;
    el.charge.classList.toggle('gx-charging', charging());
    el.charge.classList.toggle('gx-cooling', !charging() && !ready);
    if (charging()) {
      el.chargeLabel.textContent = 'GO!';
      el.chargeFill.style.width = `${((chargeUntil - now) / CHARGE_MS) * 100}%`;
    } else if (!ready) {
      el.chargeLabel.textContent = `${Math.ceil((chargeReadyAt - now) / 1000)}s`;
      el.chargeFill.style.width = `${(1 - (chargeReadyAt - now) / CHARGE_COOLDOWN_MS) * 100}%`;
    } else {
      el.chargeLabel.textContent = 'CHARGE';
      el.chargeFill.style.width = '100%';
    }
  }
  setInterval(renderCharge, 100);
  el.stop.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    emergencyStop();
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
    el.stop.addEventListener(type, () => {
      stopHeld = false;
      el.stop.classList.remove('gx-active');
    });
  }
  window.addEventListener('keyup', (event) => {
    if (event.code === 'Space') {
      stopHeld = false;
      el.stop.classList.remove('gx-active');
    }
  });

  function drive() {
    if (!walking()) return;
    if (!canMove()) chargeUntil = 0;
    let { forward, turn, side } = canMove() ? stickInput() : { forward: 0, turn: 0, side: 0 };
    if (charging()) {
      forward = 1;
      side = 0;
    }
    // Positive yaw turns left and positive lateral steps left (right-hand rule, Z up),
    // so pushing a stick right asks for negative values.
    const target = {
      forward: toSpeed(ui.axes.forward, forward),
      yaw: toSpeed(ui.axes.yaw, -turn),
      lateral: ui.axes.lateral ? toSpeed(ui.axes.lateral, -side) : 0,
    };
    // After each change the Console redraws its sliders with the speed it is really
    // aiming for, so comparing against the slider retries anything it dropped.
    const current = Object.fromEntries(Object.entries(ui.axes).map(([name, input]) => [name, input ? Number(input.value) || 0 : 0]));
    const wantZero = Object.values(target).every((value) => value === 0);
    const isZero = Object.values(current).every((value) => Math.abs(value) < 1e-6);
    if (wantZero) {
      if (!isZero) sendZero();
    } else {
      for (const name of ['forward', 'yaw', 'lateral']) {
        if (Math.abs(current[name] - target[name]) > 1e-6) setAxis(ui.axes[name], target[name]);
      }
    }
    const shown = (input, unit) => `${(Number(input?.value) || 0).toFixed(2)} ${unit}`;
    el.speed.textContent = `${shown(ui.axes.forward, 'm/s')} · turn ${shown(ui.axes.yaw, 'rad/s')}`;
  }
  setInterval(drive, 50);

  // ------------------------------------------------------------ getting ready (walk skills)

  let actions = [];
  let manual = new Set();

  async function loadActions() {
    try {
      const response = await fetch('/api/motion/actions', { headers: { 'X-Console-Instance': consoleInstance } });
      if (!response.ok) throw new Error(String(response.status));
      const value = await response.json();
      actions = Array.isArray(value.actions) ? value.actions : [];
      manual = new Set(Array.isArray(value.manual_actions) ? value.manual_actions : []);
      renderActions();
    } catch {
      el.walks.textContent = 'Could not load the robot\'s skills yet. Retrying…';
      setTimeout(loadActions, 2000);
    }
  }

  const isTransition = (action) => /_to_|transition/i.test(`${action.id} ${action.name}`);

  function renderActions() {
    const walks = actions.filter((action) => manual.has(action.id) && !isTransition(action));
    const transitions = actions.filter((action) => manual.has(action.id) && isTransition(action));
    el.walks.replaceChildren();
    el.extras.replaceChildren();
    if (!hasWalkControls) {
      el.walks.textContent = 'This Console has no Skills panel, so it cannot be driven. Ask the organizers for a profile with motion actions.';
      return;
    }
    if (!walks.length) {
      el.walks.textContent = 'This robot has no hand-driven Walk skill set up. The game needs a manual Walk (manual_walk) in the robot\'s motion actions profile.';
    }
    for (const action of walks) {
      const button = document.createElement('div');
      button.className = 'gx-walk';
      button.setAttribute('role', 'button');
      button.textContent = `READY · ${action.name}`;
      tap(button, () => runSkill(action));
      el.walks.append(button);
    }
    for (const action of transitions) {
      const button = document.createElement('div');
      button.className = 'gx-extra';
      button.setAttribute('role', 'button');
      button.textContent = `Change stance: ${action.name}`;
      tap(button, () => runSkill(action));
      el.extras.append(button);
    }
  }

  function runSkill(action) {
    if (isTransition(action) && ['countdown', 'fight'].includes(gameState?.phase)) {
      setupMessage('Change stance between rounds.');
      return;
    }
    if (runActive()) {
      setupMessage('Finish the current run first.');
      return;
    }
    if (![...ui.action.options].some((option) => option.value === action.id)) {
      setupMessage('That skill is not in the Console list yet. Wait a moment and try again.');
      return;
    }
    ui.action.value = action.id;
    ui.action.dispatchEvent(new Event('change', { bubbles: true }));
    if (ui.start.disabled) {
      setupMessage(consoleStatus() || 'The Console is not ready to start a skill yet. Check that the robot service is connected.');
      return;
    }
    setupMessage(`Starting ${action.name}…`);
    ui.start.click();
  }

  tap(el.finish, () => {
    if (runActive()) ui.cancel.click();
  });
  tap(el.recover, () => {
    if (buttonReady(ui.recoverRelease)) ui.recoverRelease.click();
  });
  tap(el.handback, () => {
    if (buttonReady(ui.checkHandback)) ui.checkHandback.click();
  });

  let setupNote = '';
  let setupNoteUntil = 0;
  function setupMessage(text) {
    setupNote = text;
    setupNoteUntil = performance.now() + 6000;
  }

  const consoleStatus = () => [ui.status, ui.speedStatus]
    .filter((node) => node && !node.hidden && node.textContent.trim())
    .map((node) => node.textContent.trim())
    .join(' · ');

  // ------------------------------------------------------------ tilt reading and reports

  function readGravity() {
    const text = ui.gravity?.textContent ?? '';
    const parts = text.split(',').map((part) => Number(part.trim()));
    return parts.length === 3 && parts.every(Number.isFinite) ? parts : null;
  }

  let reporting = false;
  async function report() {
    if (reporting) return;
    reporting = true;
    try {
      const selected = ui.action?.selectedOptions?.[0]?.textContent ?? '';
      await fetch('/__game/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gravity: readGravity(),
          ready: walking(),
          driving: walking(),
          status: consoleStatus(),
          stance: walking() ? selected : '',
          camera: cameraLive ? 'live' : mediaOrigin ? 'waiting' : 'none',
          charging: charging(),
        }),
      });
    } catch {
      // The scoreboard shows this phone as offline until reports resume.
    } finally {
      reporting = false;
    }
  }
  setInterval(report, 150);

  // ------------------------------------------------------------ game state from the server

  let lastPhase = '';
  let lastCount = null;
  let fightFlashUntil = 0;

  const buzz = (pattern) => navigator.vibrate?.(pattern);

  function formatTime(ms) {
    const seconds = Math.ceil(ms / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  function render() {
    const state = gameState;
    const me = state?.players?.[PLAYER];
    const others = Object.values(state?.players ?? {}).filter((player) => player.id !== PLAYER);
    el.team.textContent = me?.label ?? PLAYER;
    el.score.textContent = state ? Object.values(state.players).map((player) => `${player.label} ${player.score}`).join('  ·  ') : '';
    el.opponent.textContent = others.map((player) => `${player.label}: ${
      !player.connected ? 'offline' : player.down ? 'DOWN' : player.ready ? 'ready' : 'getting ready'}`).join('  ');

    // Tilt meter: how far from upright, against the knock-out limit.
    const limit = state?.koTiltDegrees ?? 55;
    const tilt = me?.tilt;
    const shownMax = Math.max(90, limit * 1.4);
    el.tiltFill.style.width = `${Math.min(100, ((tilt ?? 0) / shownMax) * 100)}%`;
    el.tiltLimit.style.left = `${(limit / shownMax) * 100}%`;
    el.tiltText.textContent = tilt == null ? 'tilt: no body sensor' : `tilt ${tilt}°`;
    hud.classList.toggle('gx-danger-tilt', tilt != null && tilt > limit * 0.7);

    // Phase text and big banner.
    const phase = state?.phase ?? 'lobby';
    let big = '';
    let small = '';
    if (!state) {
      el.phase.textContent = 'Connecting to game…';
    } else if (phase === 'lobby') {
      el.phase.textContent = state.round ? `Round ${state.round + 1} next · free drive` : 'Free drive · waiting for referee';
    } else if (phase === 'countdown') {
      const count = Math.max(1, Math.ceil((state.remainingMs ?? 0) / 1000));
      el.phase.textContent = `Round ${state.round}`;
      big = String(count);
      small = 'Get ready…';
      if (count !== lastCount) buzz(60);
      lastCount = count;
    } else if (phase === 'fight') {
      el.phase.textContent = state.remainingMs == null ? `Round ${state.round} · FIGHT` : `Round ${state.round} · ${formatTime(state.remainingMs)}`;
      if (lastPhase === 'countdown') buzz([200]);
    } else if (phase === 'ko') {
      el.phase.textContent = `Round ${state.round} over`;
      if (state.winner === 'draw') big = 'DRAW';
      else if (state.winner === PLAYER) big = 'YOU WIN!';
      else if (state.winner) big = 'K.O.';
      else big = 'ROUND OVER';
      small = state.matchWinner
        ? `${state.players[state.matchWinner].label} wins the match!`
        : state.reason;
      if (lastPhase !== 'ko') buzz(state.winner === PLAYER ? [100, 80, 100] : [500]);
    }
    if (phase === 'fight' && lastPhase === 'countdown') {
      big = 'FIGHT!';
      fightFlashUntil = performance.now() + 1200;
    }
    if (phase === 'fight' && performance.now() < fightFlashUntil) big = 'FIGHT!';
    if (phase !== 'countdown') lastCount = null;
    lastPhase = phase;
    el.bannerBig.textContent = big;
    el.bannerSmall.textContent = small;
    // While the setup card is up, show the same news at the top of the card instead.
    el.setupBanner.textContent = [big, small].filter(Boolean).join(' · ');
    hud.classList.toggle('gx-show-banner', Boolean(big));
    hud.dataset.phase = phase;
    hud.classList.toggle('gx-in-round', phase === 'countdown' || phase === 'fight');
    hud.dataset.result = phase === 'ko' ? (state.winner === PLAYER ? 'win' : state.winner === 'draw' || !state.winner ? 'draw' : 'lose') : '';
  }

  function connectGame() {
    let lastEvent = 0;
    let polling = false;
    const events = new EventSource('/__game/events');
    events.onmessage = (message) => {
      try {
        gameState = JSON.parse(message.data);
        lastEvent = performance.now();
        render();
      } catch {
        // ignore a bad frame
      }
    };
    events.onerror = () => {
      if (performance.now() - lastEvent > 2000) el.phase.textContent = 'Reconnecting to game server…';
    };
    // Some HTTPS front ends (Colab's port viewer, tunnels) hold back live streams.
    // When the stream goes quiet, ask for the state directly instead.
    setInterval(async () => {
      if (polling || performance.now() - lastEvent < 1500) return;
      polling = true;
      try {
        const response = await fetch('/__game/state', { cache: 'no-store' });
        if (response.ok) {
          gameState = await response.json();
          render();
        }
      } catch {
        el.phase.textContent = 'Reconnecting to game server…';
      } finally {
        polling = false;
      }
    }, 200);
  }

  // ------------------------------------------------------------ periodic HUD refresh

  setInterval(() => {
    const isWalking = walking();
    hud.classList.toggle('gx-walking', isWalking);
    const [lateralMin, lateralMax] = range(ui.axes.lateral);
    hud.classList.toggle('gx-no-sidestep', !ui.axes.lateral || lateralMin === lateralMax);
    hud.classList.toggle('gx-locked', isWalking && !canMove());
    el.finish.hidden = !runActive() || isWalking;
    el.recover.hidden = !buttonReady(ui.recoverRelease) || isWalking;
    el.handback.hidden = !buttonReady(ui.checkHandback) || isWalking;
    const status = consoleStatus();
    el.status.textContent = status;
    el.setupStatus.textContent = status || (performance.now() < setupNoteUntil ? setupNote : '');
  }, 200);

  // ------------------------------------------------------------ menu

  function showConsole(show) {
    document.body.classList.toggle('gorino-active', !show);
    hud.classList.toggle('gx-visible', !show);
    el.menu.classList.remove('gx-open');
  }
  tap(el.menuButton, () => el.menu.classList.add('gx-open'));
  tap(el.back, () => showConsole(false));
  for (const item of el.menu.querySelectorAll('.gx-menu-item')) {
    tap(item, () => {
      const action = item.dataset.action;
      if (action === 'close') el.menu.classList.remove('gx-open');
      if (action === 'console') showConsole(true);
      if (action === 'fullscreen') {
        el.menu.classList.remove('gx-open');
        document.documentElement.requestFullscreen?.().then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
      }
      if (action === 'cancel') {
        el.menu.classList.remove('gx-open');
        if (runActive()) ui.cancel.click();
        else setupMessage('No run to cancel.');
      }
    });
  }

  // ------------------------------------------------------------ go

  hud.classList.add('gx-visible');
  render();
  connectGame();
  startCamera();
  if (hasWalkControls) loadActions();
  else renderActions();
})();
