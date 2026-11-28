/**
 * Production server: serves the static Astro build (dist/) on one port.
 * The CMS (public/admin → dist/admin) is static too; it talks to GitHub.
 *
 * Started via `npm start`. PORT/HOST default to 34300 / 0.0.0.0.
 */
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const PORT = Number(process.env.PORT || 34300);
const HOST = process.env.HOST || '0.0.0.0';

const MIME_TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.yml': 'text/yaml; charset=utf-8',
	'.xml': 'application/xml; charset=utf-8',
	'.txt': 'text/plain; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.avif': 'image/avif',
	'.gif': 'image/gif',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2',
	'.woff': 'font/woff',
};

const _isFile = async (p) => (await stat(p).catch(() => null))?.isFile() ?? false;

/** Resolve a URL path to a file inside ROOT, or null. Never escapes ROOT. */
async function _resolveFile(urlPath) {
	let decoded;
	try {
		decoded = decodeURIComponent(urlPath);
	} catch {
		return null;
	}
	const base = path.join(ROOT, path.normalize(decoded));
	if (base !== ROOT && !base.startsWith(ROOT + path.sep)) return null;
	for (const candidate of [base, path.join(base, 'index.html'), `${base}.html`]) {
		if (await _isFile(candidate)) return candidate;
	}
	return null;
}

function _send(res, status, file) {
	res.writeHead(status, { 'Content-Type': MIME_TYPES[path.extname(file)] || 'application/octet-stream' });
	createReadStream(file).pipe(res);
}

createServer(async (req, res) => {
	if (req.method !== 'GET' && req.method !== 'HEAD') {
		res.writeHead(405, { Allow: 'GET, HEAD' }).end();
		return;
	}
	const { pathname } = new URL(req.url, 'http://localhost');
	const file = await _resolveFile(pathname);
	if (file) return _send(res, 200, file);
	const notFound = path.join(ROOT, '404.html');
	if (await _isFile(notFound)) return _send(res, 404, notFound);
	res.writeHead(404).end('Not found');
}).listen(PORT, HOST, () => {
	console.log(`[server] http://${HOST}:${PORT} → ${ROOT}`);
});
