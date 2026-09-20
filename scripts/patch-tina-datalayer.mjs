#!/usr/bin/env node
/**
 * patch-tina-datalayer.mjs
 *
 * Fixes tinacms/tinacms#7294 in every installed copy of @tinacms/graphql:
 * TinaLevelClient.openConnection() connected to the datalayer server without
 * awaiting its listen() and without retrying, so a lost race (ECONNREFUSED)
 * was swallowed and every level operation queued forever — the CLI hangs at
 * "Indexing local files" (~0% CPU). Node >= 25 loses the race almost always.
 *
 * The patch retries the connect (100ms x 50) instead of failing silently.
 * Idempotent: already-patched or fixed upstream copies are skipped.
 * Runs automatically via the "postinstall" npm script.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nm = path.join(root, 'node_modules');

const OLD = `  openConnection() {
    if (this._connected) return;
    const socket = connect(this.port);
    pipeline(socket, this.createRpcStream(), socket, () => {
      this._connected = false;
    });
    this._connected = true;
  }`;

const NEW = `  openConnection() {
    if (this._connected) return;
    const attempt = (retries) => {
      const socket = connect(this.port);
      const onError = (err) => {
        socket.destroy();
        if (retries > 0) {
          setTimeout(() => attempt(retries - 1), 100);
        } else {
          console.error(\`[patch-tina-datalayer] datalayer connect failed on port \${this.port}: \${err?.code || err}\`);
        }
      };
      socket.once("error", onError);
      socket.once("connect", () => {
        socket.removeListener("error", onError);
        pipeline(socket, this.createRpcStream(), socket, () => {
          this._connected = false;
        });
        this._connected = true;
      });
    };
    attempt(50);
  }`;

// Collect node_modules/**/@tinacms/graphql/dist/index.js — top-level and any
// nested copies (e.g. @tinacms/datalayer ships its own @tinacms/graphql). Only
// descends into node_modules / @scope directories, so the walk stays tiny.
function findCopies(dir, out) {
  const target = path.join(dir, '@tinacms', 'graphql', 'dist', 'index.js');
  if (existsSync(target)) out.push(target);
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === 'node_modules') {
      findCopies(path.join(dir, entry.name), out);
    } else if (entry.name.startsWith('@')) {
      const scoped = path.join(dir, entry.name);
      let subs;
      try {
        subs = readdirSync(scoped, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const sub of subs) {
        if (!sub.isDirectory()) continue;
        const pkg = path.join(scoped, sub.name);
        const nested = path.join(pkg, 'node_modules');
        if (existsSync(nested)) findCopies(nested, out);
      }
    }
  }
  return out;
}

if (!existsSync(nm)) {
  console.error('patch-tina-datalayer: node_modules not found — run npm install first');
  process.exit(0); // don't break installs
}

const copies = findCopies(nm, []);
if (!copies.length) {
  console.log('patch-tina-datalayer: no @tinacms/graphql copies found, nothing to do');
  process.exit(0);
}

let patched = 0;
for (const file of copies) {
  const rel = path.relative(root, file);
  const src = readFileSync(file, 'utf8');
  if (src.includes(OLD)) {
    writeFileSync(file, src.replace(OLD, NEW));
    console.log(`patch-tina-datalayer: patched ${rel}`);
    patched++;
  } else if (src.includes('const attempt = (retries)')) {
    console.log(`patch-tina-datalayer: already patched ${rel}`);
  } else {
    console.log(`patch-tina-datalayer: no matching openConnection in ${rel} (upstream may be fixed)`);
  }
}
console.log(`patch-tina-datalayer: ${patched} file(s) patched`);
