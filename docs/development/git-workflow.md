# Git workflow

How branches are named, how a pull request lands on `main`, how to stack pull requests, and what
GitHub enforces on `main`. The same rules apply to people and coding agents alike.

The short version:

- Branch from `main` with a prefix that says what kind of change it is: `feat/`, `fix/`,
  `hotfix/`, `chore/` or `docs/`. Never `claude/...` or another generated name.
- Every change reaches `main` through a pull request, which is **squash merged**: one pull request
  is one commit on `main`.
- A large change is split into stacked pull requests, merged bottom-up, one at a time.
- `main` is protected: no direct pushes, no force pushes, CI must pass and one person must approve.

## Branches

Start every branch from an up-to-date `main`, one branch per change. Its name is a prefix and a
short description in kebab-case, with the Jira key first when there is one:

| Prefix    | For                                                                       | Example                              |
| --------- | ------------------------------------------------------------------------- | ------------------------------------ |
| `feat/`   | New behaviour a user or a client of the API can see                       | `feat/impl-362-story-points`         |
| `fix/`    | A fix for something that does not work as intended                        | `fix/po-box-keep-message-on-relogin` |
| `hotfix/` | A fix that has to reach the deployed environment now, ahead of other work | `hotfix/metadata-point-login-loop`   |
| `chore/`  | CI, dependency upgrades, tooling and refactors that change no behaviour   | `chore/serde-json-advisories`        |
| `docs/`   | Documentation only                                                        | `docs/git-workflow`                  |

`feat/`, `fix/`, `chore/` and `docs/` are the same words as the [commit types](#commits), so a
branch's prefix and the title of its pull request agree. A `hotfix/` goes through a pull request like
everything else, titled `fix(...)`; the prefix only tells reviewers it should be looked at first.

**No `claude/...` branches, and no other generated names.** A branch name is the first thing a
reviewer reads in the list of pull requests, and `claude/hopeful-brown-wh7p67` says nothing about
what it holds or what kind of change it is. A coding agent picks a name by the same rules as a
person. An agent session that starts on a generated branch renames it before its first push:

```bash
git branch -m feat/po-box-drafts-overview
```

Branches are deleted when their pull request merges (a repository setting), so the list of
branches shows only work that is still open.

## Commits

Inside a branch, commit as often as is useful: commits there are for you and your reviewer, and
they are squashed away on merge. Clear messages still help a reviewer follow a large pull request
commit by commit.

The title of the pull request becomes the commit on `main`, so it is written as one, in the
[Conventional Commits](https://www.conventionalcommits.org/) form the history already uses:
`type(scope): what changes`, where the scope is the Nx project (or a short app name when several of
its projects change):

```text
feat(po-box-client): pick story points on a story card and send them to Jira
fix(metadata-point-server): keep a resource's identifier when it is edited
docs: describe the git workflow
```

Types: `feat`, `fix`, `docs`, `chore`, `ci`, `refactor`, `test`. GitHub adds the pull request's
number to the title on merge, which links the commit on `main` back to its description and review.

Never commit secrets, `.env` files or screenshots: see "Pull requests" on the
[Conventions](../conventions.md#pull-requests) page for how screenshots reach a description.

## Pull requests

What a description must say (intent, how to test it, screenshots), and when to open a draft, is in
"Pull requests" on the [Conventions](../conventions.md#pull-requests) page. A pull request into
`main` merges when:

- every required CI check passes (see [Protection of `main`](#protection-of-main));
- one person other than the author has approved it;
- every review conversation is resolved.

After a review has started, push new commits rather than rewriting the ones already reviewed, so the
reviewer can see what changed since they last looked. Rebasing onto `main` is the exception.

## Merging: squash only

Every pull request into `main` is squash merged. Merge commits and rebase merging are turned off.

Why squash:

- **One pull request is one commit on `main`.** Each commit on `main` is a complete, reviewed change
  that passed CI, with a title that says what it does and a link to its description.
- **Reverting is one command.** `git revert <sha>` takes a whole change back out, without hunting
  for the commits that belonged to it.
- **`git bisect` lands on a whole change**, never on a half-done commit in the middle of a branch
  that never built on its own.
- **Work in progress stays in the pull request.** "fix lint", "address review" and "wip" commits
  remain readable in the pull request on GitHub, not in `main`'s history.
- **Images and deployments run per push to `main`.** One pull request is one push, so one build of
  the images it changed and one deployment to the test environment.

The cost is that the separate commits of a pull request are not on `main`. If those steps matter on
their own, they are separate changes: split them into [stacked pull requests](#stacked-pull-requests).

## Keeping a branch up to date

Both are fine, because the squash merge flattens either way:

- **Rebase** onto `main` (preferred for a branch only you push to), then
  `git push --force-with-lease`. `--force-with-lease` refuses to overwrite commits on the remote you
  have not fetched yet; never use plain `--force`.
- **Merge** `main` into your branch, for instance with the "Update branch" button, when someone else
  also pushes to it.

Do not rewrite a branch someone else is working on without telling them first.

## Stacked pull requests

A change too large to review in one go is split into pull requests that build on each other: each
targets the branch of the one below it, and the bottom one targets `main`. Each pull request stays
reviewable on its own, with one concern and its own description.

```text
main
 └─ feat/po-box-postgres          #142, targets main
     └─ feat/impl-363-products-api    #143, targets feat/po-box-postgres
         └─ feat/impl-363-products-screen  #148, targets feat/impl-363-products-api
```

- Start each description with the pull request it builds on (`Builds on #142.`), so a reviewer reads
  the stack in order.
- CI runs on every pull request in the stack and checks only what it changes compared with the
  branch below it. The protection of `main` applies only to the bottom one, the one that targets
  `main`.
- **Merge bottom-up, one at a time, each squashed into `main`.** Never merge a pull request into the
  branch below it, and never retarget the top of a stack to `main` to land it all at once: both bring
  the stack onto `main` as one change, instead of one reviewed commit per pull request.

When the bottom pull request has merged, GitHub deletes its branch and retargets the next pull
request to `main`. That next branch still holds the bottom one's original commits, which `main` now
has as one squashed commit, so rebase them away before it is reviewed against `main`:

```bash
git fetch origin
# Replay only the commits of the next branch on top of main, leaving the old bottom ones behind.
git rebase --onto origin/main feat/po-box-postgres feat/impl-363-products-api
git push --force-with-lease
```

`feat/po-box-postgres` here is your local copy of the merged bottom branch; if you no longer have
it, use the sha of its last commit, shown on the merged pull request.

When you change a branch lower in the stack, rebase the top branch with `--update-refs`, so every
branch in between moves with it, then push them all:

```bash
git checkout feat/impl-363-products-screen
git rebase --update-refs feat/po-box-postgres
git push --force-with-lease origin feat/impl-363-products-api feat/impl-363-products-screen
```

## Protection of `main`

A repository ruleset on `main` (Settings > Rules > Rulesets) enforces:

| Rule                                | Setting                                                                                                                 |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Changes only through a pull request | One approval; every conversation resolved before merging                                                                |
| Merge method                        | Squash only                                                                                                             |
| Required status checks              | `Rust format and clippy`, `Rust test and build`, `Format, lint, test, build (JS/TS)`, `cargo deny`                      |
| Branch up to date before merging    | Not required: the run on `main` after every merge checks every project, not just the affected ones                      |
| Linear history                      | Required (squash merges are linear anyway)                                                                              |
| Force pushes and deleting `main`    | Blocked                                                                                                                 |
| Bypass                              | Repository admins, through a pull request only: an admin can merge without an approval in an emergency, but cannot push |

`Playwright e2e` is not required: it does not run on pull requests (see the CI workflow), so run
`pnpm nx e2e <client>` or dispatch the workflow for your branch before merging a change to a UI.
`cargo deny` is required on purpose: a newly published advisory blocks merging until it is dealt
with.

Repository settings that go with it (Settings > General > Pull Requests): only squash merging
allowed, the squash commit titled with the pull request's title and its message taken from the
description, and head branches deleted automatically after merging.
