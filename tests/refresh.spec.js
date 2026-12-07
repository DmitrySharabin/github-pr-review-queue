import {
	test,
	expect,
	commit,
	detail,
	filter,
	filterBy,
	label,
	loaded,
	none,
	open,
	refresh,
	unfold,
} from "./github.js";

/** A search that also finds a PR the last load didn’t: G, #71. */
function addG (answer) {
	let { nodes } = answer.data.search;
	nodes.push({ ...nodes[0], id: "G", number: 71, title: "A pull request titled G" });
}

/** A search that finds A changed since the last load, so a refresh asks for its details again. */
function changeA (answer) {
	answer.data.search.nodes[0].updatedAt = "2026-11-05T12:00:00Z";
}

test("A refresh asks for the details of only the PRs that changed since the last load", async ({
	page,
	github,
}) => {
	await open(page);

	let asked = [];
	github.details = answer => {
		asked.push(...answer.data.nodes.map(pr => pr.id));
	};
	github.search = changeA;
	await refresh(page);
	await loaded(page);

	expect(asked).toEqual(["A"]);
});

test("A refresh keeps focus in a row that didn’t change", async ({ page, github }) => {
	await open(page);

	let { promise, resolve } = Promise.withResolvers();
	github.search = () => promise;
	await refresh(page);
	let link = page.getByRole("link", { name: "A pull request titled B" });
	await link.focus();
	resolve();

	await loaded(page);
	await expect(link).toBeFocused();
});

test("A refresh that GitHub fails leaves focus on Refresh, so the user can try again", async ({
	page,
	github,
}) => {
	await open(page);

	github.search = () => 502;
	await page.getByRole("button", { name: "Refresh" }).focus();
	await page.keyboard.press("Enter");
	await expect(page.getByText("Couldn’t refresh")).toBeVisible();

	await expect(page.getByRole("button", { name: "Refresh" })).toBeFocused();
});

test("A refresh that succeeds after a failed one no longer says it failed", async ({
	page,
	github,
}) => {
	await open(page);
	github.search = () => 502;
	await refresh(page);
	await expect(page.getByText("Couldn’t refresh")).toBeVisible();

	github.search = () => {};
	await refresh(page);

	await expect(page.getByText("Couldn’t refresh")).toBeHidden();
});

test("A long reason for a failed refresh shows its first lines, so the header doesn’t push the queue far down", async ({
	page,
	github,
}) => {
	await page.setViewportSize({ width: 375, height: 800 });
	await open(page);

	github.search = answer => {
		answer.errors = [
			{ message: "Your token’s lifetime is too long for this organization. ".repeat(4) },
		];
	};
	await refresh(page);

	await expect(page.locator("#failure").getByRole("button", { name: "Show all" })).toBeVisible();
});

test("A failed refresh calls the time the last update, so it doesn’t read as if the refresh updated the rows", async ({
	page,
	github,
}) => {
	await open(page);

	github.search = () => 502;
	await refresh(page);

	await expect(page.getByText("Last updated at")).toBeVisible();
});

test("A failed reload of a view whose first load didn’t finish shows the form, not the time of another view", async ({
	page,
	github,
}) => {
	await open(page);
	await unfold(page);
	// The author view’s search answers, but its details never come
	github.details = () => new Promise(() => {});
	await page.getByRole("link", { name: "Author", exact: true }).click();
	await expect(page.locator("#counter")).toBeVisible();

	github.search = () => 502;
	await filter(page).press("Enter");

	await expect(page.locator("#repo-form .notice")).toBeVisible();
});

test("Rows of another view don’t show the time of the view before while their details load", async ({
	page,
	github,
}) => {
	await open(page);
	await expect(page.locator("#updated time")).not.toBeEmpty();
	// The author view’s search answers, but its details never come
	github.details = () => new Promise(() => {});
	await page.getByRole("link", { name: "Author", exact: true }).click();
	await expect(page.locator("#counter")).toBeVisible();

	await expect(page.locator("#updated time")).toBeEmpty();
});

test("A failed refresh after one that showed the form hides the form, whose reason no longer holds", async ({
	page,
	github,
}) => {
	await open(page);
	github.search = answer => {
		answer.errors = [{ message: "Could not resolve to a Repository with the name 'foo/bar'." }];
	};
	await refresh(page);
	await expect(page.locator("#repo-form .notice")).toBeVisible();

	github.search = () => 502;
	await refresh(page);
	await expect(page.getByText("Couldn’t refresh")).toBeVisible();

	await expect(page.locator("#repo-form")).toBeHidden();
});

test("A failed refresh of an empty queue doesn’t leave a screen reader hearing that it still loads", async ({
	page,
	github,
}) => {
	github.search = none;
	await page.goto("/?repo=foo/bar");
	await expect(page.locator("#empty")).toBeVisible();

	github.search = () => 502;
	await refresh(page);
	await expect(page.getByText("Couldn’t refresh")).toBeVisible();

	await expect(page.locator("#status")).not.toHaveText("Loading pull requests…");
});

test("A retry after a failed refresh keeps the queue in place while it runs, instead of moving it up and back", async ({
	page,
	github,
}) => {
	await open(page);
	github.search = () => 502;
	await refresh(page);
	await expect(page.getByText("Couldn’t refresh")).toBeVisible();

	let strip = page.locator("#summary");
	let { y } = await strip.boundingBox();

	let { promise, resolve } = Promise.withResolvers();
	github.search = () => promise;
	await refresh(page);
	await expect(page.locator("progress")).toBeVisible();

	expect((await strip.boundingBox()).y).toBe(y);
	resolve(502);
});

test("A refresh marks the PRs it finds that the last load didn’t, and the rows that changed", async ({
	page,
	github,
}) => {
	await open(page);

	github.search = answer => {
		answer.data.search.nodes[1].title = "A pull request retitled B";
		addG(answer);
	};
	await refresh(page);
	await loaded(page);

	await expect(page.locator("#queue tbody small:has(mark:not([hidden]))")).toHaveText([
		"#66 by ghost changed",
		"#71 by ghost new",
	]);
	await expect(page.locator("#summary .delta .up")).toHaveText("+1");
	await expect(page.locator("#updated .changes")).toContainText("1 new");
});

test("A step back to the view on screen before another view’s search answers still marks what changed", async ({
	page,
	github,
}) => {
	await open(page);
	github.search = () => new Promise(() => {});
	await page.getByRole("link", { name: "Author", exact: true }).click();

	github.search = answer => {
		answer.data.search.nodes.pop();
	};
	await page.goBack();

	await expect(page.locator("#summary .delta .down")).toHaveText("−1");
});

test("A refresh that finds nothing new marks nothing, even after one that marked rows", async ({
	page,
	github,
}) => {
	await open(page);
	github.search = answer => {
		answer.data.search.nodes[1].title = "A pull request retitled B";
		addG(answer);
	};
	await refresh(page);
	await loaded(page);

	await refresh(page);
	await expect(page.locator("#updated .changes")).toHaveText("No changes");

	await expect(page.locator("#queue tbody mark:not([hidden])")).toHaveCount(0);
});

test("A merge of the base branch after a re-request doesn’t mark “No changes” as changed, since only its tooltip differs", async ({
	page,
	github,
}) => {
	let review = {
		submittedAt: "2026-11-01T12:00:00Z",
		author: { login: "DmitrySharabin" },
		commit: { oid: "L" },
	};
	detail(github, {
		A: { commits: { totalCount: 1, nodes: [commit("L")] }, reviews: { nodes: [review] } },
	});
	await open(page);

	github.search = changeA;
	detail(github, {
		A: {
			commits: { totalCount: 2, nodes: [commit("L"), commit("M", 2)] },
			reviews: { nodes: [review] },
		},
	});
	await refresh(page);
	await loaded(page);

	await expect(page.locator("#queue tbody mark:not([hidden])")).toHaveCount(0);
});

test("A dismissed review of the user’s doesn’t mark the count of iterations, since a past review is not new since the last one", async ({
	page,
	github,
}) => {
	let request = {
		createdAt: "2026-11-02T12:00:00Z",
		requestedReviewer: { login: "DmitrySharabin" },
	};
	let review = state => ({
		state,
		url: "https://github.com/foo/bar/pull/1#review",
		submittedAt: "2026-11-01T12:00:00Z",
		author: { login: "DmitrySharabin" },
		commit: { oid: "L" },
	});
	let answer = state => ({
		timelineItems: { nodes: [request] },
		reviewRequests: { nodes: [{ requestedReviewer: { login: "DmitrySharabin" } }] },
		reviews: { nodes: [review(state)] },
	});
	detail(github, { A: answer("APPROVED") });
	await open(page);

	github.search = changeA;
	detail(github, { A: answer("DISMISSED") });
	await refresh(page);
	await loaded(page);

	await expect(page.locator("#queue tbody mark:not([hidden])")).toHaveCount(0);
});

test("A refresh keeps showing the labels the user showed", async ({ page, github }) => {
	label(github, { A: [..."1234567"].map(n => `label ${n}`) });
	await open(page);
	await page.getByRole("button", { name: "+2 more labels" }).click();

	await refresh(page);
	await loaded(page);

	await expect(page.getByRole("link", { name: "Filter by label label 7" })).toBeVisible();
});

test("A click on a link in a marked row removes its mark, since the user has seen what changed", async ({
	page,
	context,
	github,
}) => {
	await open(page);
	github.search = addG;
	await refresh(page);
	await expect(page.locator("#queue tbody mark:not([hidden])")).toHaveText(["new"]);

	// The PR opens in a new tab
	await context.route("https://github.com/foo/**", route => route.fulfill({ body: "" }));
	await page.getByRole("link", { name: "A pull request titled G" }).click();

	await expect(page.locator("#queue tbody mark:not([hidden])")).toHaveCount(0);
});

test("A refresh whose details fail still marks the PRs its search found", async ({
	page,
	github,
}) => {
	await open(page);

	github.search = addG;
	github.details = () => 502;
	await refresh(page);
	await expect(page.getByText("Couldn’t refresh")).toBeVisible();

	await expect(page.locator("#queue tbody small:has(mark:not([hidden]))")).toHaveText([
		"#71 by ghost new",
	]);
	await expect(page.locator("#summary .delta .up")).toHaveText("+1");
	// As a screen reader hears it, before the reason
	await expect(page.locator("#updated .changes")).toContainText("1 new");
});

test("A refresh after one whose details failed doesn’t mark the PRs that one showed as new again", async ({
	page,
	github,
}) => {
	await open(page);
	github.search = addG;
	github.details = () => 502;
	await refresh(page);
	await expect(page.getByText("Couldn’t refresh")).toBeVisible();

	github.details = () => {};
	await refresh(page);
	await expect(page.getByText("Couldn’t refresh")).toBeHidden();
	await loaded(page);

	await expect(page.locator("#queue tbody mark:not([hidden])")).toHaveCount(0);
});

test("A refresh whose details fail shows the rows it rechecked as they were, not dimmed as if still loading", async ({
	page,
	github,
}) => {
	await open(page);

	github.search = changeA;
	github.details = () => 502;
	await refresh(page);
	await expect(page.getByText("Couldn’t refresh")).toBeVisible();

	await expect(page.locator("#queue tr.stale")).toHaveCount(0);
});

test("A refresh marks a row whose other reviewer approved, though avatars are all that cell shows", async ({
	page,
	github,
}) => {
	let reviewer = { login: "user", avatarUrl: "https://github.com/user.png" };
	github.details = answer => {
		let pr = answer.data.nodes.find(node => node?.id === "A");
		if (pr) {
			pr.reviewRequests.nodes = [{ requestedReviewer: reviewer }];
		}
	};
	await open(page);

	github.search = changeA;
	github.details = answer => {
		let pr = answer.data.nodes.find(node => node?.id === "A");
		if (pr) {
			pr.latestReviews.nodes = [
				{
					state: "APPROVED",
					url: "https://github.com/foo/bar/pull/65#review",
					author: reviewer,
				},
			];
		}
	};
	await refresh(page);
	await loaded(page);

	await expect(page.locator("#queue tbody small:has(mark:not([hidden]))")).toHaveText([
		"#65 by ghost changed",
	]);
});

test("A refresh keeps the sort of its own tab, though another tab saved a different one", async ({
	page,
}) => {
	await page.goto("/?repo=foo/bar");
	await page.getByRole("button", { name: "Iterations" }).click();
	await loaded(page);

	await page.evaluate(() =>
		localStorage.setItem(
			"review-queue:sort",
			JSON.stringify({ column: "diff", direction: "descending" }),
		));
	await refresh(page);
	await loaded(page);

	await expect(page.locator("#queue th[aria-sort]")).toHaveText("Iterations");
});

test("A switch to the author and back keeps the reviewer sort of its own tab, though another tab saved a different one", async ({
	page,
}) => {
	await page.goto("/?repo=foo/bar");
	await page.getByRole("button", { name: "Iterations" }).click();
	await loaded(page);

	await page.evaluate(() =>
		localStorage.setItem(
			"review-queue:sort",
			JSON.stringify({ column: "diff", direction: "descending" }),
		));
	await page.getByRole("link", { name: "Author", exact: true }).click();
	await expect(page.locator("#queue th[aria-sort]")).toHaveText("Next step");
	await page.getByRole("link", { name: "Reviewer" }).click();
	await loaded(page);

	await expect(page.locator("#queue th[aria-sort]")).toHaveText("Iterations");
});

test("One label past the shown ones is offered in the singular", async ({ page, github }) => {
	label(github, { A: [..."123456"].map(n => `label ${n}`) });
	await page.goto("/?repo=foo/bar");

	await expect(page.getByRole("button", { name: "+1 more label", exact: true })).toBeVisible();
});

test("A label has its color from GitHub, and its description in the tooltip", async ({
	page,
	github,
}) => {
	label(github, {
		A: [{ name: "docs", color: "0075ca", description: "Improvements to the docs" }],
	});
	await page.goto("/?repo=foo/bar");

	let link = page.getByRole("link", { name: "Filter by label docs" });
	await expect(link).toHaveCSS("background-color", "rgb(0, 117, 202)");
	await expect(link).toHaveAttribute("title", "Improvements to the docs");
});

test("A label links to the queue with it in place of the filter’s other labels", async ({
	page,
	github,
}) => {
	label(github, { A: ["bug"] });
	await page.goto("/?repo=foo/bar&filter=label:docs -label:wip");

	await expect(page.getByRole("link", { name: "Filter by label bug" })).toHaveAttribute(
		"href",
		`?${new URLSearchParams({ repo: "foo/bar", filter: '-label:wip label:"bug"' })}`,
	);
});

test("A label’s link replaces a label of several words whole, quotes and all", async ({
	page,
	github,
}) => {
	label(github, { A: ["bug"] });
	await page.goto(`/?repo=foo/bar&filter=${encodeURIComponent('label:"foo bar" -label:wip')}`);

	await expect(page.getByRole("link", { name: "Filter by label bug" })).toHaveAttribute(
		"href",
		`?${new URLSearchParams({ repo: "foo/bar", filter: '-label:wip label:"bug"' })}`,
	);
});

test.describe("A failed refresh says why", () => {
	test.beforeEach(async ({ page }) => {
		await open(page);
	});

	test("A rate limit says to wait", async ({ page }) => {
		await page.route("https://api.github.com/graphql", route =>
			route.fulfill({
				status: 403,
				json: { message: "API rate limit exceeded for user ID 1" },
			}));
		await refresh(page);

		await expect(page.locator("#failure")).toContainText(
			"GitHub is getting too many requests from this page. Wait a few minutes, then try again.",
		);
	});

	test("A defect in the page’s own code says that the page failed, not GitHub", async ({
		page,
	}) => {
		// As in a browser older than the README names, which lacks the method
		await page.evaluate(() => delete Map.prototype.getOrInsert);
		await refresh(page);

		await expect(page.locator("#failure")).toContainText("Something went wrong on this page.");
	});

	test("A connection that drops while an answer arrives reads as a slow GitHub, not as a defect of the page", async ({
		page,
	}) => {
		// The answer’s headers arrive, then its body fails, as when the laptop sleeps. The browser throws a TypeError for it
		await page.evaluate(() => {
			let body = new ReadableStream({
				start: controller => controller.error(new TypeError("Failed to fetch")),
			});
			window.fetch = async () => new Response(body);
		});
		await refresh(page);

		await expect(page.locator("#failure")).toContainText("GitHub took too long to respond.");
	});

	test("A lost connection says the user is offline", async ({ page, context }) => {
		// The faked GitHub still answers offline, so its request fails as a dropped connection does
		await page.route("https://api.github.com/graphql", route =>
			route.abort("internetdisconnected"));
		await context.setOffline(true);
		await refresh(page);

		await expect(page.locator("#failure")).toContainText("You’re offline.");
	});

	test("A token GitHub no longer accepts says to sign in again", async ({ page, github }) => {
		github.search = () => 401;
		await refresh(page);

		await expect(page.locator("#failure")).toContainText("Your GitHub session has expired.");
	});
});

test("Refresh during a load waits for it, and doesn’t start another", async ({ page, github }) => {
	let { promise, resolve } = Promise.withResolvers();
	github.search = () => promise;
	await page.goto("/?repo=foo/bar");
	await expect.poll(() => github.searches).toBe(1);

	// aria-disabled, so Playwright would wait for it to be enabled. A click still reaches it
	await page.getByRole("button", { name: "Refresh" }).click({ force: true });
	resolve();
	await loaded(page);

	expect(github.searches).toBe(1);
});

/** Whether the page reloads within a second, e.g. after a refresh. */
function reloads (page) {
	return page.waitForEvent("load", { timeout: 1000 }).then(
		() => true,
		() => false,
	);
}

test("A refresh after a deploy reloads the page, so a tab open for days gets the new version", async ({
	page,
	github,
}) => {
	let version = "c48a41e";
	await page.route("/version.txt", route => route.fulfill({ body: version }));
	await open(page);

	version = "30cdd40";
	// The refresh’s own search never answers, so only the reload’s search can show G
	let held = true;
	github.search = answer => {
		if (held) {
			held = false;
			return new Promise(() => {});
		}
		addG(answer);
	};
	let reloaded = reloads(page);
	await refresh(page);
	expect(await reloaded).toBe(true);
	await loaded(page);

	// The reload marks what the refresh would have marked
	await expect(page.locator("#queue tbody small:has(mark:not([hidden]))")).toHaveText([
		"#71 by ghost new",
	]);
});

test("A refresh whose load ends before the version answers keeps the page and its marks", async ({
	page,
	github,
}) => {
	let version = Promise.resolve("c48a41e");
	await page.route("/version.txt", async route => route.fulfill({ body: await version }));
	await open(page);

	let { promise, resolve } = Promise.withResolvers();
	version = promise;
	github.search = addG;
	await refresh(page);
	await loaded(page);
	let reloaded = reloads(page);
	resolve("30cdd40");

	expect(await reloaded).toBe(false);
	await expect(page.locator("#queue tbody small:has(mark:not([hidden]))")).toHaveText([
		"#71 by ghost new",
	]);
});

// Without a new version the page stays. Offline, a reload would show the browser’s error page in place of the queue
for (let [answer, reply] of [
	["the same version", route => route.fulfill({ body: "c48a41e" })],
	["no version file", route => route.fulfill({ status: 404, body: "Not Found" })],
	["no answer from the server", route => route.abort()],
]) {
	test(`A refresh that gets ${answer} loads the queue again in the same page`, async ({
		page,
		github,
	}) => {
		await page.route("/version.txt", route => route.fulfill({ body: "c48a41e" }));
		await open(page);
		// The route added last answers first
		await page.route("/version.txt", reply);

		let reloaded = reloads(page);
		await refresh(page);

		expect(await reloaded).toBe(false);
		expect(github.searches).toBe(2);
	});
}

test("A load with another filter marks nothing, as the PRs it finds aren’t new", async ({
	page,
	github,
}) => {
	await open(page);
	await unfold(page);

	github.search = answer => {
		answer.data.search.nodes.pop();
	};
	await filterBy(page, "is:draft");
	await expect(page.locator("#summary .count")).toHaveText("5");
	await loaded(page);

	await expect(page.locator("#summary .delta .down")).toHaveText("");
});
