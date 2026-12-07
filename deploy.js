// Each deploy writes its commit to version.txt (see netlify.toml).
// NOTE: A deploy between the page’s load and this fetch goes unnoticed until the next one
let version = deployed();

/**
 * Whether the server has another deploy than the one the page loaded with.
 * Without a version, e.g. offline or on a local server, the page stays.
 * @returns {Promise<boolean>}
 */
export async function redeployed () {
	let [was, now] = await Promise.all([version, deployed()]);
	return Boolean(now) && now !== was;
}

/**
 * The commit of the deploy on the server, e.g. `c48a41e…`, or `undefined` when the server has no version.txt or doesn’t answer.
 * @returns {Promise<string | undefined>}
 */
async function deployed () {
	try {
		let response = await fetch("version.txt", { cache: "no-store" });
		if (response.ok) {
			return (await response.text()).trim();
		}
	}
	catch {
		// A lost connection, even one that drops mid-answer, tells nothing of the deploy
	}
}
