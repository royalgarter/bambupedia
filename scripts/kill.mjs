#!/usr/bin/env node
/**
 * Kills every process this repo's dev/prod stack can leave listening
 * (astro dev, tinacms dev/server:start, node server.mjs, the datalayer
 * server) so a fresh `npm run dev` / `npm start` doesn't hit EADDRINUSE.
 */
import { execSync } from 'node:child_process';

const PORTS = [34300, 34301, 34302, 34303, 4001, 4003, 9000, 9003];

function pidsOnPort(port) {
  try {
    return execSync(`ss -ltnp 2>/dev/null | grep ":${port} " | grep -oP 'pid=\\K[0-9]+'`)
      .toString()
      .split('\n')
      .filter(Boolean);
  } catch {
    return [];
  }
}

function pidsByPattern(pattern) {
  try {
    return execSync(`pgrep -f ${JSON.stringify(pattern)}`).toString().split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

const pids = new Set();
for (const port of PORTS) for (const pid of pidsOnPort(port)) pids.add(pid);
for (const pattern of ['node .*server\\.mjs', 'tinacms (dev|server:start)', 'astro dev']) {
  for (const pid of pidsByPattern(pattern)) pids.add(pid);
}

if (pids.size === 0) {
  console.log('kill: nothing running');
  process.exit(0);
}

for (const pid of pids) {
  try {
    process.kill(Number(pid), 'SIGTERM');
    console.log(`kill: sent SIGTERM to ${pid}`);
  } catch (e) {
    console.log(`kill: ${pid} already gone`);
  }
}
