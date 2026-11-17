/**
 * Lift `> Nguồn: …` source footers out of a Tina rich-text body AST.
 *
 * Returns a cleaned copy of the AST (footers removed) plus the aggregated
 * sources for a separate "Nguồn tham khảo" section: deduped by URL, first
 * label wins, latest footer date kept once. Crawler `> Nguồn dữ liệu:`
 * blockquotes stay inline in the body.
 */
import { labelForUrl, humanUrl } from '../../scripts/extract-sections.mjs';

const FOOTER_PREFIX = /^Nguồn:\s*/;

function textOf(node) {
	if (!node) return '';
	if (node.type === 'text') return node.text || '';
	return (node.children || []).map(textOf).join('');
}

function isFooter(node) {
	return node?.type === 'blockquote' && FOOTER_PREFIX.test(textOf(node));
}

function collectLinks(node, out = []) {
	if (!node || typeof node !== 'object') return out;
	if (node.type === 'a' && node.url) {
		const label = textOf(node).trim();
		out.push({ label: /^https?:\/\//.test(label) ? labelForUrl(node.url) : label || labelForUrl(node.url), url: humanUrl(node.url) });
	}
	for (const child of node.children || []) collectLinks(child, out);
	return out;
}

function footerDate(node) {
	const m = textOf(node).match(/(\d{4}-\d{2}-\d{2})\s*$/);
	return m ? m[1] : null;
}

/** Mutates `ast`'s children arrays (pass a copy). */
function stripFooters(node) {
	if (!node || typeof node !== 'object' || !Array.isArray(node.children)) return;
	node.children = node.children.filter((c) => !isFooter(c));
	for (const child of node.children) stripFooters(child);
}

/**
 * @param {any} ast Tina rich-text AST (root node)
 * @returns {{ ast: any, sources: { label: string, url: string }[], updated: string | null }}
 */
export function extractSources(ast) {
	if (!ast) return { ast, sources: [], updated: null };
	const copy = structuredClone(ast);
	const sources = [];
	const seen = new Set();
	let updated = null;
	const walk = (node) => {
		if (!node || typeof node !== 'object') return;
		if (isFooter(node)) {
			const date = footerDate(node);
			if (date && (!updated || date > updated)) updated = date;
			for (const link of collectLinks(node)) {
				if (seen.has(link.url)) continue;
				seen.add(link.url);
				sources.push(link);
			}
		}
		for (const child of node.children || []) walk(child);
	};
	walk(ast);
	stripFooters(copy);
	return { ast: copy, sources, updated };
}
