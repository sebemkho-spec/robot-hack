#!/usr/bin/env node
// A pretend Gorino robot + Web Console, for testing the game without real hardware.
//
//   node mock/mock-console.mjs --port 9001 --name Red
//   node mock/mock-console.mjs --port 9002 --name Blue
//
// It copies the parts of the real Onboard Console the game relies on: the same page
// element ids, the same Host / Origin / instance checks, the same Content Security Policy,
// a separate media "lane" port serving NV12 camera frames, and a body tilt reading.
// Visit http://127.0.0.1:<port>/mock to push the pretend robot over.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const PORT = Number(option('port', 9001));
const LANE_PORT = Number(option('lane-port', PORT + 100));
const NAME = option('name', `Robot ${PORT}`);
const HOST = option('host', '127.0.0.1');
const CAMERA_WORKER = option('camera-worker', path.join(here, 'camera-worker.js'));
const NO_CAMERA = args.includes('--no-camera');
const NO_TILT = args.includes('--no-tilt');

const authority = `${HOST}:${PORT}`;
const consoleOrigin = `http://${authority}`;
const laneAuthority = `${HOST}:${LANE_PORT}`;
const mediaOrigin = `http://${laneAuthority}`;
const instance = crypto.randomBytes(16).toString('hex');

const CSP = `default-src 'none'; connect-src 'self' ${mediaOrigin}; script-src 'self'; worker-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;

const ACTIONS = [
  { id: 'bipedal_walk', name: 'Bipedal Walk', method_version: '1' },
  { id: 'quadrupedal_walk', name: 'Quadrupedal Walk', method_version: '1' },
  { id: 'bipedal_to_quadrupedal', name: 'Bipedal to Quadrupedal Transition', method_version: '1' },
  { id: 'quadrupedal_to_bipedal', name: 'Quadrupedal to Bipedal Transition', method_version: '1' },
];
const LIMITS = {
  forward_m_per_s: [-0.3, 0.6],
  lateral_m_per_s: [-0.2, 0.2],
  yaw_rad_per_s: [-1.0, 1.0],
};

// ---------------------------------------------------------------- pretend robot

const robot = {
  run: null, // { skill, phase: 'starting'|'walking'|'transition'|'holding' }
  stance: 'bipedal',
  heading: 0,
  x: 0,
  y: 0,
  command: { forward: 0, lateral: 0, yaw: 0 },
  fallen: false,
  fallAmount: 0, // 0 upright .. 1 lying down
  status: '',
  speedRequests: 0,
  lastSpeed: null,
};

function stanceGravity() {
  // Four-legged stance holds the body pitched forward.
  const pitch = robot.stance === 'quadrupedal' ? (60 * Math.PI) / 180 : 0;
  return [Math.sin(pitch), 0, -Math.cos(pitch)];
}

function gravity() {
  const g = stanceGravity();
  const sway = robot.run?.phase === 'walking' ? 0.03 * Math.sin(Date.now() / 180) : 0;
  // Falling over rolls the body about a horizontal world axis, so in the body frame gravity
  // swings from its standing direction toward the body's side axis (which is horizontal).
  const angle = robot.fallAmount * (Math.PI / 2) * 0.95 + sway;
  const side = [0, 1, 0];
  return g.map((value, index) => value * Math.cos(angle) + side[index] * Math.sin(angle));
}

setInterval(() => {
  const dt = 0.05;
  if (robot.run?.phase === 'walking' && !robot.fallen) {
    robot.heading += robot.command.yaw * dt;
    robot.x += (robot.command.forward * Math.cos(robot.heading) - robot.command.lateral * Math.sin(robot.heading)) * dt;
    robot.y += (robot.command.forward * Math.sin(robot.heading) + robot.command.lateral * Math.cos(robot.heading)) * dt;
  }
  if (robot.fallen && robot.fallAmount < 1) robot.fallAmount = Math.min(1, robot.fallAmount + 0.12);
  if (!robot.fallen && robot.fallAmount > 0) robot.fallAmount = Math.max(0, robot.fallAmount - 0.2);
}, 50);

function fall() {
  if (robot.fallen) return;
  robot.fallen = true;
  robot.command = { forward: 0, lateral: 0, yaw: 0 };
  if (robot.run) {
    robot.run = null;
    robot.status = 'Protective stop: the robot fell. Torque is off. Check device release in Run details.';
  }
  console.log(`[${NAME}] pushed over`);
}

function standUp() {
  robot.fallen = false;
  robot.status = '';
  console.log(`[${NAME}] stood back up`);
}

// ---------------------------------------------------------------- camera frames (NV12)

const CAM_W = 320;
const CAM_H = 240;
let frameSequence = 0;

function cameraFrame() {
  const stride = CAM_W;
  const frame = Buffer.alloc(stride * CAM_H * 1.5);
  const horizon = Math.round(CAM_H * (0.45 + 0.35 * robot.fallAmount));
  // The opponent stands at a fixed spot; turning the robot slides it across the view.
  const bearing = Math.atan2(2 - robot.y, 3 - robot.x) - robot.heading;
  const wrapped = Math.atan2(Math.sin(bearing), Math.cos(bearing));
  const center = CAM_W / 2 - (wrapped / 0.8) * (CAM_W / 2);
  const distance = Math.hypot(3 - robot.x, 2 - robot.y);
  const size = Math.max(14, Math.min(160, 220 / Math.max(distance, 0.5)));
  const t = Date.now() / 1000;
  for (let y = 0; y < CAM_H; y++) {
    for (let x = 0; x < CAM_W; x++) {
      let luma;
      if (y < horizon) luma = 140 + 40 * (y / horizon); // wall
      else luma = ((Math.floor((x + robot.x * 60) / 32) + Math.floor((y + robot.y * 60) / 32)) % 2 ? 70 : 100); // floor tiles
      const inOpponent = Math.abs(x - center) < size / 3 && y > horizon - size && y < horizon + size * 0.2;
      if (inOpponent) luma = 60 + 20 * Math.sin(t * 6);
      frame[y * stride + x] = luma;
    }
  }
  const chroma = stride * CAM_H;
  for (let y = 0; y < CAM_H / 2; y++) {
    for (let x = 0; x < CAM_W; x += 2) {
      const py = y * 2;
      const inOpponent = Math.abs(x - center) < size / 3 && py > horizon - size && py < horizon + size * 0.2;
      // U then V. The opponent is drawn in the other team's colour.
      let u = 128;
      let v = 128;
      if (inOpponent) [u, v] = NAME.toLowerCase().includes('red') ? [200, 90] : [90, 220];
      else if (py < horizon) [u, v] = [140, 120];
      frame[chroma + y * stride + x] = u;
      frame[chroma + y * stride + x + 1] = v;
    }
  }
  frameSequence += 1;
  return { frame, stride };
}

// ---------------------------------------------------------------- HTTP plumbing

function checkRequest(req, { lane }) {
  // Same rules as the real Console (apps/operator-console/src/http_lane.rs).
  const origin = req.headers.origin;
  const acceptedOrigin = origin === consoleOrigin;
  const hostOk = req.headers.host === (lane ? laneAuthority : authority);
  return hostOk && (acceptedOrigin || (req.method === 'GET' && origin === undefined && !lane));
}

// Same instance rule and reply as the real Console: a request that changes something must
// name this Console instance, and a request that names an instance must name this one.
function staleInstance(req) {
  const readOnly = req.method === 'GET' || req.method === 'OPTIONS';
  const sent = req.headers['x-console-instance'];
  return (!readOnly || sent !== undefined) && sent !== instance;
}

function consoleChanged(res, headers = {}) {
  return reply(res, 409, { detail: 'The Console restarted. Reload this tab to continue.' }, {
    ...headers,
    'X-Console-Changed': 'true',
    'Access-Control-Expose-Headers': 'X-Console-Changed',
  });
}

function reply(res, status, body, headers = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json',
    'Cache-Control': 'no-store',
    Connection: 'close',
    ...headers,
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

function staticFile(res, file, type) {
  try {
    reply(res, 200, fs.readFileSync(file, 'utf8'), { 'Content-Type': type });
  } catch {
    reply(res, 404, 'Not found');
  }
}

const consoleServer = http.createServer(async (req, res) => {
  const url = new URL(req.url, consoleOrigin);
  if (url.pathname === '/mock' || url.pathname.startsWith('/api/mock/')) {
    // Test-only controls. No checks, so a browser tab or curl can poke the robot.
    if (url.pathname === '/mock') return staticFile(res, path.join(here, 'mock.html'), 'text/html; charset=utf-8');
    if (req.method === 'POST' && url.pathname === '/api/mock/push') {
      fall();
      return reply(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/mock/reset') {
      standUp();
      return reply(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/mock/debug') {
      return reply(res, 200, { ...robot, gravity: gravity() });
    }
  }
  if (!checkRequest(req, { lane: false })) {
    console.log(`[${NAME}] REJECTED ${req.method} ${url.pathname} host=${req.headers.host} origin=${req.headers.origin}`);
    return reply(res, 403, { detail: 'The request must come from this console.' });
  }
  if (staleInstance(req)) return consoleChanged(res);
  const page = { 'Content-Security-Policy': CSP };
  if (req.method === 'GET' && url.pathname === '/') {
    const html = fs.readFileSync(path.join(here, 'page.html'), 'utf8')
      .replaceAll('<!-- console-instance -->', instance)
      .replaceAll('<!-- media-origin -->', NO_CAMERA ? '' : mediaOrigin)
      .replaceAll('<!-- name -->', NAME);
    return reply(res, 200, html, { ...page, 'Content-Type': 'text/html; charset=utf-8' });
  }
  if (req.method === 'GET' && url.pathname === '/console.js') return staticFile(res, path.join(here, 'console.js'), 'text/javascript');
  if (req.method === 'GET' && url.pathname === '/console.css') return staticFile(res, path.join(here, 'console.css'), 'text/css');
  if (req.method === 'GET' && url.pathname === '/camera-worker.js') return staticFile(res, CAMERA_WORKER, 'text/javascript');
  if (req.method === 'GET' && url.pathname === '/api/motion/actions') {
    return reply(res, 200, {
      config_sha256: '0'.repeat(64),
      manual_actions: ACTIONS.map((action) => action.id),
      actions: ACTIONS,
    });
  }
  if (req.method === 'GET' && url.pathname === '/api/mock/state') {
    return reply(res, 200, {
      run: robot.run,
      limits: LIMITS,
      command: robot.command,
      status: robot.status,
      gravity: NO_TILT ? null : gravity(),
    });
  }
  if (req.method === 'POST' && url.pathname === '/api/mock/start') {
    const skill = await readBody(req);
    const action = ACTIONS.find((candidate) => candidate.id === skill);
    if (!action) return reply(res, 400, { detail: 'Unknown skill.' });
    if (robot.run) return reply(res, 409, { detail: 'A run is already active.' });
    if (robot.fallen) return reply(res, 409, { detail: 'Entry check failed: the robot is not in a standing pose.' });
    const wantStance = skill.startsWith('quadrupedal') ? 'quadrupedal' : 'bipedal';
    if (!skill.includes('_to_') && wantStance !== robot.stance) {
      return reply(res, 409, { detail: `Entry check failed: the robot is not in the ${wantStance} pose.` });
    }
    robot.status = '';
    if (skill.includes('_to_')) {
      robot.run = { skill, phase: 'transition' };
      setTimeout(() => {
        if (robot.run?.skill === skill) {
          robot.stance = skill.endsWith('quadrupedal') ? 'quadrupedal' : 'bipedal';
          robot.run.phase = 'holding';
        }
      }, 2000);
    } else {
      robot.run = { skill, phase: 'starting' };
      setTimeout(() => {
        if (robot.run?.skill === skill) robot.run.phase = 'walking';
      }, 1000);
    }
    console.log(`[${NAME}] start ${skill}`);
    return reply(res, 200, { ok: true });
  }
  if (req.method === 'POST' && url.pathname === '/api/mock/speed') {
    let value;
    try {
      value = JSON.parse(await readBody(req));
    } catch {
      return reply(res, 400, { detail: 'A typed Walk speed is required.' });
    }
    if (robot.run?.phase !== 'walking') return reply(res, 409, { detail: 'Only the active Walk accepts speed changes.' });
    const fits = (field, number) => Number.isFinite(number) && number >= LIMITS[field][0] - 1e-9 && number <= LIMITS[field][1] + 1e-9;
    if (!fits('forward_m_per_s', value.forward) || !fits('lateral_m_per_s', value.lateral) || !fits('yaw_rad_per_s', value.yaw)) {
      return reply(res, 400, { detail: 'The speed is outside the installed Walk range.' });
    }
    // Pretend the round trip through Skill Execution and Robot Control takes a moment.
    await new Promise((resolve) => setTimeout(resolve, 120));
    robot.command = { forward: value.forward, lateral: value.lateral, yaw: value.yaw };
    robot.speedRequests += 1;
    robot.lastSpeed = robot.command;
    return reply(res, 200, { adopted: robot.command });
  }
  if (req.method === 'POST' && url.pathname === '/api/mock/cancel') {
    if (robot.run) console.log(`[${NAME}] cancel ${robot.run.skill}`);
    robot.run = null;
    robot.command = { forward: 0, lateral: 0, yaw: 0 };
    return reply(res, 200, { ok: true });
  }
  reply(res, 404, { detail: 'Not found' });
});

const laneServer = http.createServer((req, res) => {
  if (!checkRequest(req, { lane: true })) {
    console.log(`[${NAME}] REJECTED lane ${req.method} ${req.url} host=${req.headers.host} origin=${req.headers.origin}`);
    return reply(res, 403, { detail: 'The request must come from this console.' });
  }
  // Like the real Console, every accepted lane reply names the Console origin for CORS.
  const cors = { 'Access-Control-Allow-Origin': consoleOrigin };
  if (req.method === 'OPTIONS') {
    return reply(res, 204, '', {
      ...cors,
      'Access-Control-Allow-Methods': 'GET',
      'Access-Control-Allow-Headers': 'X-Console-Instance',
    });
  }
  if (staleInstance(req)) return consoleChanged(res, cors);
  if (req.method === 'GET' && req.url === '/api/media/camera' && !NO_CAMERA) {
    const { frame, stride } = cameraFrame();
    const metadata = {
      'X-Camera-Width': String(CAM_W),
      'X-Camera-Height': String(CAM_H),
      'X-Camera-Stride': String(stride),
      'X-Camera-Sequence': String(frameSequence),
      'X-Camera-Received-Ns': String(process.hrtime.bigint()),
      'X-Camera-Binding': `mock-${NAME.toLowerCase()}`,
    };
    return reply(res, 200, frame, {
      ...cors,
      ...metadata,
      'Access-Control-Expose-Headers': Object.keys(metadata).join(', '),
    });
  }
  reply(res, 404, { detail: 'Camera preview is unavailable.' }, cors);
});

consoleServer.listen(PORT, HOST, () => {
  laneServer.listen(LANE_PORT, HOST, () => {
    console.log(`Mock robot "${NAME}" Console: ${consoleOrigin}/   (push it over at ${consoleOrigin}/mock)`);
  });
});
