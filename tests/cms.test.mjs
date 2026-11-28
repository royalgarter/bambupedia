/**
 * Tripwire: public/admin/config.yml (Sveltia schema) matches content/.
 * - every folder/file collection path exists
 * - every top-level key in every content file is declared (Sveltia drops
 *   undeclared fields on save → silent data loss)
 * - every select value in content is a declared option (same reason)
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { parse } from 'yaml';

const config = parse(readFileSync('public/admin/config.yml', 'utf8'));

const _frontmatter = (text) => parse(text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '') ?? {};
const _read = (file, ext) => (ext === 'json' ? JSON.parse(readFileSync(file, 'utf8')) : _frontmatter(readFileSync(file, 'utf8')));

const targets = config.collections.flatMap((c) =>
	c.files
		? c.files.map((f) => ({ name: f.name, fields: f.fields, files: [f.file], ext: 'json' }))
		: [{
			name: c.name,
			fields: c.fields,
			ext: c.extension,
			files: existsSync(c.folder)
				? readdirSync(c.folder).filter((f) => f.endsWith(`.${c.extension}`)).map((f) => `${c.folder}/${f}`)
				: null,
		}],
);

const problems = [];
for (const t of targets) {
	assert.ok(t.files?.length, `${t.name}: no content files found`);
	const fields = new Map(t.fields.map((f) => [f.name, f]));
	for (const file of t.files) {
		const data = _read(file, t.ext);
		for (const [key, value] of Object.entries(data)) {
			const field = fields.get(key);
			if (!field) {
				problems.push(`${file}: undeclared field "${key}"`);
				continue;
			}
			if (field.widget !== 'select' || value == null) continue;
			for (const v of [value].flat()) {
				if (!field.options.includes(v)) problems.push(`${file}: ${key}="${v}" not in options`);
			}
		}
	}
}

assert.deepEqual(problems.slice(0, 20), [], `${problems.length} schema drift problem(s)`);
console.log(`tests/cms.test.mjs — ${targets.length} collections, all content keys declared`);
