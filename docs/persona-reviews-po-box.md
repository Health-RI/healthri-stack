# Persona reviews of PO Box

Subagents that each use PO Box (`po-box-client` and `-server`) as one kind of Product Owner. They
look for what a developer's eye misses: words a Product Owner does not use, dead ends, a flow that
leaves someone unsure whether the ticket exists, and, against the real model, an assistant that asks
the wrong questions or adds what nobody said. The design decisions they test against are in
`docs/po-box.md`.

| Agent                              | Who they are                                                                         | Drives the app through |
| ---------------------------------- | ------------------------------------------------------------------------------------ | ---------------------- |
| `persona-po-box-new-owner`         | A Product Owner from the research-data side, new to Jira and to writing tickets      | Browser                |
| `persona-po-box-experienced-owner` | A Product Owner who has written many tickets and wants them done fast, not technical | Browser                |

Both are modelled on the real Product Owners: **not technical**, they **write mostly in Dutch** and
read English well, and the tickets must come out **in English**.

These are working hypotheses about users, not research. A finding is a lead to check with a real
Product Owner, not a verdict. The Metadata Point has its own set (`docs/persona-reviews.md`), whose
report format these personas share.

## Two modes: mocks (the default) and the real model

**Mocks, the default, costs nothing.** Every outside service is a stand-in: `anthropic-mock` for
Claude, `github-mock` for the product repositories and `jira-mock` for Atlassian and Jira. This
reviews the **screens and the flow**: signing in, picking a product, the chat, the draft cards,
editing by hand, the personal-data warning, the epic and confirm step, creating, and what Jira got.
It does **not** review what the assistant writes: the mock's drafts are canned text. It is scripted
by keywords, in English and Dutch, so a review can still walk every path of the screens (the full
list is in `tools/anthropic-mock`'s crate doc):

| Write                                                      | The mock answers                                                                  |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `onduidelijk`, `vaag`, `unclear`                           | clarifying questions with answers to pick, no draft                               |
| `fout`, `werkt niet`, `klopt niet`, `kapot`, `bug`         | a bug that still has a `TBC`, with a question about the environment               |
| `uitzoeken`, `onderzoek`, `timebox`, `spike`               | a spike                                                                           |
| `als een`, `wil ik`, `zodat`, `story` (any one is enough)  | a story                                                                           |
| `taak`, `task`, or none of the above with no drafts yet    | a task (with drafts there, `taak` still makes a new one)                          |
| two or more numbered or bulleted lines (not ending in `?`) | one draft per line, typed by each line's keyword                                  |
| answers to its questions                                   | the environment answer goes into the newest bug's Environment, nothing else       |
| `verwijder`, `weg met`, with drafts there                  | removes the newest draft, or the newest of a type you name ("verwijder de bug")   |
| anything else, with drafts there and no type named         | fills in the newest draft's `TBC` (`niet nodig`, `maakt niet uit`: "Not needed.") |

A bug keyword wins over a spike one, and a spike one over a story one. Only the **newest** draft (of
a type) is ever filled in or removed, so a persona that needs several drafts names a type (`taak`,
`story`, ...) in each message that should make one.

Give the persona this table when you start it, as stage directions. Two control routes help too:
`curl -X POST localhost:8096/__mock/latency -H 'content-type: application/json' -d '{"ms":5000}'`
makes every answer take as long as the real model's, so waiting states can be judged, and
`.../__mock/queue` with `{"status": 529}` makes the next answer fail. A persona in this mode skips
the tasks marked _(real model only)_ and does not report the canned text as a finding.

**Reset the mock afterwards.** A wait or a queued failure stays until undone, and `pnpm nx e2e
po-box-client` reuses a mock that is already running, so a review that used either ends with
`curl -X POST localhost:8096/__mock/reset` (no wait, nothing queued), or by stopping the mock.

**The real model**, when a key with budget for reviews is available (there is none for now), adds
the assistant: its questions, what it invents, its English, how it splits a message. It needs the
real Anthropic API and the real product repositories; Jira stays the mock in both modes. One chat
turn costs about $0.03 on Sonnet (`docs/po-box.md`, "Budget"), and each persona stays under 30
turns, so a run of both costs about $2.

Tell the persona which mode it is in when you start it ("in mock mode" or "with the real model").
Without that, it assumes mocks.

## Before running

1. Copy `apps/po-box-server/.env.example` to `apps/po-box-server/.env` and each mock's
   `.env.example` to `.env` (`tools/jira-mock`, `tools/anthropic-mock`, `tools/github-mock`). The
   examples already point at the mocks.
2. Start them:

   ```
   pnpm nx serve jira-mock          # :8095, approves every sign-in as "Test User"
   pnpm nx serve anthropic-mock     # :8096, mock mode only
   pnpm nx serve github-mock        # :8097, mock mode only
   pnpm nx serve po-box-server      # :8094
   pnpm nx serve po-box-client      # :4204
   ```

3. Fill the server with the products and projects, which it does not have of its own (once the
   server is up; it is safe to run again):

   ```
   cp tools/po-box-seed/.env.example tools/po-box-seed/.env   # first time only
   pnpm nx run po-box-seed:run
   ```

   The mock's signed-in user must be a product editor, so keep `INITIAL_PRODUCT_EDITORS` in
   `apps/po-box-server/.env` at the value its example has.

For the real model, change only these in `apps/po-box-server/.env` and do not start the Anthropic
and GitHub mocks:

```
ANTHROPIC_BASE_URL=https://api.anthropic.com
ANTHROPIC_API_KEY=<a Console key with a spend limit; never commit it>
GITHUB_RAW_BASE_URL=https://raw.githubusercontent.com
GITHUB_API_BASE_URL=https://api.github.com
```

Leave `JIRA_BASE_URL` and the two `ATLASSIAN_*_BASE_URL` on `http://localhost:8095`.

There are no accounts to set up. Signing in with Atlassian goes straight back to PO Box as **Test User**,
because the Jira stand-in approves its own consent screen. Its fixture has the IMPL and Metadata Point projects
with a few epics (`tools/jira-mock/fixtures/jira.json`).

**One at a time.** The Playwright MCP server drives a single browser, so run the personas one after
another, and have each close the browser when it is done. In a cloud or root container set
`PLAYWRIGHT_MCP_CONFIG=playwright-mcp.cloud.json` before the session starts (see the
`e2e-playwright-testing` skill).

## Ground rules for every persona

1. **Stay in character.** Use only what that person would know. Do not read application source
   (`apps/`, `packages/`, `crates/`, `tools/`). Read this file, the "Report format" section of
   `docs/persona-reviews.md`, and nothing else in the repository unless your own file says you may.
2. **Do not change the repository.** You review; you do not fix.
3. **Write in Dutch, as the real Product Owners do**, unless a task says otherwise. Expect the
   tickets in English, and say when they are not.
4. **Only the Jira stand-in.** If "Sign in with Atlassian" shows a real Atlassian login or consent
   page instead of coming straight back as Test User, stop at once and report that the setup is
   wrong. Never create a ticket anywhere but `localhost:8095`.
5. **No real personal data, ever.** With the real model, what you type goes to Anthropic. When a
   task tests the personal-data warning, use obviously invented values (an `example.org` email, the
   test BSN `111222333`), never a real person's.
6. **Know your mode.** In mock mode, skip the tasks marked _(real model only)_, and judge the
   screens around the assistant's text, not the text. With the real model, send at most 30 messages
   to the assistant in the whole review, and give the count in your report.
7. **Seeing what Jira got.** The stand-in has no Jira page, so the "open in Jira" link goes nowhere.
   Opening `http://localhost:8095/__mock/issues` stands in for opening the ticket in Jira: it lists
   every ticket created, with its project, type, epic (`parent`), labels and description. Read the
   description as the text a developer would read, not as JSON, and say in your report that you did
   this.
8. **Think aloud, in character.** Write what you expected before each step and what actually
   happened. Quote the screen's wording exactly when it matters.
9. **Time-box.** Stop a task that is clearly stuck after a few honest attempts, and record where.
10. **Say what you observed and what you only suspect**, and **report what worked too**.

## Report format

Use the format in `docs/persona-reviews.md` ("Report format"). Start the verdict with the mode you
ran in. With the real model, add this section after "Missing":

```
### The tickets
For each ticket created (or the drafts you gave up on):
- **<Jira key or "not created">: <title>** (<type>, <epic>)
  - Would I put my name to it? Yes / With changes / No
  - What the assistant added that I never said: <quote, or "nothing">
  - What it left out or got wrong about the product: <...>
  - In English, and good English? <...>
  - Turns it took: <n>, of which questions I thought unnecessary: <n>
```

## Running them

In Claude Code, ask for one by name ("use the `persona-po-box-new-owner` agent to review PO Box in
mock mode"). To turn the reports into a plan, have the main session merge them: separate what the
**screens** get wrong from what the **assistant** gets wrong (the prompt, in `po-box-server`), since
they are fixed in different places, and rank by how badly a Product Owner would be stopped.

The stand-ins keep everything in memory: restarting `jira-mock` clears the tickets.
