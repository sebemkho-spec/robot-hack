#!/usr/bin/env node
// Gorino Robot Battle — game server.
//
// One process does three jobs:
//   1. Scoreboard / referee screen   (http://<laptop>:8080)
//   2. Red player's phone controller  (http://<laptop>:8081) -> proxies robot 1's Web Console
//   3. Blue player's phone controller (http://<laptop>:8082) -> proxies robot 2's Web Console
//
// The phone loads the robot's real Onboard Web Console through this proxy. The proxy
// adds a game overlay on top. Every robot command still goes through the Console's own
// code (sessions, heartbeats, speed limits, release), so nothing safety-related is skipped.
//
// No npm packages needed. Node 18 or newer.

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(here, 'public');

// ---------------------------------------------------------------- config

const DEFAULTS = {
  scoreboardPort: 8080,
  players: {
    red: { label: 'Red', port: 8081, console: '' },
    blue: { label: 'Blue', port: 8082, console: '' },
  },
  game: {
    countdownSeconds: 3,
    roundSeconds: 90, // 0 = no time limit
    koTiltDegrees: 55, // how far a robot must tip over (from its fight-start pose) to count as down
    koHoldMs: 600, // ...and for how long
    winsNeeded: 2, // best of 3
    reportTimeoutMs: 2500, // phone counts as disconnected after this long without a report
  },
  tls: { caFile: '', insecure: false },
};

function usage() {
  console.log(`Gorino Robot Battle server

  node server.mjs --red <console-url> --blue <console-url>
  node server.mjs --config config.json

Options
  --red <url>         Web Console address of the Red robot, e.g. http://192.168.1.50:8000
  --blue <url>        Web Console address of the Blue robot
  --config <file>     JSON config (see config.example.json)
  --port <n>          Scoreboard port (default 8080; players use the next two ports)
  --ko-degrees <n>    Tilt that counts as a knock-out (default 55). Use 5 to test K.O. in the simulator.
  --help`);
}

function loadConfig(argv) {
  const config = structuredClone(DEFAULTS);
  const merge = (target, source) => {
    for (const [key, value] of Object.entries(source ?? {})) {
      if (value && typeof value === 'object' && !Array.isArray(value) && typeof target[key] === 'object') {
        merge(target[key], value);
      } else {
        target[key] = value;
      }
    }
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${arg} needs a value`);
      return argv[++i];
    };
    if (arg === '--help' || arg === '-h') {
      usage();
      process.exit(0);
    } else if (arg === '--config') {
      merge(config, JSON.parse(fs.readFileSync(next(), 'utf8')));
    } else if (arg === '--red') {
      config.players.red.console = next();
    } else if (arg === '--blue') {
      config.players.blue.console = next();
    } else if (arg === '--port') {
      const port = Number(next());
      config.scoreboardPort = port;
      config.players.red.port = port + 1;
      config.players.blue.port = port + 2;
    } else if (arg === '--ko-degrees') {
      const degrees = Number(next());
      if (!(degrees > 0 && degrees < 180)) throw new Error('--ko-degrees needs a number between 0 and 180');
      config.game.koTiltDegrees = degrees;
    } else {
      throw new Error(`Unknown option ${arg}. Use --help.`);
    }
  }
  return config;
}

let config;
try {
  config = loadConfig(process.argv.slice(2));
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exit(2);
}

const tlsOptions = {};
if (config.tls.caFile) tlsOptions.ca = fs.readFileSync(config.tls.caFile);
if (config.tls.insecure) {
  tlsOptions.rejectUnauthorized = false;
  console.warn('WARNING: tls.insecure is on. The robot\'s HTTPS certificate is NOT being checked.');
}

// ---------------------------------------------------------------- players and game state

const players = {};
for (const [id, settings] of Object.entries(config.players)) {
  let consoleUrl = null;
  if (settings.console) {
    try {
      consoleUrl = new URL(settings.console);
    } catch {
      console.error(`Error: ${id} console address "${settings.console}" is not a valid URL.`);
      process.exit(2);
    }
  }
  players[id] = {
    id,
    label: settings.label ?? id,
    port: settings.port,
    consoleUrl,
    // The exact origin the Console was started with. Usually the same as the address you
    // reach it on. Set "consoleOrigin" in the config if the Console uses --public-origin.
    consoleOrigin: settings.consoleOrigin || consoleUrl?.origin || '',
    lanes: new Map(), // lane port -> lane origin, learned from the Console page
    lastReport: 0,
    connected: false,
    ready: false,
    driving: false,
    charging: false,
    status: '',
    stance: '',
    camera: '',
    gravity: null,
    baseline: null,
    tilt: null,
    overSince: 0,
    down: false,
    score: 0,
  };
}
const playerIds = Object.keys(players);

const game = {
  phase: 'lobby', // lobby | countdown | fight | ko
  round: 0,
  phaseEndsAt: 0,
  winner: null, // player id, or 'draw'
  reason: '',
  matchWinner: null,
  log: [],
};

function note(text) {
  const line = `${new Date().toLocaleTimeString()}  ${text}`;
  game.log.unshift(line);
  game.log.length = Math.min(game.log.length, 30);
  console.log(line);
}

function angleBetween(a, b) {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const length = Math.hypot(...a) * Math.hypot(...b);
  if (!length) return null;
  return (Math.acos(Math.max(-1, Math.min(1, dot / length))) * 180) / Math.PI;
}

// Upright robot: gravity points straight down in its own body frame.
const UPRIGHT = [0, 0, -1];

function startRound() {
  if (game.phase === 'countdown' || game.phase === 'fight') return 'A round is already running.';
  if (game.matchWinner) resetMatch();
  game.phase = 'countdown';
  game.round += 1;
  game.winner = null;
  game.reason = '';
  game.phaseEndsAt = Date.now() + config.game.countdownSeconds * 1000;
  for (const player of Object.values(players)) {
    player.down = false;
    player.overSince = 0;
  }
  note(`Round ${game.round}: countdown`);
  return null;
}

function beginFight() {
  game.phase = 'fight';
  game.phaseEndsAt = config.game.roundSeconds > 0 ? Date.now() + config.game.roundSeconds * 1000 : 0;
  for (const player of Object.values(players)) {
    // Measure tipping from the pose the robot is in when the fight starts. This works for
    // both two-legged and four-legged stances, which hold the body at different angles.
    player.baseline = player.gravity ? [...player.gravity] : null;
    player.overSince = 0;
  }
  note(`Round ${game.round}: FIGHT`);
}

function finishRound(winner, reason) {
  game.phase = 'ko';
  game.phaseEndsAt = 0;
  game.winner = winner;
  game.reason = reason;
  if (winner && winner !== 'draw') {
    players[winner].score += 1;
    if (players[winner].score >= config.game.winsNeeded) game.matchWinner = winner;
  }
  const text = winner === 'draw' ? 'Draw' : winner ? `${players[winner].label} wins` : 'No result';
  note(`Round ${game.round}: ${text} (${reason})${game.matchWinner ? ` — ${players[game.matchWinner].label} wins the match!` : ''}`);
}

function knockDown(id, reason) {
  if (game.phase !== 'fight') return 'Knock-outs only count during a fight.';
  const others = playerIds.filter((other) => other !== id);
  players[id].down = true;
  finishRound(others.length === 1 ? others[0] : null, reason);
  return null;
}

function abortRound() {
  game.phase = 'lobby';
  game.phaseEndsAt = 0;
  game.winner = null;
  game.reason = '';
  note('Round stopped by the referee');
}

function resetMatch() {
  for (const player of Object.values(players)) {
    player.score = 0;
    player.down = false;
  }
  game.phase = 'lobby';
  game.round = 0;
  game.winner = null;
  game.reason = '';
  game.matchWinner = null;
  game.phaseEndsAt = 0;
  note('New match');
}

function tick() {
  const now = Date.now();
  for (const player of Object.values(players)) {
    player.connected = now - player.lastReport < config.game.reportTimeoutMs;
    const reference = player.baseline ?? UPRIGHT;
    player.tilt = player.connected && player.gravity ? angleBetween(player.gravity, reference) : null;
  }
  if (game.phase === 'countdown' && now >= game.phaseEndsAt) beginFight();
  if (game.phase === 'fight') {
    const down = [];
    for (const player of Object.values(players)) {
      if (player.tilt != null && player.tilt > config.game.koTiltDegrees) {
        player.overSince ||= now;
        if (now - player.overSince >= config.game.koHoldMs) down.push(player.id);
      } else {
        player.overSince = 0;
      }
    }
    if (down.length >= 2) {
      for (const id of down) players[id].down = true;
      finishRound('draw', 'both robots went down');
    } else if (down.length === 1) {
      knockDown(down[0], `${players[down[0]].label} tipped over`);
    } else if (game.phaseEndsAt && now >= game.phaseEndsAt) {
      finishRound('draw', 'time ran out');
    }
  }
}

function publicState(viewer) {
  const now = Date.now();
  return {
    you: viewer ?? null,
    phase: game.phase,
    round: game.round,
    remainingMs: game.phaseEndsAt ? Math.max(0, game.phaseEndsAt - now) : null,
    winner: game.winner,
    reason: game.reason,
    matchWinner: game.matchWinner,
    winsNeeded: config.game.winsNeeded,
    koTiltDegrees: config.game.koTiltDegrees,
    log: viewer ? undefined : game.log,
    players: Object.fromEntries(Object.values(players).map((p) => [p.id, {
      id: p.id,
      label: p.label,
      port: p.port,
      robot: p.consoleUrl ? p.consoleUrl.host : '',
      connected: p.connected,
      ready: p.ready,
      driving: p.driving,
      charging: p.connected && p.charging,
      status: p.status,
      stance: p.stance,
      camera: p.camera,
      tilt: p.tilt == null ? null : Math.round(p.tilt),
      hasTilt: p.connected && Boolean(p.gravity),
      down: p.down,
      score: p.score,
    }])),
  };
}

// ---------------------------------------------------------------- live updates (Server-Sent Events)

const streams = new Set();

function openStream(req, res, viewer) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 1000\n\n');
  const client = { res, viewer };
  streams.add(client);
  res.write(`data: ${JSON.stringify(publicState(viewer))}\n\n`);
  req.on('close', () => streams.delete(client));
}

setInterval(() => {
  tick();
  for (const client of streams) {
    client.res.write(`data: ${JSON.stringify(publicState(client.viewer))}\n\n`);
  }
}, 100);

// ---------------------------------------------------------------- small HTTP helpers

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
};

function sendFile(res, file) {
  fs.readFile(path.join(PUBLIC_DIR, file), (error, data) => {
    if (error) return sendText(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}

function sendText(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

function readJson(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('Body too large'));
        req.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

function errorPage(res, status, title, detail) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><body style="font:18px system-ui;background:#111;color:#eee;padding:24px">
<h1 style="font-size:28px">${title}</h1><p>${detail}</p><p>Fix it, then reload this page.</p></body>`);
}

// ---------------------------------------------------------------- scoreboard server

const scoreboard = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://scoreboard');
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) return sendFile(res, 'scoreboard.html');
    if (req.method === 'GET' && ['/scoreboard.js', '/scoreboard.css'].includes(url.pathname)) return sendFile(res, url.pathname.slice(1));
    if (req.method === 'GET' && url.pathname === '/favicon.ico') {
      res.writeHead(204);
      return res.end();
    }
    if (req.method === 'GET' && url.pathname === '/events') return openStream(req, res, null);
    if (req.method === 'GET' && url.pathname === '/api/state') return sendJson(res, 200, publicState(null));
    if (req.method === 'GET' && url.pathname === '/api/info') {
      return sendJson(res, 200, {
        addresses: lanAddresses(),
        scoreboardPort: config.scoreboardPort,
        players: Object.fromEntries(Object.values(players).map((p) => [p.id, { port: p.port, label: p.label }])),
      });
    }
    if (req.method === 'POST' && url.pathname === '/api/action') {
      const action = await readJson(req);
      let problem = null;
      if (action.type === 'start') problem = startRound();
      else if (action.type === 'stop') abortRound();
      else if (action.type === 'reset') resetMatch();
      else if (action.type === 'ko' && players[action.player]) problem = knockDown(action.player, `referee called ${players[action.player].label} down`);
      else problem = 'Unknown action.';
      tick();
      return sendJson(res, problem ? 409 : 200, { ok: !problem, problem, state: publicState(null) });
    }
    sendText(res, 404, 'Not found');
  } catch (error) {
    sendJson(res, 400, { ok: false, problem: error.message });
  }
});

// ---------------------------------------------------------------- player proxy servers

// Headers that belong to one hop and must not be copied through a proxy.
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer',
  'proxy-authorization', 'proxy-authenticate',
]);

// Robot media "lanes" (camera, 3D model, recorder, touch sensors) live on other ports or
// paths of the robot. Point them at this server instead, as plain paths. Paths keep working
// however the phone reaches us: Wi-Fi, an HTTPS front end such as Colab's port viewer, or a
// tunnel. /__game/origins.js adds the page's own origin where the Console needs a full URL.
function rewriteOrigin(value, player) {
  if (!value) return value;
  return value.split(' ').map((origin) => {
    if (!origin) return origin;
    // Public-origin deployments put lanes under the Console origin, e.g. https://robot/lanes/9001.
    if (player.consoleOrigin && (origin === player.consoleOrigin || origin.startsWith(`${player.consoleOrigin}/`))) {
      const rest = origin.slice(player.consoleOrigin.length);
      const lane = rest.match(/^\/lanes\/(\d{1,5})$/);
      // Talking to the Console's private listener instead of its HTTPS ingress: there is
      // nobody to route /lanes/<port>, so go straight to that lane's private port.
      if (lane && player.consoleUrl.origin !== player.consoleOrigin) {
        player.lanes.set(Number(lane[1]), `http://${player.consoleUrl.hostname}:${lane[1]}`);
        return `/__lane/${lane[1]}`;
      }
      return rest || '/';
    }
    // Private deployments put each lane on its own port, e.g. http://192.168.1.50:9001.
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      return origin;
    }
    if (parsed.hostname !== player.consoleUrl.hostname || !parsed.port) return origin;
    player.lanes.set(Number(parsed.port), parsed.origin);
    return `/__lane/${parsed.port}`;
  }).join(' ');
}

function rewriteConsolePage(html, player) {
  const origins = (match, before, value, after) => before + rewriteOrigin(value, player) + after;
  html = html
    .replace(/(<meta\s+name="(?:media|recorder)-origin"\s+content=")([^"]*)(")/g, origins)
    .replace(/(data-(?:preview|tactile)-origin=")([^"]*)(")/g, origins);
  // origins.js runs straight away (no defer), before the Console's own deferred scripts.
  const inject = `<meta name="gorino-player" content="${player.id}">
<script src="/__game/origins.js"></script>
<link rel="stylesheet" href="/__game/overlay.css">
<script src="/__game/overlay.js" defer></script>
`;
  return html.includes('</head>') ? html.replace('</head>', `${inject}</head>`) : inject + html;
}

function forward(player, req, res, targetOrigin, pathAndQuery, isConsole) {
  const target = new URL(pathAndQuery, targetOrigin);
  const headers = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (!HOP_BY_HOP.has(name)) headers[name] = value;
  }
  // The Console only accepts requests addressed to its own host and, for anything that
  // changes state, sent from its own origin. The phone talks to us, so we speak for it.
  headers.host = target.host;
  headers.origin = player.consoleOrigin;
  delete headers.referer;
  headers['accept-encoding'] = 'identity';

  const client = target.protocol === 'https:' ? https : http;
  const upstream = client.request(target, {
    method: req.method,
    headers,
    agent: false,
    timeout: 20000,
    ...(target.protocol === 'https:' ? tlsOptions : {}),
  }, (reply) => {
    const out = {};
    for (const [name, value] of Object.entries(reply.headers)) {
      if (!HOP_BY_HOP.has(name)) out[name] = value;
    }
    const type = String(reply.headers['content-type'] ?? '');
    if (isConsole && req.method === 'GET' && type.startsWith('text/html')) {
      const chunks = [];
      reply.on('data', (chunk) => chunks.push(chunk));
      reply.on('end', () => {
        const body = Buffer.from(rewriteConsolePage(Buffer.concat(chunks).toString('utf8'), player), 'utf8');
        out['content-length'] = String(body.length);
        out['cache-control'] = 'no-store';
        res.writeHead(reply.statusCode, out);
        res.end(body);
      });
      reply.on('error', () => res.destroy());
    } else {
      res.writeHead(reply.statusCode, out);
      reply.pipe(res);
    }
  });
  upstream.on('timeout', () => upstream.destroy(new Error('The robot did not answer in time')));
  upstream.on('error', (error) => {
    if (res.headersSent) return res.destroy();
    if (isConsole && req.method === 'GET' && String(req.headers.accept ?? '').includes('text/html')) {
      errorPage(res, 502, `Can't reach the ${player.label} robot`,
        `The game server tried <b>${player.consoleUrl.href}</b> and got: ${error.message}.<br>
         Check the robot is on, its Web Console is running, and the address in the server config is right.`);
    } else {
      sendJson(res, 502, { detail: `Robot unreachable: ${error.message}` });
    }
  });
  req.pipe(upstream);
}

async function gameRoute(player, req, res, url) {
  if (req.method === 'GET' && url.pathname === '/__game/overlay.js') return sendFile(res, 'overlay.js');
  if (req.method === 'GET' && url.pathname === '/__game/overlay.css') return sendFile(res, 'overlay.css');
  if (req.method === 'GET' && url.pathname === '/__game/origins.js') return sendFile(res, 'origins.js');
  if (req.method === 'GET' && url.pathname === '/__game/events') return openStream(req, res, player.id);
  // Polling fallback for front ends that hold back streamed responses.
  if (req.method === 'GET' && url.pathname === '/__game/state') return sendJson(res, 200, publicState(player.id));
  if (req.method === 'POST' && url.pathname === '/__game/report') {
    const report = await readJson(req);
    const gravity = Array.isArray(report.gravity) && report.gravity.length === 3 && report.gravity.every(Number.isFinite)
      && Math.hypot(...report.gravity) > 0.2 ? report.gravity : null;
    const wasReady = player.ready;
    player.lastReport = Date.now();
    player.gravity = gravity;
    player.ready = Boolean(report.ready);
    player.driving = Boolean(report.driving);
    player.charging = Boolean(report.charging);
    player.status = String(report.status ?? '').slice(0, 160);
    player.stance = String(report.stance ?? '').slice(0, 60);
    player.camera = String(report.camera ?? '').slice(0, 40);
    // Remember the standing pose as soon as the robot is ready, so the tilt meter means
    // something before the first fight. The fight start replaces it.
    if (player.ready && !wasReady && gravity && game.phase !== 'fight') player.baseline = [...gravity];
    if (!player.ready && game.phase !== 'fight') player.baseline = null;
    // A body sensor that only starts reporting mid-fight measures from its first reading.
    if (game.phase === 'fight' && !player.baseline && gravity) player.baseline = [...gravity];
    return sendJson(res, 200, { ok: true });
  }
  sendText(res, 404, 'Not found');
}

function playerServer(player) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://player');
    try {
      if (url.pathname.startsWith('/__game/')) return await gameRoute(player, req, res, url);
      if (!player.consoleUrl) {
        return errorPage(res, 503, `No robot set for ${player.label}`,
          `Start the server with <code>--${player.id} http://ROBOT-CONSOLE-ADDRESS</code>.`);
      }
      const lane = url.pathname.match(/^\/__lane\/(\d{1,5})(\/.*)?$/);
      if (lane) {
        const port = Number(lane[1]);
        // Only ever forward to the robot's own machine.
        const origin = player.lanes.get(port) ?? `http://${player.consoleUrl.hostname}:${port}`;
        return forward(player, req, res, origin, (lane[2] ?? '/') + url.search, false);
      }
      return forward(player, req, res, player.consoleUrl.origin, url.pathname + url.search, true);
    } catch (error) {
      if (!res.headersSent) sendJson(res, 400, { detail: error.message });
    }
  });
}

// ---------------------------------------------------------------- start

function lanAddresses() {
  const found = [];
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) found.push({ name, address: entry.address });
    }
  }
  return found;
}

function listen(server, port, label) {
  return new Promise((resolve, reject) => {
    server.once('error', (error) => reject(new Error(`${label} could not use port ${port}: ${error.message}`)));
    server.listen(port, '0.0.0.0', resolve);
  });
}

try {
  await listen(scoreboard, config.scoreboardPort, 'Scoreboard');
  for (const player of Object.values(players)) await listen(playerServer(player), player.port, player.label);
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exit(1);
}

const addresses = lanAddresses();
const host = addresses[0]?.address ?? 'localhost';
console.log('\nGorino Robot Battle is running.\n');
console.log(`  Scoreboard (big screen):  http://${host}:${config.scoreboardPort}`);
for (const player of Object.values(players)) {
  const target = player.consoleUrl ? `-> robot ${player.consoleUrl.href}` : '(no robot set)';
  console.log(`  ${player.label.padEnd(5)} phone:              http://${host}:${player.port}   ${target}`);
}
if (addresses.length > 1) {
  console.log(`\n  Other addresses for this computer: ${addresses.slice(1).map((a) => `${a.address} (${a.name})`).join(', ')}`);
}
console.log('\nPhones must be on the same Wi-Fi as this computer. Ctrl+C to stop.\n');
