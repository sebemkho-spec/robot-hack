#!/usr/bin/env node
// Try the whole game with two pretend robots, no hardware needed:
//   node demo.mjs
// Then open the scoreboard and the two phone pages it prints.

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const children = [];
const run = (args) => {
  const child = spawn(process.execPath, args, { cwd: here, stdio: 'inherit' });
  children.push(child);
  child.on('exit', (code) => {
    if (code) {
      console.error(`A demo process stopped (exit ${code}). Stopping the demo.`);
      stop();
    }
  });
};
const stop = () => {
  for (const child of children) child.kill();
  process.exit();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

run(['mock/mock-console.mjs', '--port', '9001', '--name', 'Red']);
run(['mock/mock-console.mjs', '--port', '9002', '--name', 'Blue']);
setTimeout(() => run(['server.mjs', '--red', 'http://127.0.0.1:9001', '--blue', 'http://127.0.0.1:9002']), 500);
