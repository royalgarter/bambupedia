// Bundle server/tina-backend.mjs (imports the generated TS database client)
// into dist/server/tina-backend.mjs for the plain-node production server.
import { build } from 'esbuild';
import { mkdirSync, cpSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

mkdirSync(path.join(root, 'dist', 'server'), { recursive: true });

await build({
  entryPoints: [path.join(root, 'server', 'tina-backend.mjs')],
  outfile: path.join(root, 'dist', 'server', 'tina-backend.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  external: ['@tinacms/*', 'tinacms', 'tinacms-authjs', 'next-auth', 'pino', 'pino-pretty'],
  banner: {
    js: [
      "import { createRequire as __createRequire } from 'node:module';",
      "import { fileURLToPath as __fileURLToPath } from 'node:url';",
      "const require = __createRequire(import.meta.url);",
      `const __dirname = ${JSON.stringify(path.join(root, 'dist', 'server'))};`,
    ].join('\n'),
  },
});

console.log('✓ bundled dist/server/tina-backend.mjs');
