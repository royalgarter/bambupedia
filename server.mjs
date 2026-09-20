/**
 * Production server for bambupedia.
 *
 * Serves the built Astro app (dist/server/entry.mjs from @astrojs/node
 * standalone) and mounts the self-hosted TinaCMS backend at /api/tina/*,
 * which needs Node req/res (it cannot live inside an Astro APIRoute —
 * see tina.io/docs/self-hosted/manual-setup).
 *
 * Started via `npm start` (see package.json).
 */
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tinaBackend } from './dist/server/tina-backend.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// @astrojs/node standalone entry — default export handles Node req/res.
const astroEntry = await import(path.join(__dirname, 'dist', 'server', 'entry.mjs'));
const astroHandler = astroEntry.handler ?? astroEntry.default;

const PORT = Number(process.env.PORT || 34300);
const HOST = process.env.HOST || '0.0.0.0';

if (process.env.TINA_PUBLIC_IS_LOCAL !== 'true' && !process.env.NEXTAUTH_SECRET) {
  console.warn(
    '[server] NEXTAUTH_SECRET is not set — CMS login (/api/tina auth) will fail.' +
      ' Run `npm start` (auto-generates it via scripts/ensure-env.mjs) or add it to .env.'
  );
}

// The @astrojs/node standalone entry auto-starts its own HTTP listener on
// import (default 4321, or $PORT/$HOST when set). Redirect it to an ephemeral
// loopback port so ONLY the custom server below — which mounts /api/tina —
// binds the real PORT, instead of conflicting with itself.
process.env.PORT = '0';
process.env.HOST = '127.0.0.1';

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve(undefined);
      try {
        resolve(JSON.parse(raw));
      } catch {
        // form-encoded (NextAuth credentials POST)
        resolve(Object.fromEntries(new URLSearchParams(raw)));
      }
    });
    req.on('error', reject);
  });
}

const server = createServer(async (req, res) => {
  const url = req.url || '';
  try {
    if (url.startsWith('/api/tina/')) {
      req.body = await readBody(req);
      return await tinaBackend(req, res);
    }
    return await astroHandler(req, res);
  } catch (err) {
    console.error('[server] error handling', url, err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
    }
    res.end(JSON.stringify({ error: 'internal server error' }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`🌿 bambupedia production server → http://localhost:${PORT}`);
  console.log(`   site:   /          (static pages + tina-island)`);
  console.log(`   admin:  /admin/index.html`);
  console.log(`   api:    /api/tina/gql (auth-gated GraphQL)`);
});
