/**
 * Remark plugin: removes `> Nguồn:` footers from species bodies and exposes
 * them to the page as `remarkPluginFrontmatter.sourceList`
 * ({ sources: {label,url}[], updated: 'YYYY-MM-DD' | null }).
 */
import { extractSources } from './extractSources.mjs';

export default function remarkSources() {
	return (tree, file) => {
		const { ast, sources, updated } = extractSources(tree);
		tree.children = ast.children;
		const astro = (file.data.astro ??= {});
		(astro.frontmatter ??= {}).sourceList = { sources, updated };
	};
}
