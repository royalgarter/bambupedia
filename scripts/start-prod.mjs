#!/usr/bin/env node
/**
 * Production launcher.
 *
 * `tina/database.ts` (createLocalDatabase()) connects a TinaLevelClient to a
 * TCP level-index server on DATALAYER_PORT (default 9000) — but nothing
 * *hosts* that server outside of `tinacms build`/`tinacms dev`, which index
 * once and exit. Without a persistent host, every DB read done by server.mjs
 * (CMS login, authed GraphQL queries) queues forever waiting for a
 * connection that never comes (see scripts/patch-tina-datalayer.mjs).
 *
 * `tinacms server:start` is Tina's own persistent host for that same level
 * server (it stays running, unlike `build`), so we spawn it here and keep
 * it alive alongside server.mjs.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tinacmsBin = path.join(root, 'node_modules', '.bin', 'tinacms');
const datalayerPort = process.env.DATALAYER_PORT || '9000';

const children = [];
let shuttingDown = false;

function spawnChild(command, args) {
  const child = spawn(command, args, { cwd: root, stdio: 'inherit', env: process.env });
  children.push(child);
  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error(`[start-prod] ${command} exited (code=${code} signal=${signal}) — shutting down`);
    shutdown(code ?? 1);
  });
  return child;
}

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  process.exitCode = code;
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => shutdown(0));
}

// -p is the Tina admin's own dev/playground port (not the site) — pin it away
// from anything else in use; --no-watch avoids re-indexing on every file
// touch in production (redeploys already rebuild before restart).
spawnChild(tinacmsBin, [
  'server:start',
  '--datalayer-port', datalayerPort,
  '-p', process.env.TINA_SERVER_PORT || '4001',
  '--noWatch',
]);

spawnChild('node', ['--env-file=.env', 'server.mjs']);
