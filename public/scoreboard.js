// Gorino Robot Battle — scoreboard and referee controls.
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let state = null;
  let info = null;
  let lastPhase = '';
  let lastCount = null;

  // ---------------------------------------------------------------- sound (no files needed)

  let audio;
  function beep(frequency, duration = 0.15, type = 'square', volume = 0.15) {
    try {
      audio ??= new AudioContext();
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = type;
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(volume, audio.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + duration);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start();
      oscillator.stop(audio.currentTime + duration);
    } catch {
      // Sound is optional.
    }
  }

  // ---------------------------------------------------------------- actions

  async function act(body) {
    $('problem').textContent = '';
    try {
      const response = await fetch('/api/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!result.ok) $('problem').textContent = result.problem ?? 'That did not work.';
      if (result.state) {
        state = result.state;
        render();
      }
    } catch {
      $('problem').textContent = 'The game server is not answering.';
    }
  }

  $('start').addEventListener('click', () => {
    beep(440, 0.05, 'sine', 0.05); // unlocks sound in the browser
    const notReady = Object.values(state?.players ?? {}).filter((player) => !player.ready);
    if (notReady.length && !confirm(`${notReady.map((player) => player.label).join(' and ')} not in walk mode yet. Start anyway?`)) return;
    void act({ type: 'start' });
  });
  $('stop').addEventListener('click', () => void act({ type: 'stop' }));
  $('reset').addEventListener('click', () => {
    if (confirm('Reset the scores and start a new match?')) void act({ type: 'reset' });
  });
  for (const section of document.querySelectorAll('.player')) {
    section.querySelector('.ko').addEventListener('click', () => {
      const player = section.dataset.player;
      if (confirm(`Call ${state?.players?.[player]?.label ?? player} knocked out?`)) void act({ type: 'ko', player });
    });
  }
  window.addEventListener('keydown', (event) => {
    if (event.target.closest('input, textarea')) return;
    if (event.key === 's' || event.key === 'S') $('start').click();
    if (event.key === 'x' || event.key === 'X') $('stop').click();
  });

  // ---------------------------------------------------------------- rendering

  function phoneUrl(port) {
    // Opened through a front end such as Colab's port viewer: the phone links are there too.
    if (info && location.port !== String(info.scoreboardPort)) return null;
    const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(location.hostname);
    const host = !local ? location.hostname : info?.addresses?.[0]?.address ?? location.hostname;
    return `http://${host}:${port}`;
  }

  function formatTime(ms) {
    const seconds = Math.ceil(ms / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  function renderPlayer(section, player) {
    const get = (selector) => section.querySelector(selector);
    section.classList.toggle('offline', !player.connected);
    section.classList.toggle('down', player.down);
    section.classList.toggle('winner', state.winner === player.id || state.matchWinner === player.id);
    get('.name').textContent = player.label;
    get('.pips').replaceChildren(...Array.from({ length: state.winsNeeded }, (_, index) => {
      const pip = document.createElement('span');
      pip.className = index < player.score ? 'pip won' : 'pip';
      return pip;
    }));
    const mood = !player.connected ? 'offline' : player.down ? 'down' : player.charging ? 'charging' : player.ready ? 'ready' : 'waiting';
    get('.state').textContent = { offline: 'PHONE OFFLINE', down: 'DOWN!', charging: 'CHARGING!', ready: 'READY', waiting: 'GETTING READY' }[mood];
    get('.state').dataset.state = mood;
    const limit = state.koTiltDegrees;
    const shownMax = Math.max(90, limit * 1.4);
    get('.tilt-fill').style.width = `${Math.min(100, ((player.tilt ?? 0) / shownMax) * 100)}%`;
    get('.tilt-limit').style.left = `${(limit / shownMax) * 100}%`;
    get('.tilt-text').textContent = player.tilt == null
      ? (player.connected ? 'Tilt: no body sensor on this Console' : 'Tilt: —')
      : `Tilt ${player.tilt}°  (K.O. at ${limit}°)`;
    get('.phone').textContent = player.connected ? 'Connected' : 'Not connected';
    get('.stance').textContent = player.stance || (player.ready ? 'Walking' : '—');
    get('.camera').textContent = { live: 'Live', waiting: 'Waiting', none: 'None' }[player.camera] ?? '—';
    get('.robot').textContent = player.robot || 'not set';
    get('.status').textContent = player.status;
    get('.url').textContent = phoneUrl(player.port) ?? `Use the ${player.label} link where you started the game`;
    get('.ko').disabled = state.phase !== 'fight';
  }

  function render() {
    if (!state) return;
    $('ko-degrees').textContent = state.koTiltDegrees;
    for (const section of document.querySelectorAll('.player')) {
      const player = state.players[section.dataset.player];
      if (player) renderPlayer(section, player);
    }
    const phase = state.phase;
    document.body.dataset.phase = phase;
    let big = '';
    let small = '';
    if (phase === 'lobby') {
      big = state.round ? 'NEXT ROUND' : 'READY?';
      const ready = Object.values(state.players).filter((player) => player.ready).length;
      small = `${ready} of ${Object.keys(state.players).length} robots in walk mode`;
    } else if (phase === 'countdown') {
      const count = Math.max(1, Math.ceil((state.remainingMs ?? 0) / 1000));
      big = String(count);
      if (count !== lastCount) beep(520, 0.15);
      lastCount = count;
    } else if (phase === 'fight') {
      big = state.remainingMs == null ? 'FIGHT!' : formatTime(state.remainingMs);
      small = 'Knock the other robot over!';
      if (lastPhase === 'countdown') beep(880, 0.5);
    } else if (phase === 'ko') {
      const winner = state.players[state.winner];
      big = state.winner === 'draw' ? 'DRAW' : winner ? `${winner.label.toUpperCase()} WINS` : 'ROUND OVER';
      small = state.matchWinner ? `${state.players[state.matchWinner].label} wins the match!` : state.reason;
      if (lastPhase !== 'ko') {
        beep(140, 0.7, 'sawtooth', 0.2);
        setTimeout(() => beep(110, 0.7, 'sawtooth', 0.2), 250);
      }
    }
    if (phase !== 'countdown') lastCount = null;
    lastPhase = phase;
    $('round').textContent = state.round ? `Round ${state.round}` : 'Match not started';
    $('big').textContent = big;
    $('small').textContent = small;
    if (state.winner && state.winner !== 'draw') $('big').dataset.team = state.winner;
    else delete $('big').dataset.team;
    $('start').disabled = phase === 'countdown' || phase === 'fight';
    $('start').textContent = state.matchWinner ? 'Start new match' : 'Start round';
    $('stop').disabled = !(phase === 'countdown' || phase === 'fight');
    $('log').replaceChildren(...(state.log ?? []).slice(0, 8).map((line) => {
      const item = document.createElement('li');
      item.textContent = line;
      return item;
    }));
  }

  // ---------------------------------------------------------------- live connection

  function connect() {
    let lastEvent = 0;
    let polling = false;
    const live = (text, value) => {
      $('connection').textContent = text;
      $('connection').dataset.state = value;
    };
    const events = new EventSource('/events');
    events.onmessage = (message) => {
      state = JSON.parse(message.data);
      lastEvent = performance.now();
      live('Live', 'live');
      render();
    };
    events.onerror = () => {
      if (performance.now() - lastEvent > 2000) live('Reconnecting…', 'lost');
    };
    // Some HTTPS front ends (Colab's port viewer, tunnels) hold back live streams.
    // When the stream goes quiet, ask for the state directly instead.
    setInterval(async () => {
      if (polling || performance.now() - lastEvent < 1500) return;
      polling = true;
      try {
        const response = await fetch('/api/state', { cache: 'no-store' });
        if (!response.ok) throw new Error(String(response.status));
        state = await response.json();
        live('Live (polling)', 'live');
        render();
      } catch {
        live('Reconnecting…', 'lost');
      } finally {
        polling = false;
      }
    }, 200);
  }

  fetch('/api/info').then((response) => response.json()).then((value) => {
    info = value;
    render();
  }).catch(() => {});
  connect();
})();
