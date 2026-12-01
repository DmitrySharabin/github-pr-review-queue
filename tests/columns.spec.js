import {
	test,
	expect,
	commit,
	detail,
	filter,
	filterBy,
	loaded,
	numbers,
	open,
	refresh,
	row,
	unfold,
} from "./github.js";

/** The last commits of a PR, of `totalCount` in all, e.g. `commits(["N"], 101)`. */
function commits (ids, totalCount = ids.length) {
	// Not `map(commit)`, which would pass the index as the parents
	return { totalCount, nodes: ids.map(id => commit(id)) };
}

/**
 * The user’s review of the commit `oid`, or of one GitHub no longer has, which it answers as `null`.
 * A review at another time, or that says something else, e.g. `{ state: "APPROVED", submittedAt: "2026-10-02T12:00:00Z" }`, links to its own anchor.
 */
function review (oid, { state = "COMMENTED", submittedAt = "2026-11-01T12:00:00Z" } = {}) {
	return {
		state,
		url: `https://github.com/foo/bar/pull/1#review-${submittedAt}`,
		submittedAt,
		author: { login: "DmitrySharabin" },
		commit: oid ? { oid } : null,
	};
}

/** A request to the user to review a PR, made at `createdAt`. */
function request (createdAt) {
	return { createdAt, requestedReviewer: { login: "DmitrySharabin" } };
}

/**
 * A PR’s details where the user was asked to review it again an hour after each of these reviews, e.g. `[{ state: "APPROVED" }]`, the first a day apart in October.
 * The first request came an hour before the first review, and the last is still pending.
 */
function iterated (reviews) {
	let at = (i, hours = 0) => new Date(Date.UTC(2026, 9, i + 1, 12 + hours)).toISOString();
	return {
		timelineItems: {
			nodes: [request(at(0, -1)), ...reviews.map((_, i) => request(at(i, 1)))],
		},
		reviewRequests: { nodes: [{ requestedReviewer: { login: "DmitrySharabin" } }] },
		reviews: {
			nodes: reviews.map((options, i) => review("L", { submittedAt: at(i), ...options })),
		},
	};
}

/** A conversation the first of these comments starts, each a login or `null` and when it was published, e.g. `thread(["DmitrySharabin", at], ["other-user", later])`. */
function thread (...comments) {
	return {
		comments: {
			// A deleted account, `null`, has no author
			nodes: comments.map(([login, publishedAt]) => ({
				author: login && { login },
				publishedAt,
			})),
		},
	};
}

/** The colors a diffstat paints, e.g. `adnnn` for one added square, one deleted and three neutral. */
async function squares (diffstat) {
	let png = (await diffstat.screenshot()).toString("base64");

	return diffstat.page().evaluate(async png => {
		let image = await createImageBitmap(
			await (await fetch(`data:image/png;base64,${png}`)).blob(),
		);
		let context = new OffscreenCanvas(image.width, image.height).getContext("2d");
		context.drawImage(image, 0, 0);

		return Array.from({ length: 5 }, (_, i) => {
			let [red, green] = context.getImageData(
				((i + 0.5) * image.width) / 5,
				image.height / 2,
				1,
				1,
			).data;
			return green - red > 40 ? "a" : red - green > 40 ? "d" : "n";
		}).join("");
	}, png);
}

test("The diffstat paints GitHub’s squares: one per line below five lines, then each share rounded down", async ({
	page,
	github,
}) => {
	detail(github, {
		A: { additions: 1, deletions: 1 },
		B: { additions: 3, deletions: 3 },
		// A share that comes out whole: 5 × 340 / 425 = 4
		C: { additions: 340, deletions: 85 },
	});
	await open(page);

	expect([
		await squares(row(page, "A").locator(".diff .diffstat")),
		await squares(row(page, "B").locator(".diff .diffstat")),
		await squares(row(page, "C").locator(".diff .diffstat")),
	]).toEqual(["adnnn", "aaddn", "aaaad"]);
});

test("A review of a commit the PR no longer has counts the whole PR, as after a force push", async ({
	page,
	github,
}) => {
	detail(github, {
		A: { commits: commits(["N"]), reviews: { nodes: [review("L")] } },
		// GitHub has no commit to answer. Over 100 commits, so the commit isn’t merely older than the last 100
		B: { commits: commits(["N"], 101), reviews: { nodes: [review(null)] } },
	});
	await page.goto("/?repo=foo/bar");

	await expect(row(page, "A").locator(".since-review .force-pushed")).toBeVisible();
	await expect(row(page, "B").locator(".since-review .force-pushed")).toBeVisible();
});

test("A review of a commit before the last 100 isn’t called a force push", async ({
	page,
	github,
}) => {
	detail(github, {
		A: {
			commits: commits(["N"], 101),
			reviews: { nodes: [review("L")] },
		},
	});
	await page.goto("/?repo=foo/bar");

	await expect(row(page, "A").locator(".since-review a")).toHaveAttribute(
		"title",
		"The reviewed commit isn’t among the last 100 commits, so this counts the whole pull request",
	);
	await expect(row(page, "A").locator(".since-review .force-pushed")).toBeHidden();
});

test("“No changes” since the review names why, so the reviewer knows what the author pushed", async ({
	page,
	github,
}) => {
	detail(github, {
		A: { commits: commits(["L"]), reviews: { nodes: [review("L")] } },
		B: {
			commits: { totalCount: 2, nodes: [commit("L"), commit("M", 2)] },
			reviews: { nodes: [review("L")] },
		},
		// N’s comparison lists no files, as after a commit and its revert
		C: { commits: commits(["L", "N"]), reviews: { nodes: [review("L")] } },
	});
	await page.goto("/?repo=foo/bar");

	for (let [id, title] of Object.entries({
		A: "No new commits since your last review",
		B: "Since your last review, only merges of the base branch were pushed. They bring in changes from other pull requests",
		C: "The commits since your last review change no lines in total, for example a change and its revert",
	})) {
		await expect(row(page, id).locator(".since-review")).toHaveAttribute("title", title);
	}
});

test("A comparison counts the PR’s changes since the review exactly, by the files GitHub lists", async ({
	page,
	github,
}) => {
	detail(github, {
		A: { commits: commits(["L", "N"]), reviews: { nodes: [review("L")] } },
	});
	github.compare = answer => {
		answer.files = [{ additions: 5, deletions: 1 }];
	};
	await page.goto("/?repo=foo/bar");

	// Not N’s own size, +780, which only estimates
	await expect(row(page, "A").locator(".since-review")).toContainText("+5 −1");
});

test("A comparison of 300 files, as many as GitHub lists, gives way to the sizes of the commits", async ({
	page,
	github,
}) => {
	detail(github, {
		A: { commits: commits(["L", "N"]), reviews: { nodes: [review("L")] } },
	});
	github.compare = answer => {
		answer.files = Array(300).fill({ additions: 1, deletions: 0 });
	};
	await page.goto("/?repo=foo/bar");

	// N’s own size
	await expect(row(page, "A").locator(".since-review")).toContainText("+780");
});

test("Each run of the author’s commits between merges compares on its own, so the base branch’s changes count nothing", async ({
	page,
	github,
}) => {
	// After the review of L, the author pushed N and P, merged the base branch in M, and pushed O
	detail(github, {
		A: {
			commits: {
				totalCount: 5,
				nodes: [commit("L"), commit("N"), commit("P"), commit("M", 2), commit("O")],
			},
			reviews: { nodes: [review("L")] },
		},
	});
	let lines = { "L...P": 5, "M...O": 3 };
	github.compare = (answer, range) => {
		answer.files = [{ additions: lines[range], deletions: 1 }];
	};
	await page.goto("/?repo=foo/bar");

	// Not the sum of N, P and O, +2,370, which counts a line again each time a commit rewrites it
	await expect(row(page, "A").locator(".since-review")).toHaveText("+8 −2", {
		useInnerText: true,
	});
});

/** Commits of a PR reviewed at L, with `count` runs of N after it, each after a merge */
function afterMerges (count) {
	let nodes = [commit("L")];
	for (let i = 0; i < count; i++) {
		nodes.push(commit(`M${i}`, 2), commit("N"));
	}
	return { commits: { totalCount: nodes.length, nodes }, reviews: { nodes: [review("L")] } };
}

test("Up to five runs each compare on their own", async ({ page, github }) => {
	detail(github, { A: afterMerges(5) });
	let compared = 0;
	github.compare = answer => {
		compared++;
		answer.files = [{ additions: 1, deletions: 0 }];
	};
	await page.goto("/?repo=foo/bar");

	await expect(row(page, "A").locator(".since-review")).toHaveText("+5 −0", {
		useInnerText: true,
	});
	expect(compared).toBe(5);
});

test("More runs than the limit add up the sizes of the commits, so a PR can’t send many comparisons", async ({
	page,
	github,
}) => {
	detail(github, { A: afterMerges(6) });
	let compared = 0;
	github.compare = () => {
		compared++;
	};
	await page.goto("/?repo=foo/bar");

	// N’s own size, six times
	await expect(row(page, "A").locator(".since-review")).toHaveText("+4,680 −12", {
		useInnerText: true,
	});
	expect(compared).toBe(0);
});

test("A comparison of 300 files in any run gives way to the sizes of the commits", async ({
	page,
	github,
}) => {
	detail(github, { A: afterMerges(2) });
	github.compare = (answer, range) => {
		answer.files = Array(range === "M1...N" ? 300 : 1).fill({ additions: 1, deletions: 0 });
	};
	await page.goto("/?repo=foo/bar");

	// N’s own size, twice
	await expect(row(page, "A").locator(".since-review")).toHaveText("+1,560 −4", {
		useInnerText: true,
	});
});

test("A refresh doesn’t compare 300 files again, since GitHub would list as many", async ({
	page,
	github,
}) => {
	detail(github, {
		A: { commits: commits(["L", "N"]), reviews: { nodes: [review("L")] } },
	});
	let compared = 0;
	github.compare = answer => {
		compared++;
		answer.files = Array(300).fill({ additions: 1, deletions: 0 });
	};
	await open(page);

	await refresh(page);
	await loaded(page);

	expect(compared).toBe(1);
});

test("A failed comparison adds up the sizes of the commits, and a refresh compares again", async ({
	page,
	github,
}) => {
	detail(github, {
		A: { commits: commits(["L", "N"]), reviews: { nodes: [review("L")] } },
	});
	github.compare = () => 500;
	await page.goto("/?repo=foo/bar");
	// N’s own size
	await expect(row(page, "A").locator(".since-review")).toContainText("+780 −2");
	await loaded(page);

	github.compare = answer => {
		answer.files = [{ additions: 5, deletions: 1 }];
	};
	await refresh(page);

	await expect(row(page, "A").locator(".since-review")).toContainText("+5 −1");
});

test("A PR asked only of the user’s team shows no count of rounds, since the team’s requests are unknown", async ({
	page,
	github,
}) => {
	// No pending request names the user on A, only someone else, so GitHub’s search found it through a team. B asks the user once
	detail(github, {
		A: { reviewRequests: { nodes: [{ requestedReviewer: { login: "other-user" } }] } },
		B: {
			timelineItems: { nodes: [request("2026-11-01T12:00:00Z")] },
			reviewRequests: { nodes: [{ requestedReviewer: { login: "DmitrySharabin" } }] },
		},
	});
	await page.goto("/?repo=foo/bar");

	await expect(row(page, "A").locator(".iterations")).toHaveText("—");
	await expect(row(page, "B").locator(".iterations")).toHaveText("0");
});

test("Each iteration lists the user’s last decision before it, newest first, with a link to that review", async ({
	page,
	github,
}) => {
	// Asked on Oct 1 with no review before, which adds no iteration. Then changes were requested, a reply in a thread followed, and a comment alone
	detail(github, {
		A: {
			timelineItems: {
				nodes: [
					request("2026-10-01T12:00:00Z"),
					request("2026-10-04T12:00:00Z"),
					request("2026-10-06T12:00:00Z"),
				],
			},
			reviewRequests: { nodes: [{ requestedReviewer: { login: "DmitrySharabin" } }] },
			reviews: {
				nodes: [
					review("L", {
						state: "CHANGES_REQUESTED",
						submittedAt: "2026-10-02T12:00:00Z",
					}),
					review("L", { submittedAt: "2026-10-03T12:00:00Z" }),
					review("L", { submittedAt: "2026-10-05T12:00:00Z" }),
				],
			},
		},
	});
	await page.goto("/?repo=foo/bar");

	await page.getByRole("button", { name: "2 iterations. Show your reviews" }).click();

	let history = row(page, "A").getByRole("list", { name: "Your reviews", exact: true });
	await expect(history.locator(".state")).toHaveText(["Commented", "Changes requested"]);
	// The decision of Oct 2, not the reply of Oct 3
	expect(
		// By class, since Firefox crashes on `evaluateAll()` over the list found by its role
		await row(page, "A")
			.locator(".history a")
			.evaluateAll(links => links.map(link => link.hash)),
	).toEqual(["#review-2026-10-05T12:00:00Z", "#review-2026-10-02T12:00:00Z"]);
});

test("Each iteration says what the user decided, whichever it was", async ({ page, github }) => {
	detail(github, {
		A: iterated([
			{ state: "APPROVED" },
			{ state: "DISMISSED" },
			{ state: "CHANGES_REQUESTED" },
		]),
	});
	await page.goto("/?repo=foo/bar");

	await page.getByRole("button", { name: "3 iterations. Show your reviews" }).click();

	// The text, and the badge the same state draws
	let items = row(page, "A").getByRole("listitem");
	expect(
		await items.evaluateAll(items =>
			items.map(item => [
				item.querySelector(".state").textContent,
				item.querySelector(".outcome").className,
			])),
	).toEqual([
		["Changes requested", "outcome changes-requested"],
		["Dismissed", "outcome dismissed"],
		["Approved", "outcome approved"],
	]);
});

test("Each iteration counts the conversations the user started in it, not their replies in others’ conversations", async ({
	page,
	github,
}) => {
	// Changes requested on Oct 1 and Oct 2, each asked again an hour later
	detail(github, {
		A: {
			...iterated([{ state: "CHANGES_REQUESTED" }, { state: "CHANGES_REQUESTED" }]),
			reviewThreads: {
				nodes: [
					thread(["DmitrySharabin", "2026-10-01T12:00:00Z"]),
					thread(["DmitrySharabin", "2026-10-01T12:00:00Z"]),
					thread(
						["other-user", "2026-10-01T12:00:00Z"],
						["DmitrySharabin", "2026-10-01T12:00:00Z"],
					),
					thread(["DmitrySharabin", "2026-10-02T12:00:00Z"]),
				],
			},
		},
	});
	await page.goto("/?repo=foo/bar");

	await page.getByRole("button", { name: "2 iterations. Show your reviews" }).click();

	await expect(row(page, "A").locator(".history li .comments")).toHaveText([
		"1 comment",
		"2 comments",
	]);
});

test("A reply counts only from the PR’s author before the user was asked again, so a past iteration doesn’t change later", async ({
	page,
	github,
}) => {
	// Changes requested at noon, asked again at 13:00
	detail(github, {
		A: {
			author: { login: "other-user" },
			...iterated([{ state: "CHANGES_REQUESTED" }]),
			reviewThreads: {
				nodes: [
					thread(
						["DmitrySharabin", "2026-10-01T12:00:00Z"],
						["other-user", "2026-10-01T12:30:00Z"],
					),
					thread(
						["DmitrySharabin", "2026-10-01T12:00:00Z"],
						["third-user", "2026-10-01T12:30:00Z"],
					),
					thread(
						["DmitrySharabin", "2026-10-01T12:00:00Z"],
						["other-user", "2026-10-01T14:00:00Z"],
					),
				],
			},
		},
	});
	await page.goto("/?repo=foo/bar");

	await page.getByRole("button", { name: "1 iteration. Show your reviews" }).click();

	await expect(row(page, "A").locator(".history li .replied")).toHaveText(["1 reply"]);
});

test("A conversation counts in the iteration the user started it in, however late the author replies", async ({
	page,
	github,
}) => {
	// Changes requested on Oct 1 and Oct 2, each asked again an hour later. The author replies to the first only on Oct 2
	detail(github, {
		A: {
			author: { login: "other-user" },
			...iterated([{ state: "CHANGES_REQUESTED" }, { state: "CHANGES_REQUESTED" }]),
			reviewThreads: {
				nodes: [
					thread(
						["DmitrySharabin", "2026-10-01T12:00:00Z"],
						["other-user", "2026-10-02T12:00:00Z"],
					),
				],
			},
		},
	});
	await page.goto("/?repo=foo/bar");

	await page.getByRole("button", { name: "2 iterations. Show your reviews" }).click();

	await expect(row(page, "A").locator(".history li :is(.comments, .replied)")).toHaveText([
		"",
		"",
		"1 comment",
		"0 replies",
	]);
});

test("Comments of deleted accounts neither count nor reply", async ({ page, github }) => {
	detail(github, {
		A: {
			author: { login: "other-user" },
			...iterated([{ state: "CHANGES_REQUESTED" }]),
			reviewThreads: {
				nodes: [
					thread([null, "2026-10-01T12:00:00Z"]),
					thread(
						["DmitrySharabin", "2026-10-01T12:00:00Z"],
						[null, "2026-10-01T12:30:00Z"],
					),
				],
			},
		},
	});
	await page.goto("/?repo=foo/bar");

	await page.getByRole("button", { name: "1 iteration. Show your reviews" }).click();

	await expect(row(page, "A").locator(".history li :is(.comments, .replied)")).toHaveText([
		"1 comment",
		"0 replies",
	]);
});

test("A reviewer’s details ask for the conversations the counts come from", async ({
	page,
	github,
}) => {
	await page.goto("/?repo=foo/bar");
	await loaded(page);

	expect(github.queries.some(query => query.includes("reviewThreads"))).toBe(true);
});

test("Iterations count from the oldest, so the newest, on top, has the number on the button", async ({
	page,
	github,
}) => {
	detail(github, { A: iterated([{}, {}]) });
	await page.goto("/?repo=foo/bar");

	await page.getByRole("button", { name: "2 iterations. Show your reviews" }).click();

	await expect(row(page, "A").locator(".history .iteration")).toHaveText([
		"Iteration 2",
		"Iteration 1",
	]);
});

test("Once a review is of an earlier year, every date shows its year, so the years line up", async ({
	page,
	github,
}) => {
	let thisYear = new Date().getFullYear();
	detail(github, {
		A: {
			timelineItems: {
				nodes: [
					request(`${thisYear - 1}-10-01T12:00:00Z`),
					request(`${thisYear - 1}-10-03T12:00:00Z`),
					request(`${thisYear}-01-03T12:00:00Z`),
				],
			},
			reviewRequests: { nodes: [{ requestedReviewer: { login: "DmitrySharabin" } }] },
			reviews: {
				nodes: [
					review("L", { submittedAt: `${thisYear - 1}-10-02T12:00:00Z` }),
					review("L", { submittedAt: `${thisYear}-01-02T12:00:00Z` }),
				],
			},
		},
	});
	await page.goto("/?repo=foo/bar");

	await page.getByRole("button", { name: "2 iterations. Show your reviews" }).click();

	await expect(row(page, "A").locator(".history time")).toHaveText([
		`Jan 2, ${thisYear}`,
		`Oct 2, ${thisYear - 1}`,
	]);
});

test("Reviews all of this year show their dates without the year", async ({ page, github }) => {
	let thisYear = new Date().getFullYear();
	detail(github, {
		A: {
			timelineItems: {
				nodes: [
					request(`${thisYear}-01-01T12:00:00Z`),
					request(`${thisYear}-01-03T12:00:00Z`),
				],
			},
			reviewRequests: { nodes: [{ requestedReviewer: { login: "DmitrySharabin" } }] },
			reviews: { nodes: [review("L", { submittedAt: `${thisYear}-01-02T12:00:00Z` })] },
		},
	});
	await page.goto("/?repo=foo/bar");

	await page.getByRole("button", { name: "1 iteration. Show your reviews" }).click();

	await expect(row(page, "A").locator(".history time")).toHaveText(["Jan 2"]);
});

test("A sort by Iterations puts the PR asked again most often first", async ({ page, github }) => {
	detail(github, { A: iterated([{}]), B: iterated([{}, {}]) });
	await page.goto("/?repo=foo/bar");
	await loaded(page);

	await page.getByRole("button", { name: "Iterations", exact: true }).click();

	expect((await numbers(page).allTextContents()).slice(0, 2)).toEqual(["#66", "#65"]);
});

test("Tab past the last review closes the list, as it closes the menus", async ({
	page,
	github,
	browserName,
}) => {
	test.skip(browserName === "webkit", "WebKit’s Tab skips links, as Safari’s does by default");
	detail(github, { A: iterated([{}]) });
	await page.goto("/?repo=foo/bar");
	let button = page.getByRole("button", { name: "1 iteration. Show your reviews" });
	await button.focus();
	await page.keyboard.press("Enter");
	let history = row(page, "A").getByRole("list", { name: "Your reviews", exact: true });
	await expect(history).toBeVisible();

	// To the one review, then past it
	await page.keyboard.press("Tab");
	await page.keyboard.press("Tab");

	await expect(history).toBeHidden();
});

test("On a phone, where the list covers its count, it names its PR and closes with ✕", async ({
	page,
	github,
}) => {
	detail(github, { A: iterated([{}]) });
	await page.setViewportSize({ width: 375, height: 812 });
	await page.goto("/?repo=foo/bar");
	await page.getByRole("button", { name: "1 iteration. Show your reviews" }).click();
	let history = page.getByRole("list", { name: "Your reviews of PR #65" });
	await expect(history).toBeVisible();

	await page.getByRole("button", { name: "Close" }).click();

	await expect(history).toBeHidden();
});

test("A review after the user’s request still counts when the next request came through a team", async ({
	page,
	github,
}) => {
	// The user was asked on Oct 30 and reviewed L on Nov 1. No request names the user now
	detail(github, {
		A: {
			timelineItems: { nodes: [request("2026-10-30T12:00:00Z")] },
			commits: commits(["L", "N"]),
			reviews: { nodes: [review("L")] },
		},
	});
	github.compare = answer => {
		answer.files = [{ additions: 5, deletions: 1 }];
	};
	await page.goto("/?repo=foo/bar");

	await expect(row(page, "A").locator(".since-review")).toContainText("+5 −1");
	// The answered request isn’t what the PR waits on
	await expect(row(page, "A").locator("time")).toHaveText("—");
});

test.describe("Exclude from changes", () => {
	/** A PR’s changed files, as its details list them, e.g. `files({ "src/a.js": 10 })` for +10 −0. */
	function files (lines, totalCount = Object.keys(lines).length) {
		return {
			files: {
				totalCount,
				nodes: Object.entries(lines).map(([path, additions]) => ({
					path,
					additions,
					deletions: 0,
				})),
			},
		};
	}

	test("A PR’s cell counts the files the pattern doesn’t match, with every file’s total under them", async ({
		page,
		github,
	}) => {
		detail(github, { A: files({ "src/a.js": 10, "test/a.test.js": 500 }) });
		await page.goto("/?repo=foo/bar&exclude=test");

		// As a screen reader hears the cell, which says which line leaves the excluded files out
		await expect(row(page, "A").locator(".diff")).toHaveAccessibleName(
			"+10 −0 without excluded files +510 −0 total",
		);
	});

	test("The lines left to review sort the column, not the total", async ({ page, github }) => {
		// A is mostly tests, B has more code to read
		detail(github, {
			A: files({ "src/a.js": 10, "test/a.test.js": 500 }),
			B: files({ "src/b.js": 300 }),
		});
		await open(page, "/?repo=foo/bar&exclude=test");

		await page.getByRole("button", { name: "Changes", exact: true }).click();

		// C–F have no files, so they count every line and sort apart
		await expect(numbers(page).filter({ hasText: /#6[56]/ })).toHaveText(["#66", "#65"]);
	});

	test("Without a pattern, the details don’t ask for files, which slow them down", async ({
		page,
		github,
	}) => {
		await open(page);

		expect(github.queries.some(query => query.includes("files("))).toBe(false);
	});

	test("A comparison counts the changes since the review apart from the excluded files", async ({
		page,
		github,
	}) => {
		detail(github, {
			A: { commits: commits(["L", "N"]), reviews: { nodes: [review("L")] } },
		});
		github.compare = answer => {
			answer.files = [
				{ filename: "src/a.js", additions: 5, deletions: 1 },
				{ filename: "deps.lock", additions: 900, deletions: 40 },
			];
		};
		await page.goto(`/?repo=foo/bar&exclude=${encodeURIComponent("lock")}`);

		let cell = row(page, "A").locator(".since-review");
		await expect(cell.locator("a")).toHaveAccessibleName("+5 −1 without excluded files");
		await expect(cell.locator(".total")).toHaveText("+905 −41");
	});

	test("A sum of commits stands in with its total, since commits don’t list their files", async ({
		page,
		github,
	}) => {
		detail(github, {
			A: { commits: commits(["L", "N"]), reviews: { nodes: [review("L")] } },
		});
		github.compare = () => 500;
		await page.goto("/?repo=foo/bar&exclude=test");

		// N’s own size, with no word after it, which would break the column’s run of figures
		let cell = row(page, "A").locator(".since-review");
		await expect(cell.locator("a")).toHaveAccessibleName("+780 −2 with excluded files");
		await expect(cell.locator("small")).toBeHidden();
		await expect(cell.locator("a")).toHaveAttribute(
			"title",
			"This adds up the sizes of the commits since the review, so it counts excluded files too",
		);
		// Gray, as other counts that stand in for the one the column means
		await expect(cell.locator("a .added")).toHaveCSS("filter", "grayscale(1)");
	});

	test("An unreviewed PR of over 3000 files says both why it counts the whole PR and that it counts excluded files", async ({
		page,
		github,
	}) => {
		detail(github, { A: files({ "src/a.js": 10, "test/a.test.js": 500 }, 3001) });
		await page.goto("/?repo=foo/bar&exclude=test");

		await expect(row(page, "A").locator(".since-review a")).toHaveAttribute(
			"title",
			"Not reviewed yet, so this counts the whole pull request. GitHub lists at most 3,000 files of a pull request, so this counts excluded files too",
		);
	});

	test("Another pattern counts the files anew", async ({ page, github }) => {
		detail(github, { A: files({ "src/a.js": 10, "test/a.test.js": 500 }) });
		await page.goto("/?repo=foo/bar&exclude=test");
		await unfold(page);
		await expect(row(page, "A").locator(".diff a .added")).toHaveText("+10");

		await page.getByRole("button", { name: /^Display/ }).click();
		await page.getByRole("textbox", { name: "Exclude from changes" }).fill("src");
		await page.locator("#display").getByRole("button", { name: "Apply" }).click();

		// Now the tests are what is left to read
		await expect(row(page, "A").locator(".diff a .added")).toHaveText("+500");
	});

	test("A PR of over 100 files lists the rest of them, so its count leaves the excluded ones out", async ({
		page,
		github,
	}) => {
		// The details hold the first of its 101 files only. The excluded one is the 101st, on the second page
		detail(github, { A: files({ "src/a.js": 10 }, 101) });
		github.files = (answer, number, page) => {
			if (number === 65 && page === 1) {
				answer.push(
					{ filename: "src/a.js", additions: 10, deletions: 0 },
					...Array.from({ length: 99 }, (_, i) => ({
						filename: `src/${i}.js`,
						additions: 0,
						deletions: 0,
					})),
				);
			}
			if (number === 65 && page === 2) {
				answer.push({ filename: "test/a.test.js", additions: 500, deletions: 0 });
			}
		};
		await page.goto("/?repo=foo/bar&exclude=test");

		let cell = row(page, "A").locator(".diff");
		await expect(cell.locator("a")).toHaveAccessibleName("+10 −0 without excluded files");
		await expect(cell.locator(".total")).toHaveText("+510 −0");
	});

	test("A PR whose files GitHub fails to list counts all of them", async ({ page, github }) => {
		detail(github, { A: files({ "src/a.js": 10 }, 101) });
		github.files = () => 500;
		await page.goto("/?repo=foo/bar&exclude=test");

		let cell = row(page, "A").locator(".diff");
		await expect(cell.locator("a")).toHaveAttribute(
			"title",
			"GitHub didn’t send the list of files, so this counts excluded files too",
		);
	});

	test("A refresh lists the files again that GitHub failed to list, though the PR didn’t change", async ({
		page,
		github,
	}) => {
		detail(github, { A: files({ "src/a.js": 10 }, 2) });
		github.files = () => 500;
		await open(page, "/?repo=foo/bar&exclude=test");

		github.files = answer => {
			answer.push(
				{ filename: "src/a.js", additions: 10, deletions: 0 },
				{ filename: "test/a.test.js", additions: 500, deletions: 0 },
			);
		};
		await refresh(page);

		await expect(row(page, "A").locator(".diff a")).toHaveAccessibleName(
			"+10 −0 without excluded files",
		);
	});

	test("A PR of over 3000 files stands in with its total, since GitHub lists no more of them", async ({
		page,
		github,
	}) => {
		detail(github, { A: files({ "src/a.js": 10, "test/a.test.js": 500 }, 3001) });
		let listed = false;
		github.files = () => {
			listed = true;
		};
		await page.goto("/?repo=foo/bar&exclude=test");

		// The PR’s own count of every file
		let cell = row(page, "A").locator(".diff");
		await expect(cell.locator("a")).toHaveAccessibleName("+650 −2 with excluded files");
		await expect(cell.locator("small")).toBeHidden();
		await expect(cell.locator("a")).toHaveAttribute(
			"title",
			"GitHub lists at most 3,000 files of a pull request, so this counts excluded files too",
		);
		// 31 pages would list only the first 3000 files, which split nothing
		expect(listed).toBe(false);
	});

	test("A size with no total keeps its figures level with the other size’s in the row", async ({
		page,
		github,
	}) => {
		// A splits its whole PR, while its sum of commits since the review can’t split
		detail(github, {
			A: {
				...files({ "src/a.js": 10, "test/a.test.js": 500 }),
				commits: commits(["L", "N"]),
				reviews: { nodes: [review("L")] },
			},
		});
		github.compare = () => 500;
		await page.goto("/?repo=foo/bar&exclude=test");
		await expect(row(page, "A").locator(".diff .total")).toBeVisible();
		await expect(row(page, "A").locator(".since-review")).toContainText("+780");

		let [diff, since] = await Promise.all(
			[".diff a", ".since-review a"].map(link => row(page, "A").locator(link).boundingBox()),
		);
		expect(since.y).toBeCloseTo(diff.y, 0);
		// The line kept for the word shows nothing, and a screen reader skips it
		await expect(row(page, "A").locator(".since-review small")).toBeHidden();
	});

	test("A pattern that isn’t a regular expression stops Apply", async ({ page }) => {
		await page.goto("/?repo=foo/bar");
		await unfold(page);
		await page.getByRole("button", { name: /^Display/ }).click();
		let field = page.getByRole("textbox", { name: "Exclude from changes" });
		await field.fill("test(");
		// The browser fires `invalid` when it stops a form, and shows the field’s message
		let stopped = field.evaluate(
			input =>
				new Promise(resolve =>
					input.addEventListener("invalid", () => resolve(input.validationMessage))),
		);

		await page.locator("#display").getByRole("button", { name: "Apply" }).click();

		expect(await stopped).toBe("Enter a valid regular expression.");
	});

	test("Clear and Apply open the queue without the pattern, and keep the filter", async ({
		page,
	}) => {
		await page.goto("/?repo=foo/bar&filter=label:bug&exclude=test");
		await unfold(page);
		await page.getByRole("button", { name: /^Display/ }).click();

		await page.getByRole("button", { name: "Clear display settings" }).click();
		await page.locator("#display").getByRole("button", { name: "Apply" }).click();

		await expect(page).toHaveURL(/\?repo=foo%2Fbar&filter=label%3Abug$/);
	});

	test("Clear leaves the focus in the emptied field, not on the page", async ({
		page,
		browserName,
	}) => {
		// NOTE: Playwright’s press() focuses the button by script, which Firefox doesn’t take as :focus-visible. A real Tab, then Enter, works
		test.fail(browserName === "firefox");
		await page.goto("/?repo=foo/bar&exclude=test");
		await unfold(page);
		await page.getByRole("button", { name: /^Display/ }).click();

		await page.getByRole("button", { name: "Clear display settings" }).press("Enter");

		await expect(page.getByRole("textbox", { name: "Exclude from changes" })).toBeFocused();
	});

	test("The filter’s ✕ leaves the focus in its emptied field", async ({ page }) => {
		await page.goto("/?repo=foo/bar&filter=label:bug");
		// From the keyboard, as Firefox shows no focus ring after a click, and ✕ then leaves the focus alone
		await page.getByRole("button", { name: "Show filters" }).press("Enter");

		await page.getByRole("button", { name: "Clear filter" }).press("Enter");

		await expect(filter(page)).toBeFocused();
	});

	test("A click on the filter’s ✕ opens the queue without it and leaves the field alone, so a phone opens no keyboard", async ({
		page,
	}) => {
		await page.goto("/?repo=foo/bar&filter=label:bug");
		await unfold(page);

		await page.getByRole("button", { name: "Clear filter" }).click();
		await expect(page).toHaveURL(/\?repo=foo%2Fbar$/);

		await expect(filter(page)).not.toBeFocused();
	});

	test("A pattern that isn’t a regular expression, e.g. from the URL, leaves out no file", async ({
		page,
		github,
	}) => {
		detail(github, { A: files({ "src/a.js": 10, "test/a.test.js": 500 }) });
		await open(page, `/?repo=foo/bar&exclude=${encodeURIComponent("test(")}`);

		// The PR’s own count, on one line
		await expect(row(page, "A").locator(".diff")).toHaveText("+650 −2", { useInnerText: true });
	});

	test("A PR whose every file is left out shows nothing left to read, over its total", async ({
		page,
		github,
	}) => {
		detail(github, { A: files({ "test/a.test.js": 500 }) });
		await page.goto("/?repo=foo/bar&exclude=test");

		await expect(row(page, "A").locator(".diff")).toHaveAccessibleName(
			"+0 −0 without excluded files +500 −0 total",
		);
	});

	test("A PR with no file left out shows one line, as without a pattern", async ({
		page,
		github,
	}) => {
		detail(github, { A: files({ "src/a.js": 10 }) });
		await open(page, "/?repo=foo/bar&exclude=test");

		await expect(row(page, "A").locator(".diff")).toHaveText("+10 −0", { useInnerText: true });
	});

	test("Applying a filter keeps the pattern", async ({ page }) => {
		await page.goto("/?repo=foo/bar&exclude=test");
		await unfold(page);
		await filterBy(page, "label:bug");

		await expect(page).toHaveURL(/^(?=.*filter=label%3Abug)(?=.*exclude=test)/);
	});

	test("Applying a pattern keeps the filter", async ({ page }) => {
		await open(page, "/?repo=foo/bar&filter=label:bug");
		await unfold(page);
		await page.getByRole("button", { name: /^Display/ }).click();

		await page.getByRole("textbox", { name: "Exclude from changes" }).fill("test");
		await page.locator("#display").getByRole("button", { name: "Apply" }).click();

		await expect(page).toHaveURL(/^(?=.*filter=label%3Abug)(?=.*exclude=test)/);
	});

	test("A pattern that isn’t a regular expression marks its field once the user leaves it", async ({
		page,
	}) => {
		await page.goto("/?repo=foo/bar&exclude=test");
		await unfold(page);
		await page.getByRole("button", { name: /^Display/ }).click();
		let field = page.getByRole("textbox", { name: "Exclude from changes" });
		let valid = await field.evaluate(input => getComputedStyle(input).borderColor);

		await field.fill("test(");
		await field.press("Tab");

		await expect(field).not.toHaveCSS("border-color", valid);
	});

	test("A total alone keeps the column’s edge, so its figures line up with the others", async ({
		page,
		github,
	}) => {
		detail(github, {
			A: files({ "src/a.js": 10, "test/a.test.js": 500 }),
			B: files({ "src/a.js": 10, "test/a.test.js": 500 }, 101),
		});
		await open(page, "/?repo=foo/bar&exclude=test");

		let [split, unsplit] = await Promise.all(
			["A", "B"].map(id => row(page, id).locator(".diff .figures").first().boundingBox()),
		);
		expect(unsplit.x + unsplit.width).toBeCloseTo(split.x + split.width, 0);
	});

	test("The author view asks for no files, as it counts no lines", async ({ page, github }) => {
		await open(page, "/?repo=foo/bar&role=author&exclude=test");

		expect(github.queries.some(query => query.includes("files("))).toBe(false);
	});
});

test("A draft that shows has GitHub’s draft icon before its title, which tells it from a PR ready for review", async ({
	page,
	github,
}) => {
	github.search = answer => {
		answer.data.search.nodes[0].isDraft = true;
	};
	await open(page, "/?repo=foo/bar&drafts=show");

	await expect(row(page, "A").getByRole("img", { name: "Draft" })).toBeVisible();
	await expect(row(page, "B").getByRole("img", { name: "Draft" })).toHaveCount(0);
});
