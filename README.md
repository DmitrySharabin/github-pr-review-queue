# GitHub PR review queue

An app that shows the pull requests in a GitHub repo that wait for your review, and what changed since you last looked.
Use it at [prq.fyi](https://prq.fyi/), or run your own copy as [Quick start](#quick-start) shows.

## Features

- **Your review queue.** The open PRs in one repo that wait for your review. You can also open the queue of another user.
- **Your own PRs.** The author view shows whose turn each PR is and what to do next. A button opens the GitHub page for that step.
- **Changes since your last review.** Each PR shows what is new to you, so a re-review starts where you left off.
- **Review history.** Each PR shows how many times you were asked to review again, and what the other reviewers did. Click the count to see each of your reviews.
- **Filters.** Click a label or an author to show only their PRs, or filter with any GitHub search terms.
- **Drafts.** The reviewer view hides drafts, and the author view shows them. One button switches.
- **Exclude from changes.** Under Display, leave files such as tests or lockfiles out of the sizes.
- **Sorting.** Click a column header to sort. The app remembers the sort for each view.
- **Marks.** After a refresh, new PRs and changed values stay marked.
- **Fast start.** On the next visit, the app shows the last queue at once, then loads the new one.

## Quick start

1. Serve the folder with any static web server:

   ```sh
   python3 -m http.server 8123
   ```

2. Open <http://localhost:8123/>.
3. Sign in with GitHub, or paste a token. See [Sign in](#sign-in).
4. Enter a repo, such as `foo/bar`, and open the queue.

## Examples

The app takes its settings from the URL, so you can save and share a link to a queue.

The PRs in `foo/bar` that wait for your review:

```
http://localhost:8123/?repo=foo/bar
```

The same PRs, with tests and lockfiles left out of the sizes:

```
http://localhost:8123/?repo=foo/bar&exclude=test|\.lock$
```

The PRs that wait for the review of `baz`, without the `bar` label:

```
http://localhost:8123/?repo=foo/bar&user=baz&filter=-label:bar
```

Your own open PRs in `foo/bar`, with what every reviewer did:

```
http://localhost:8123/?repo=foo/bar&role=author
```

## URL parameters

| Parameter | Required | Value |
| --- | --- | --- |
| `repo` | Yes | The repo, as `owner/name`. Without it, the app asks for it. |
| `user` | No | Whose queue to show. The default is you. |
| `role` | No | `author` shows the PRs that `user` opened. Without it, the app shows the PRs that wait for the review of `user`. |
| `filter` | No | More [GitHub search terms](https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests), e.g. `label:foo -label:bar`. As on GitHub’s pulls page, `review-requested:` in the reviewer view and `author:` in the author view choose `user`. In the reviewer view, `author:` picks the authors, as the Author button does. The search ignores `repo:`, `org:`, `user:`, `is:closed` and `is:issue`. |
| `exclude` | No | A regular expression for the paths of files to leave out of the sizes, e.g. `test\|\.lock$`. Their lines count only in the total. The author view ignores it. |
| `authors` | No | Whose PRs to show, as logins separated by commas, e.g. `foo,bar`. `@collaborators` stands for the repo’s members and collaborators, and anyone else GitHub lets be assigned in the repo. `author:` terms in the filter replace this list. |
| `drafts` | No | `show` or `hide`. By default, the reviewer view hides drafts, and the author view shows them. A filter that asks for drafts, e.g. `is:draft`, shows them anyway. |

You can also change the repo, the user and the view above the table.

## Sign in

GitHub’s API needs a token, even for public repos. You can give one in two ways:

- **Sign in with GitHub** through [Madata](https://madata.dev) and its auth server, `auth.madata.dev`.
  This asks for access to every repo you can reach.
- **Paste a [fine-grained token](https://github.com/settings/personal-access-tokens/new?name=PR+review+queue&expires_in=90)** to give less access.
  The link opens GitHub’s form with read-only access to public repos.
  For a private repo:
  1. Set “Resource owner” to the owner of the repo.
  2. Choose “Only select repositories” and pick the repo.
  3. Add read-only access to “Pull requests” and “Contents”.

The app keeps the token in the `localStorage` of your browser.
To switch to the other way, sign out. Signing out also forgets the stored queues.

## Tests

The tests open the app in Chromium, Firefox and WebKit with [Playwright](https://playwright.dev). They fake the answers from GitHub, so they need no token.

```sh
npm install
npx playwright install
npm test
```

To run the tests in one engine, give `chromium`, `firefox` or `webkit` to `--project`:

```sh
npm test -- --project=firefox
```

To watch the tests run step by step, use `npm test -- --ui`.

After you add, remove or rename a module, run `npm run preload`.
The script lists the modules in `index.html`, so the browser loads them all at once.
Until you run it, the preload test fails.

## Browser support

Chrome or Edge 145, Firefox 144, or Safari 26.2.

- In older browsers, the queue does not load.
- Before Firefox 147, a filter or a view switch reloads the page.

## License

[MIT](LICENSE)
