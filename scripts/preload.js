// Lists the page’s own modules in index.html as modulepreload links, so they load at once instead of one import level after another.
// Run it after a module is added, removed or renamed: `npm run preload`
import { readFile, writeFile } from "node:fs/promises";

let root = new URL("../", import.meta.url);

/**
 * The local modules that `file` imports, directly or not, in the order they are first found, e.g. `["github.js", "pull-request.js", …]`.
 * Only static imports with a relative path count, e.g. not Madata’s from jsDelivr
 * @param {string} file
 * @param {Set<string>} [found]
 */
async function imports (file, found = new Set()) {
	let code = await readFile(new URL(file, root), "utf8");
	for (let [, path] of code.matchAll(/^(?:import|export)\s[^;]*?from\s*"\.\/([^"]+)"/gm)) {
		if (!found.has(path)) {
			found.add(path);
			await imports(path, found);
		}
	}
	return found;
}

let page = new URL("index.html", root);
let html = await readFile(page, "utf8");
let links = [...(await imports("index.js"))].map(
	path => `\t<link rel="modulepreload" href="${path}">\n`,
);

// The links go right before the script that imports the modules, in place of the last run’s
html = html
	.replace(/^\t<link rel="modulepreload" href="(?!https:)[^"]+">\n/gm, "")
	.replace(/^\t<script type="module" src="index.js">/m, `${links.join("")}$&`);
await writeFile(page, html);
