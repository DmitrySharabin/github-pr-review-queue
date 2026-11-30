import {
	test,
	expect,
	assign,
	filter,
	filterBy,
	label,
	loaded,
	open,
	refresh,
	row,
	unfold,
} from "./github.js";

/** Who wrote PRs A–F, and how each relates to the repo, as GitHub’s `authorAssociation` */
const authors = {
	A: ["foo", "OWNER"],
	B: ["other-user", "MEMBER"],
	C: ["third-user", "COLLABORATOR"],
	D: ["qux", "CONTRIBUTOR"],
	E: ["qux", "CONTRIBUTOR"],
	F: ["quux", "FIRST_TIME_CONTRIBUTOR"],
};

/** Authors of PRs A–C, none of them a collaborator by role, so only GitHub’s answer of who can be assigned can show their PRs */
const outsiders = {
	A: ["foo", "CONTRIBUTOR"],
	B: ["qux", "CONTRIBUTOR"],
	C: ["qux", "NONE"],
};

/** Give the PRs their {@link authors}, or other ones, e.g. `{ F: ["newcomer", "CONTRIBUTOR"] }`. */
function authored (github, changes = {}) {
	github.search = answer => {
		for (let pr of answer.data.search.nodes) {
			let [login, association] = { ...authors, ...changes }[pr.id];
			pr.author = { login, avatarUrl: `https://github.com/${login}.png` };
			pr.authorAssociation = association;
		}
	};
}

/** Hold GitHub’s answer of who can be assigned. The promise settles once the page asks, e.g. when the search’s rows are there. */
function holdAssignable (github) {
	let { promise, resolve } = Promise.withResolvers();
	github.assignable = () => {
		resolve();
		return new Promise(() => {});
	};
	return promise;
}

/** Give PR D, by qux, the label `bug`, as well as the {@link authors}. */
function labeled (github) {
	authored(github);
	label(github, { D: ["bug"] });
}

/** Pick qux in the list and show their PRs. */
async function pickQux (page) {
	await page.getByRole("button", { name: "Author" }).click();
	await pick(page, "qux").check();
	await page.getByRole("button", { name: "Show 2 PRs" }).click();
	await expect(page).toHaveURL(/authors=qux/);
}

/** Open the list, which empties its search field once open, so typing waits for that. */
async function openList (page) {
	await page.getByRole("button", { name: "Author" }).click();
	await expect(page.getByRole("searchbox", { name: "Filter authors" })).toBeFocused();
}

/** The checkbox of an author in the open list. */
function pick (page, login) {
	return page.locator("#authors").getByRole("checkbox", { name: login });
}

test.describe("The Author list", () => {
	test.beforeEach(async ({ page, github }) => {
		authored(github);
		await open(page);
		await unfold(page);
	});

	test("A checked author’s row is filled, so the picks stand out in a long list", async ({
		page,
	}) => {
		await openList(page);
		await pick(page, "qux").check();
		// Off the row, which the pointer fills too
		await page.mouse.move(0, 0);

		let fill = login =>
			page
				.locator("#authors label")
				.filter({ has: page.getByRole("checkbox", { name: login }) })
				.evaluate(label => getComputedStyle(label).backgroundColor);
		expect(await fill("qux")).not.toBe(await fill("quux"));
	});

	test("Picked authors show only their PRs, without a new search", async ({ page, github }) => {
		await page.getByRole("button", { name: "Author" }).click();
		await pick(page, "qux").check();
		await page.getByRole("button", { name: "Show 2 PRs" }).click();

		await expect(page.locator("#queue tbody tr")).toHaveCount(2);
		expect(github.searches).toBe(1);
	});

	test("A pick of authors doesn’t write the update time again, which a screen reader would read as a refresh", async ({
		page,
	}) => {
		await page.evaluate(() => {
			window.writes = 0;
			new MutationObserver(() => window.writes++).observe(
				document.querySelector("#updated"),
				{
					subtree: true,
					childList: true,
					characterData: true,
				},
			);
		});

		await pickQux(page);

		expect(await page.evaluate(() => window.writes)).toBe(0);
	});

	test("“All collaborators” keeps the PRs of owners, members and collaborators, and the new ones of each later", async ({
		page,
	}) => {
		await page.getByRole("button", { name: "Author" }).click();
		await page.getByRole("checkbox", { name: "All collaborators" }).check();
		await page.getByRole("button", { name: "Show 3 PRs" }).click();

		await expect(page).toHaveURL(/authors=%40collaborators$/);
		await expect(page.locator("#queue tbody tr")).toHaveCount(3);
		for (let id of "ABC") {
			await expect(row(page, id)).toBeVisible();
		}
	});

	test("Esc drops the authors checked since the list opened", async ({ page }) => {
		await page.getByRole("button", { name: "Author" }).click();
		await pick(page, "qux").check();
		await page.keyboard.press("Escape");
		await expect(page.locator("#authors")).toBeHidden();
		await page.getByRole("button", { name: "Author" }).click();

		await expect(pick(page, "qux")).not.toBeChecked();
	});

	test("On a phone, ✕ in the sheet drops the authors checked since it opened, as Esc does", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 375, height: 812 });
		await page.getByRole("button", { name: "Author" }).click();
		await pick(page, "qux").check();
		await page.getByRole("button", { name: "Cancel" }).click();
		await expect(page.locator("#authors")).toBeHidden();
		await page.getByRole("button", { name: "Author" }).click();

		await expect(pick(page, "qux")).not.toBeChecked();
		await expect(page).not.toHaveURL(/authors=/);
	});

	test("A click outside the list shows the authors checked in it", async ({ page }) => {
		await page.getByRole("button", { name: "Author" }).click();
		await pick(page, "quux").check();
		await page.locator("#updated").click();

		await expect(page.locator("#queue tbody tr")).toHaveCount(1);
	});

	test("Tab past the list’s last button closes it and shows the authors checked in it, as a click outside does", async ({
		page,
		browserName,
	}) => {
		test.skip(
			browserName === "webkit",
			"WebKit’s Tab skips buttons, as Safari’s does by default",
		);

		await page.getByRole("button", { name: "Author" }).click();
		await pick(page, "quux").check();
		await page.getByRole("button", { name: "Show 1 PR" }).focus();
		await page.keyboard.press("Tab");

		await expect(page.locator("#authors")).toBeHidden();
		await expect(page.locator("#queue tbody tr")).toHaveCount(1);
	});

	test("A click on the Author button closes the open list, as the focus the click moves to it isn’t focus leaving from the keyboard", async ({
		page,
	}) => {
		let button = page.getByRole("button", { name: "Author" });
		await button.click();
		await expect(page.locator("#authors")).toBeVisible();
		await button.click();

		await expect(page.locator("#authors")).toBeHidden();
	});

	test("Esc that only clears the search field leaves the picks to show on a click outside", async ({
		page,
		browserName,
	}) => {
		test.skip(browserName === "webkit", "WebKit closes the list on that Esc");

		await openList(page);
		let field = page.getByRole("searchbox", { name: "Filter authors" });
		await field.fill("quux");
		await pick(page, "quux").check();
		await field.press("Escape");
		await page.locator("#updated").click();

		await expect(page.locator("#queue tbody tr")).toHaveCount(1);
	});

	test("Enter in the list with no change closes it without a new search", async ({
		page,
		github,
	}) => {
		await page.getByRole("button", { name: "Author" }).click();
		await page.getByRole("searchbox", { name: "Filter authors" }).press("Enter");
		await expect(page.locator("#authors")).toBeHidden();
		// A search that Enter started would come before the refresh’s
		await refresh(page);
		await loaded(page);

		expect(github.searches).toBe(2);
	});

	test("Every collaborator picked by name stays those people, not every later collaborator", async ({
		page,
	}) => {
		await page.getByRole("button", { name: "Author" }).click();
		for (let login of ["foo", "other-user", "third-user"]) {
			await pick(page, login).check();
		}
		await page.getByRole("button", { name: "Show 3 PRs" }).click();

		await expect(page).toHaveURL(/authors=foo%2Cother-user%2Cthird-user$/);
	});

	test("A list open while a refresh ends lists the refresh’s authors once opened again", async ({
		page,
		github,
	}) => {
		let { promise, resolve } = Promise.withResolvers();
		authored(github, { F: ["newcomer", "CONTRIBUTOR"] });
		let answer = github.search;
		github.search = async found => {
			await promise;
			answer(found);
		};
		await refresh(page);
		await page.getByRole("button", { name: "Author" }).click();
		resolve();
		await loaded(page);
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Author" }).click();

		await expect(pick(page, "newcomer")).toBeVisible();
	});

	test("A list of collaborators and others names both groups", async ({ page }) => {
		await page.getByRole("button", { name: "Author" }).click();

		await expect(page.locator("#authors legend:visible")).toHaveText([
			"Collaborators",
			"Other authors",
		]);
	});

	test("Typing in the list narrows it to the logins that have what is typed", async ({
		page,
	}) => {
		await openList(page);
		await page.getByRole("searchbox", { name: "Filter authors" }).fill("qu");

		await expect(page.locator("#authors fieldset label:visible")).toHaveText([/qux/, /quux/]);
	});

	test("Enter after typing in the list checks the first author that matches, and keeps the list open for more", async ({
		page,
	}) => {
		await openList(page);
		let field = page.getByRole("searchbox", { name: "Filter authors" });
		await field.fill("qu");
		await field.press("Enter");

		await expect(pick(page, "qux")).toBeChecked();
		await expect(pick(page, "quux")).not.toBeChecked();
		await expect(page.locator("#authors")).toBeVisible();
	});

	test("↓ and ↑ move from the list’s search field through the authors it shows and back", async ({
		page,
	}) => {
		await openList(page);
		let field = page.getByRole("searchbox", { name: "Filter authors" });
		await field.fill("qu");
		await page.keyboard.press("ArrowDown");
		await expect(pick(page, "qux")).toBeFocused();
		await page.keyboard.press("ArrowDown");
		await expect(pick(page, "quux")).toBeFocused();
		await page.keyboard.press("ArrowUp");
		await page.keyboard.press("ArrowUp");

		await expect(field).toBeFocused();
	});

	test("Tab goes from the list to its buttons in one press, not through every author", async ({
		page,
		browserName,
	}) => {
		test.skip(
			browserName === "webkit",
			"WebKit’s Tab skips buttons, as Safari’s does by default",
		);

		await openList(page);
		await page.keyboard.press("Tab");
		await expect(page.getByRole("checkbox", { name: "All collaborators" })).toBeFocused();
		await page.keyboard.press("Tab");

		await expect(page.getByRole("button", { name: "Show 6 PRs" })).toBeFocused();
	});

	test("With something typed, Tab from the list’s search field goes to the first author shown, not past the list", async ({
		page,
	}) => {
		await openList(page);
		await page.getByRole("searchbox", { name: "Filter authors" }).fill("qu");
		await page.keyboard.press("Tab");

		await expect(pick(page, "qux")).toBeFocused();
	});

	test("Shift+Tab back into the list goes to the author ↓ and ↑ last moved to, not to the first", async ({
		page,
		browserName,
	}) => {
		test.skip(
			browserName === "webkit",
			"WebKit’s Tab skips buttons, as Safari’s does by default",
		);

		await openList(page);
		await page.getByRole("searchbox", { name: "Filter authors" }).fill("qu");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Tab");
		await page.keyboard.press("Shift+Tab");

		await expect(pick(page, "quux")).toBeFocused();
	});

	test("Enter in the list’s search field says which author it checked, as the focus stays in the field", async ({
		page,
	}) => {
		await openList(page);
		let field = page.getByRole("searchbox", { name: "Filter authors" });
		await field.fill("qu");
		await field.press("Enter");

		await expect(page.locator("#authors .spoken")).toHaveText("qux checked");
	});

	test("While something is typed, the author that Enter checks is marked", async ({ page }) => {
		await openList(page);
		await page.getByRole("searchbox", { name: "Filter authors" }).fill("qu");

		await expect(page.locator("#authors label", { hasText: "qux" })).toHaveCSS(
			"outline-style",
			"solid",
		);
	});

	test("Typing in the list marks the typed part of each login, in any case", async ({ page }) => {
		await openList(page);
		await page.getByRole("searchbox", { name: "Filter authors" }).fill("QU");

		await expect(page.locator("#authors fieldset label:visible mark")).toHaveText(["qu", "qu"]);
	});

	test("A step back to other authors after a failed load loads the queue, as none is on screen", async ({
		page,
		github,
	}) => {
		await page.getByRole("button", { name: "Author" }).click();
		await pick(page, "qux").check();
		await page.getByRole("button", { name: "Show 2 PRs" }).click();
		await expect(page).toHaveURL(/authors=qux/);

		// Nothing stored shows either
		await page.evaluate(() => localStorage.clear());
		let answer = github.search;
		github.search = () => 500;
		await page.reload();
		await expect(page.locator("#repo-form .notice")).toBeVisible();
		github.search = answer;
		await page.goBack();

		await expect(page.locator("#queue tbody tr")).toHaveCount(6);
	});
});

test("Clear pressed from the keyboard leaves the focus in the list’s search field, not on the page", async ({
	page,
	github,
	browserName,
}) => {
	// NOTE: Playwright’s press() focuses the button by script, which Firefox doesn’t take as :focus-visible. A real Tab, then Enter, works
	test.fail(browserName === "firefox");
	authored(github);
	await open(page, "/?repo=foo/bar&authors=qux");
	await unfold(page);

	await page.getByRole("button", { name: "Author: qux" }).click();
	await page.getByRole("button", { name: "Clear authors" }).press("Enter");

	await expect(page.getByRole("searchbox", { name: "Filter authors" })).toBeFocused();
});

test("A list of outside contributors only has no group headings, as there is nothing to tell apart", async ({
	page,
	github,
}) => {
	authored(github, {
		A: ["foo", "CONTRIBUTOR"],
		B: ["other-user", "CONTRIBUTOR"],
		C: ["third-user", "NONE"],
	});
	await open(page);
	await unfold(page);

	await page.getByRole("button", { name: "Author" }).click();

	await expect(page.locator("#authors legend:visible")).toHaveCount(0);
});

test("A queue without collaborators keeps “All collaborators” in the list, grayed out, and says why", async ({
	page,
	github,
}) => {
	authored(github, {
		A: ["foo", "CONTRIBUTOR"],
		B: ["other-user", "CONTRIBUTOR"],
		C: ["third-user", "NONE"],
	});
	await open(page);
	await unfold(page);

	await page.getByRole("button", { name: "Author" }).click();

	let all = page.getByRole("checkbox", { name: /All collaborators/ });
	await expect(all).toBeDisabled();
	await expect(page.locator("#authors .all")).toHaveCSS("cursor", "default");
	await expect(page.locator("#authors .all")).toContainText("None in this queue");
});

test("The button keeps its avatars when the list closes unchanged, so they don’t flash while they load again", async ({
	page,
	github,
}) => {
	authored(github);
	await open(page, "/?repo=foo/bar&authors=qux");
	await unfold(page);
	let face = await page.locator("#author-button img").elementHandle();

	await page.getByRole("button", { name: "Author: qux" }).click();
	await page.keyboard.press("Escape");
	await expect(page.locator("#authors")).toBeHidden();

	expect(await face.evaluate(img => img.isConnected)).toBe(true);
});

test("The count says how many PRs of all the search found are by the picked authors", async ({
	page,
	github,
}) => {
	authored(github);
	await page.goto("/?repo=foo/bar&authors=qux");

	await expect(page.locator("#summary .count")).toHaveText("2 of 6");
});

test("The card of picked authors with no PRs names the filter too, as the PRs it counts are those the filter found", async ({
	page,
}) => {
	await page.goto("/?repo=foo/bar&authors=nobody&filter=label:foo");

	await expect(page.locator("#empty p")).toContainText(
		"in foo/bar that match “label:foo” are by nobody.",
	);
});

test("Clear authors from the keyboard leaves the focus on the Author button, not on the page, as its card goes", async ({
	page,
}) => {
	await open(page, "/?repo=foo/bar&authors=nobody");
	// From the keyboard, as Firefox takes no focus moved by script for :focus-visible
	await page.getByRole("button", { name: "Show filters" }).press("Enter");

	await page.getByRole("link", { name: "Clear authors" }).press("Enter");

	await expect(page.getByRole("button", { name: "Author" })).toBeFocused();
});

test("Picked authors with no PRs left, e.g. all merged, are named in the card, which clears them in one click", async ({
	page,
}) => {
	// No PR has an author with a role in the repo
	await page.goto("/?repo=foo/bar&authors=nobody,@collaborators");
	await expect(page.locator("#empty p")).toContainText(
		"by nobody or the repo’s collaborators. Clear the authors to see the others.",
	);
	await page.getByRole("link", { name: "Clear authors" }).click();

	await expect(page.locator("#queue tbody tr")).toHaveCount(6);
});

test("A new filter keeps the picked authors", async ({ page, github }) => {
	authored(github);
	await page.goto("/?repo=foo/bar&authors=qux");
	await unfold(page);
	await filterBy(page, "label:baz");

	await expect(page).toHaveURL(/authors=qux/);
});

test("The same filter applied again loads the queue again, as only other authors show the rows on screen", async ({
	page,
	github,
}) => {
	authored(github);
	// In the order the form submits, so the URL stays the same
	await open(page, "/?filter=label%3Abaz&repo=foo%2Fbar");
	await unfold(page);

	await filter(page).press("Enter");

	await expect.poll(() => github.searches).toBe(2);
});

test("Rows that tie in the new sort column keep the order of the last one", async ({
	page,
	github,
}) => {
	authored(github);
	await open(page, "/?repo=foo/bar&authors=@collaborators,qux");

	await page.getByRole("button", { name: "Changes", exact: true }).click();
	// No PR has iterations, so all tie
	await page.getByRole("button", { name: "Iterations" }).click();

	await expect(page.locator("#queue tbody tr")).toHaveText([/#69/, /#68/, /#67/, /#66/, /#65/]);
});

test("The author view has no list of authors, since its PRs are all the user’s", async ({
	page,
	github,
}) => {
	authored(github);
	await open(page, "/?repo=foo/bar&role=author&authors=qux");

	await expect(page.locator("#author-button")).toBeHidden();
	await expect(page.locator("#queue tbody tr")).toHaveCount(6);
});

test("The form after a failed load keeps the picked authors", async ({ page, github }) => {
	github.search = () => 500;
	await page.goto("/?repo=foo/bar&authors=qux");
	await expect(page.locator("#repo-form .notice")).toBeVisible();
	await page.getByRole("button", { name: "Show queue" }).click();

	await expect(page).toHaveURL(/authors=qux/);
});

test("Unchecking the only picked author shows every PR", async ({ page, github }) => {
	authored(github);
	await open(page, "/?repo=foo/bar&authors=qux");
	await unfold(page);

	await page.getByRole("button", { name: "Author: qux" }).click();
	await pick(page, "qux").uncheck();
	await page.getByRole("button", { name: "Show 6 PRs" }).click();

	await expect(page.locator("#queue tbody tr")).toHaveCount(6);
});

test("A label clicked after a pick of authors keeps the picked authors", async ({
	page,
	github,
}) => {
	labeled(github);
	await open(page);
	await unfold(page);
	await pickQux(page);

	await page.getByRole("link", { name: "Filter by label bug" }).click();
	await expect(page).toHaveURL(/filter=label/);

	expect(new URL(page.url()).searchParams.get("authors")).toBe("qux");
});

test("A click on an author’s name shows only their PRs, as on GitHub’s pulls page", async ({
	page,
	github,
}) => {
	authored(github);
	await open(page);
	await unfold(page);

	await page.getByRole("link", { name: "Filter by author qux" }).first().click();

	await expect(page).toHaveURL(/authors=qux/);
	await expect(page.locator("#queue tbody tr")).toHaveCount(2);
	await expect(page.getByRole("button", { name: "Author: qux" })).toBeVisible();
});

test("A click on an author’s name replaces the picked authors, as a click on a label replaces the labels", async ({
	page,
	github,
}) => {
	authored(github);
	await open(page, "/?repo=foo/bar&authors=@collaborators");

	await page.getByRole("link", { name: "Filter by author foo" }).click();

	await expect(page.locator("#queue tbody tr")).toHaveCount(1);
});

test("A click on an author’s name after drafts are shown keeps them shown", async ({
	page,
	github,
}) => {
	authored(github);
	let { search } = github;
	github.search = answer => {
		search(answer);
		answer.data.search.nodes.find(pr => pr.id === "A").isDraft = true;
	};
	await open(page);
	await unfold(page);
	// Shows the draft without a new search, so the rows aren’t rendered anew
	await page.locator("#drafts-button").click();
	await expect(page).toHaveURL(/drafts=show/);

	await page.getByRole("link", { name: "Filter by author qux" }).first().click();
	await expect(page).toHaveURL(/authors=qux/);

	expect(new URL(page.url()).searchParams.get("drafts")).toBe("show");
});

test("A click on an author’s name keeps the row’s mark, since it opens nothing on GitHub", async ({
	page,
	github,
}) => {
	authored(github);
	await open(page);
	authored(github, { D: ["foo", "OWNER"] });
	await refresh(page);
	await expect(row(page, "D").locator("mark")).toHaveText("changed");

	await row(page, "D").getByRole("link", { name: "Filter by author foo" }).click();
	await expect(page).toHaveURL(/authors=foo/);

	await expect(row(page, "D").locator("mark")).toHaveText("changed");
});

test("A click on the picked author’s name doesn’t search again, as it shows the same PRs", async ({
	page,
	github,
}) => {
	authored(github);
	await open(page, "/?repo=foo/bar&authors=qux");

	await row(page, "D").getByRole("link", { name: "Filter by author qux" }).click();
	await page.evaluate(() => navigation.transition?.finished);

	expect(github.searches).toBe(1);
});

test("A click on the picked author’s name adds no step to go back to", async ({ page, github }) => {
	authored(github);
	await open(page, "/?repo=foo/bar&authors=qux");

	await row(page, "D").getByRole("link", { name: "Filter by author qux" }).click();
	await page.evaluate(() => navigation.transition?.finished);

	expect(await page.evaluate(() => navigation.entries().length)).toBe(1);
});

test("The keyboard reaches the avatar, the one link to the author’s profile", async ({
	page,
	github,
	browserName,
}) => {
	test.skip(browserName === "webkit", "WebKit’s Tab skips links, as Safari’s does by default");
	authored(github);
	await open(page);

	await row(page, "D").getByRole("link", { name: "A pull request titled D" }).focus();
	await page.keyboard.press("Shift+Tab");

	await expect(
		row(page, "D")
			.getByRole("link", { name: "@qux" })
			.and(page.locator('[href="https://github.com/qux"]')),
	).toBeFocused();
});

test("A refresh after a pick of authors marks no row that didn’t change", async ({
	page,
	github,
}) => {
	labeled(github);
	await open(page);
	await unfold(page);
	await pickQux(page);

	await refresh(page);
	await expect(page.locator("#updated .changes")).toHaveText("No changes");

	await expect(page.locator("#queue tbody mark:not([hidden])")).toHaveCount(0);
});

test("A step back while the list is open keeps the authors checked in it", async ({
	page,
	github,
}) => {
	authored(github);
	await page.goto("/?repo=foo/bar");
	await unfold(page);
	await filterBy(page, "label:baz");
	await loaded(page);

	await page.getByRole("button", { name: "Author" }).click();
	await pick(page, "qux").check();
	await page.goBack();
	await expect(page).not.toHaveURL(/filter/);

	await expect(pick(page, "qux")).toBeChecked();
});

test("A step back to the author view closes the open list without applying it, since the author view has no authors", async ({
	page,
	github,
}) => {
	authored(github);
	await open(page, "/?repo=foo/bar&role=author");
	await page.getByRole("link", { name: "Reviewer", exact: true }).click();
	await loaded(page);
	await unfold(page);

	await page.getByRole("button", { name: "Author" }).click();
	await pick(page, "qux").check();
	await page.goBack();
	await expect(page).toHaveURL(/role=author/);
	await loaded(page);

	// Closed with no submit, as Esc closes it. A list left open would apply its authors at the next click outside
	await expect(page.locator("#authors")).toBeHidden();
});

test("A step back to other authors while their view loads after a failed load searches once", async ({
	page,
	github,
}) => {
	// Failed details store no queue, so nothing stands in for the rows on a step back
	github.details = () => 500;
	await open(page, "/?repo=foo/bar&authors=foo");
	await page.evaluate(() => navigation.navigate("?repo=foo/bar&authors=qux").finished);
	await loaded(page);
	github.search = () => 500;
	await page.getByRole("link", { name: "Author", exact: true }).click();
	await expect(page.locator("#repo-form .notice")).toBeVisible();

	let searches = 0;
	let { promise, resolve } = Promise.withResolvers();
	github.search = () => {
		searches++;
		return promise;
	};
	await page.goBack();
	await expect.poll(() => searches).toBe(1);
	await page.goBack();
	resolve();
	await loaded(page);

	expect(searches).toBe(1);
});

test("“All collaborators” keeps the PRs of authors GitHub lets be assigned, as their role misses some with write access", async ({
	page,
	github,
}) => {
	authored(github);
	assign(github, ["qux"]);
	await open(page, "/?repo=foo/bar&authors=%40collaborators");

	await expect(page.locator("#queue tbody tr")).toHaveCount(5);
	for (let id of "DE") {
		await expect(row(page, id)).toBeVisible();
	}
});

test("“All collaborators” keeps the PRs of an 11th author GitHub lets be assigned, as GitHub reads only 10 logins per field, so the page asks in fields of 10", async ({
	page,
	github,
}) => {
	// 11 PRs, each by another author, who all are only contributors by their role
	github.search = answer => {
		let { nodes } = answer.data.search;
		for (let id of "GHIJK") {
			nodes.push({ ...nodes[0], id, number: id.charCodeAt(0) });
		}
		for (let [i, pr] of nodes.entries()) {
			let login = `author${i + 1}`;
			pr.author = { login, avatarUrl: `https://github.com/${login}.png` };
			pr.authorAssociation = "CONTRIBUTOR";
		}
	};
	assign(github, ["author11"]);
	await open(page, "/?repo=foo/bar&authors=%40collaborators");

	await expect(row(page, "K")).toBeVisible();
});

test("A revisit counts the authors GitHub let be assigned last time until it answers again, so their PRs don’t pop in", async ({
	page,
	github,
}) => {
	authored(github);
	assign(github, ["qux"]);
	await open(page, "/?repo=foo/bar&authors=%40collaborators");

	let asked = Promise.withResolvers();
	let { promise, resolve } = Promise.withResolvers();
	github.assignable = () => {
		asked.resolve();
		return promise;
	};
	await page.reload();
	// Asked once the search’s rows show
	await asked.promise;

	await expect(page.locator("#queue tbody tr")).toHaveCount(5);
	resolve();
	await loaded(page);
});

test("Another pattern keeps the authors GitHub let be assigned in the repo until it answers again", async ({
	page,
	github,
}) => {
	authored(github);
	assign(github, ["qux"]);
	await open(page, "/?repo=foo/bar&authors=%40collaborators");

	let asked = Promise.withResolvers();
	let { promise, resolve } = Promise.withResolvers();
	github.assignable = () => {
		asked.resolve();
		return promise;
	};
	await page.evaluate(
		() => navigation.navigate("?repo=foo/bar&authors=%40collaborators&exclude=test").finished,
	);
	await asked.promise;

	await expect(page.locator("#queue tbody tr")).toHaveCount(5);
	resolve();
	await loaded(page);
});

test("Bars stand in for the rows until GitHub says who can be assigned, as any author may count among the collaborators", async ({
	page,
	github,
}) => {
	authored(github, outsiders);
	let asked = holdAssignable(github);
	await page.goto("/?repo=foo/bar&authors=%40collaborators");
	await asked;

	await expect(page.locator("#queue tr.skeleton").first()).toBeVisible();
	// Nothing says there are none, neither the card, nor the count, nor the status a screen reader hears
	await expect(page.locator("#empty")).toBeHidden();
	await expect(page.locator("#summary .count")).toHaveText("");
	await expect(page.locator("#status")).toHaveText(/^Loading/);
});

test("Bars that replace the card, e.g. after a pick while GitHub hasn’t said who can be assigned, say the load still runs", async ({
	page,
	github,
}) => {
	authored(github, outsiders);
	let asked = holdAssignable(github);
	await page.goto("/?repo=foo/bar&authors=nobody");
	await asked;
	await expect(page.locator("#empty")).toBeVisible();

	await page.evaluate(
		() => navigation.navigate("?repo=foo/bar&authors=%40collaborators").finished,
	);

	await expect(page.locator("#status")).toHaveText(/^Loading/);
});

test("A revisit to a queue stored with no answer of who can be assigned shows bars, not the card the last load ended with", async ({
	page,
	github,
}) => {
	authored(github, outsiders);
	github.assignable = () => 500;
	await open(page, "/?repo=foo/bar&authors=%40collaborators");

	github.search = () => new Promise(() => {});
	await page.reload();

	await expect(page.locator("#queue tr.skeleton").first()).toBeVisible();
	await expect(page.locator("#empty")).toBeHidden();
});

test("A failed search ends the bars, as no answer of who can be assigned will come", async ({
	page,
	github,
}) => {
	authored(github, outsiders);
	github.assignable = () => 500;
	await open(page, "/?repo=foo/bar&authors=%40collaborators");

	github.search = () => 500;
	await page.reload();
	await loaded(page);

	await expect(page.locator("#empty")).toBeVisible();
});

test("A repo GitHub can’t find on a revisit under bars shows the form that fixes it", async ({
	page,
	github,
}) => {
	authored(github, outsiders);
	github.assignable = () => 500;
	await open(page, "/?repo=foo/bar&authors=%40collaborators");

	github.search = answer => {
		answer.errors = [{ message: "Could not resolve to a Repository with the name 'foo/bar'." }];
	};
	await page.reload();

	await expect(page.locator("#repo-form .notice")).toBeVisible();
});

test("The folded filters count no hidden drafts under bars, as GitHub’s answer of who can be assigned may add some", async ({
	page,
	github,
}) => {
	authored(github, { ...outsiders, A: ["foo", "OWNER"] });
	let search = github.search;
	github.search = answer => {
		search(answer);
		answer.data.search.nodes.find(pr => pr.id === "A").isDraft = true;
	};
	let asked = holdAssignable(github);
	await page.goto("/?repo=foo/bar&authors=%40collaborators");
	await asked;
	await expect(page.locator("#queue tr.skeleton").first()).toBeVisible();

	await expect(page.locator("#filters .applied")).not.toContainText("hidden");
});

test("A press of Hide drafts that brings bars keeps the focus on the toggle", async ({
	page,
	github,
}) => {
	// A, a draft by the owner, is the only row shown, so hiding it leaves bars until GitHub says who can be assigned
	authored(github, { ...outsiders, A: ["foo", "OWNER"] });
	let search = github.search;
	github.search = answer => {
		search(answer);
		answer.data.search.nodes.find(pr => pr.id === "A").isDraft = true;
	};
	let asked = holdAssignable(github);
	await page.goto("/?repo=foo/bar&authors=%40collaborators&drafts=show");
	await asked;
	await unfold(page);

	await page.locator("#drafts-button").click();
	await expect(page.locator("#queue tr.skeleton").first()).toBeVisible();

	await expect(page.locator("#drafts-button")).toBeFocused();
});

test("The rows of collaborators by role show at once, without waiting for GitHub to say who else can be assigned", async ({
	page,
	github,
}) => {
	authored(github);
	holdAssignable(github);
	await page.goto("/?repo=foo/bar&authors=%40collaborators");

	await expect(row(page, "A")).toBeVisible();
});

test("PRs of authors GitHub lets be assigned join the collaborators’ rows once it answers, without waiting for the PRs’ details", async ({
	page,
	github,
}) => {
	authored(github);
	assign(github, ["qux"]);
	github.details = () => new Promise(() => {});
	await page.goto("/?repo=foo/bar&authors=%40collaborators");

	await expect(row(page, "D")).toBeVisible();
});

test("The card replaces the bars once GitHub lets none of the authors be assigned, without waiting for the PRs’ details", async ({
	page,
	github,
}) => {
	authored(github, outsiders);
	github.details = () => new Promise(() => {});
	await page.goto("/?repo=foo/bar&authors=%40collaborators");

	await expect(page.locator("#empty h2")).toHaveText("No matching pull requests");
});

test("A failed question of who can be assigned shows the card at once, as no answer will come, rather than bars until the PRs’ details arrive", async ({
	page,
	github,
}) => {
	authored(github, outsiders);
	github.assignable = () => 500;
	github.details = () => new Promise(() => {});
	await page.goto("/?repo=foo/bar&authors=%40collaborators");

	await expect(page.locator("#empty h2")).toHaveText("No matching pull requests");
});

test("Hidden drafts show the card at once, as no answer of who can be assigned shows them", async ({
	page,
	github,
}) => {
	authored(github);
	let search = github.search;
	github.search = answer => {
		search(answer);
		for (let pr of answer.data.search.nodes) {
			pr.isDraft = true;
		}
	};
	holdAssignable(github);
	await page.goto("/?repo=foo/bar&authors=%40collaborators&drafts=hide");

	await expect(page.locator("#empty h2")).toHaveText("Nothing ready for review");
});

test("A sort while bars wait for GitHub to say who can be assigned keeps the bars, as the rows aren’t known yet", async ({
	page,
	github,
}) => {
	authored(github, outsiders);
	let asked = holdAssignable(github);
	await page.goto("/?repo=foo/bar&authors=%40collaborators");
	await asked;

	await page.getByRole("button", { name: "Changes", exact: true }).click();

	await expect(page.locator("#queue tr.skeleton").first()).toBeVisible();
});

test("The Author list puts authors GitHub lets be assigned among the collaborators", async ({
	page,
	github,
}) => {
	authored(github);
	assign(github, ["qux"]);
	await open(page);
	await unfold(page);

	await page.getByRole("button", { name: "Author" }).click();

	await expect(
		page.locator("#authors .collaborators").getByRole("checkbox", { name: "qux" }),
	).toBeVisible();
});

test("The count of the repo’s collaborators’ PRs includes those of authors GitHub lets be assigned", async ({
	page,
	github,
}) => {
	authored(github);
	assign(github, ["qux"]);
	await open(page, "/?repo=foo/bar&authors=%40collaborators");

	await expect(page.locator("#summary .count")).toHaveText("5 of 6");
});

test("A failed question of who can be assigned keeps the last answer, and the refresh doesn’t fail", async ({
	page,
	github,
}) => {
	authored(github);
	assign(github, ["qux"]);
	await open(page, "/?repo=foo/bar&authors=%40collaborators");

	github.assignable = () => 500;
	await refresh(page);
	await loaded(page);

	await expect(page.locator("#queue tbody tr")).toHaveCount(5);
	await expect(page.getByText("Couldn’t refresh")).toBeHidden();
});

test("The author view doesn’t ask GitHub who can be assigned, as it lists no authors", async ({
	page,
	github,
}) => {
	authored(github);
	await open(page, "/?repo=foo/bar&role=author");

	expect(github.queries.some(query => query.includes("suggestedActors"))).toBe(false);
});

test.describe("On a narrow window, with the repo’s collaborators picked", () => {
	test.beforeEach(async ({ page, github }) => {
		authored(github);
		assign(github, ["qux"]);
		await page.setViewportSize({ width: 700, height: 900 });
		// With a pattern, Display shows its count too, so the buttons are as wide as they get
		await open(page, "/?repo=foo/bar&authors=%40collaborators&exclude=test");
		await unfold(page);
	});

	test("The menus move under the filter field, so neither it nor the button’s name is cut", async ({
		page,
	}) => {
		await expect(page.locator("#author-button .text")).toHaveText("Collaborators");

		let [field, menus, controls, text] = await Promise.all(
			["#narrow", ".menus", ".controls", "#author-button .text"].map(selector =>
				page.locator(selector).evaluate(element => {
					let { top, bottom, width } = element.getBoundingClientRect();
					return { top, bottom, width, cut: element.scrollWidth > element.clientWidth };
				})),
		);

		expect(menus.top).toBeGreaterThanOrEqual(field.bottom);
		expect(text.cut).toBe(false);
		expect(field.width).toBeCloseTo(controls.width, 0);
	});

	test("The open Author menu starts at its button’s left edge and stays in the window, so it reads as the button’s menu", async ({
		page,
	}) => {
		await page.getByRole("button", { name: "Collaborators" }).click();

		let [button, menu] = await Promise.all(
			["#author-button", "#authors"].map(selector =>
				page.locator(selector).evaluate(element => {
					let { left, right } = element.getBoundingClientRect();
					return { left, right };
				})),
		);
		expect(menu.left).toBeCloseTo(button.left, 0);
		expect(menu.right).toBeLessThanOrEqual(page.viewportSize().width);
	});
});
