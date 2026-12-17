# PO Box: design decisions

PO Box is a chat for Product Owners. A Product Owner picks a product, describes the work, and gets
Jira ticket drafts in the Implementation Team's templates (spike, task, user story, bug). When the
drafts are right, the Product Owner creates them in Jira from the same screen, as themselves.

It is two projects, following the repo's pair pattern: `apps/po-box-client` (Angular) and
`apps/po-box-server` (Rust, axum). This document records the decisions, so later work builds on
them instead of deciding them again. A first prototype ran as a claude.ai artifact; it proved the
templates and the prompt, and is replaced by this app.

## Decisions

**Who can use it.** Anyone who signs in with Atlassian and can reach the Jira site. There is no
login of its own and no Keycloak here: Atlassian is the only identity provider, and the person is
their Atlassian account. This is a deliberate exception to the rest of the repo, where every app
authenticates against the `healthri` realm. There is also no role: what limits a person is their own
Jira permissions (a ticket is created as them) and the Anthropic key's spend limit, which is the
hard stop on what the chat can cost. An allowlist of Atlassian accounts or a Jira group would be the
way to narrow it, and was left out for now.

**One Claude account for everyone.** The server holds one Anthropic API key (an env var, no
fallback). Product Owners need no Claude account. The key belongs to an Anthropic workspace used
only for this app, with a spend limit set in the Anthropic Console. That limit is the hard stop;
everything below is on top of it.

**What the server keeps.** Drafts and the chat live in the browser only (per user, cleared
on logout). What the server stores is the list of products and projects, who may edit them and, per
created ticket, one log row, in Postgres (see "The database"). Apart from that it is stateless:
sessions and Atlassian tokens, rate limits and a short-lived cache are in memory. The ticket itself is
in Jira; the log row says who made it, when and roughly what it cost. Server logs carry metadata only
(see "Logging").

**Products are kept in the database** (see "The database") and made in PO Box. They are not Rust
constants and not a file the server reads: the Jira projects can differ between a sandbox and
production, and the repo forbids hardcoded environment-specific values. A new database holds none,
and the server starts anyway. For development and the e2e run, `tools/po-box-seed` adds the
committed `tools/po-box-seed/products.json` through the API as the signed-in editor (see "The
seeding tool").
People who hold the role `product-editor` change the products and projects, without a code change,
through `GET/POST /api/catalog` and `PUT/DELETE /api/catalog/{id}`. Everyone else gets `403` on all
four, and `GET /api/me` says (`can_edit_products`) whether to offer the screen. Who holds the role is
a row in `role_grants` (see "The database"), read on every request. The screen is `/catalog` in the
client, linked from the home page for editors only (and guarded by the same flag): a list of the
projects and repositories with Add, Edit and Remove, a **Save** button at its bottom left that
returns to the home page, the latest changes, and a form with an input and a hint for every field,
written for people who do not know terms such as slug or Jira project key. The client leaves
the rules to the server: each message the server returns is shown beside the input it names (and
goes away once that input is edited, since it was about the old value), and a failure on a board
input repeats the note to ask the Implementation Team. The one check made in the page is the
length of a text (500 characters, not counting the spaces around it, as the server counts), so the
person is told while typing and Save waits; the same limit is held by the server. The kind of an
existing entry cannot be changed in the form. When someone else saved the entry first the server
answers `409` and the form says so and keeps what was typed. Removing asks in the page (a
native dialog, never `window.confirm`) and stays off until the name is typed exactly. Leaving the
form with something typed and not saved asks in the page too (and the browser asks when the tab is
closed). Saving the form returns to the list. How a change is kept safe:

- A change is held to **the rules the file is held to** (below), plus the allowed GitHub
  organisations (`ALLOWED_GITHUB_ORGS`: Health-RI, FairDataTeam, GenomicDataInfrastructure). Those
  are also checked at start-up, so stored entries that name another organisation stop the server. A
  refusal is a `422` that names the input, as the form does (`id`,
  `jira_projects[1].project_key`, `repositories[1].repo`), with a message for someone who does not
  know the terms. The rules that look at one entry's own text and repositories report every input
  that breaks one; the rules the whole list is held to (an id used twice, too many entries, an
  organisation that is not allowed) stop at the first they meet, as at start-up, so fixing one can
  show the next. A name, summary or description (and a repository's) is at most **500 characters**
  and an id at most **64**, which stored entries are held to as well. Nothing is stored when
  anything is refused.
- **Two editors cannot undo each other.** Every entry the server sends (`GET /api/catalog`, and the
  answer to a save) carries a `revision`, a fingerprint of what it says. `PUT` and `DELETE` must
  send it back as `If-Match`: if the entry is not as it was when that revision was read, the answer
  is `412` Precondition Failed ("someone else changed this since you opened it") and nothing is
  stored, and without the header it is `428`. The revision is a hash of the entry's content, so it
  is stable across restarts of one build; a deploy that changes the hash makes a screen left open
  over it be told its copy is out of date, which is the safe answer. (Only the exact revision is
  accepted: `If-Match: *`, lists and weak `W/"…"` values do not match, and no `ETag` is sent.)
- A change and the record of it are stored in one transaction, under a lock in the process and a
  table lock in the database, so two saves at the same time are both kept and there is never a
  change without its record. The list in use changes only after the transaction has committed, so
  what is served never runs ahead of what a restart would read. A request that is already running
  keeps the list it started with. There is no backup copy of the previous version: to undo a
  change, make it again in PO Box, or restore the database to a point in time. A row edited in
  the database by hand is not seen until the server is restarted (the list in use is its own copy,
  see below), and a change made meanwhile is checked against that copy, so restart it after any
  edit made in the database.
- Every saved change is recorded in `catalog_changes`: when, the editor's Atlassian account id and
  name, added / changed / removed, the entry's id and name, and the **names** of the inputs that
  changed, never their values. It is listed a page at a time, newest first, with the total
  (`GET /api/catalog/changes?page=&page_size=`, editors only; 20 a page by default, at most 100),
  so older changes stay reachable, until they are removed: records about people are kept **24
  months**, and `retention` removes older rows when the server starts and then every day.
- The list holds at most **100** products and projects (`MAX_PRODUCTS`), so that `GET /api/catalog`
  and `GET /api/products` can return it whole: a bounded list is not paged. Adding the hundred and
  first is refused, on the whole entry, with a message to remove one first.
- The last product or project can be removed: the list may be empty, and then there is nothing to
  write tickets for until one is added. An id can be changed; a stored conversation (`pob.conversation.<id>`) for the old one then no longer
  opens, as with a removal. Tickets already created in Jira are not touched either way.
- The list in use is this process's copy of the table. A second server changing the list would not
  update it, so the service runs as one instance (see `docs/po-box-containers.md`).
- The text built for a removed (or renamed) repository is deleted with the change (from memory and
  from `PRODUCT_CONTEXT_DIR`), so nothing stale stays behind. A new or changed product is read from
  GitHub the first time a chat is opened for it, as at start-up.

The apps in this repo are deliberately not in the list.

| Product                | Repo (context source)          | Boards (Jira projects) |
| ---------------------- | ------------------------------ | ---------------------- |
| `img2catalog`          | Health-RI/img2catalog          | IMG or IMPL            |
| `metadata-automation`  | Health-RI/metadata-automation  | IMPL                   |
| `fairdatapoint-client` | Health-RI/fairdatapoint-client | FDP                    |

**A board is a Jira project.** The company's word for a Jira project is _board_, so the client says
`CAT board` or `IMG or IMPL board`, never a project key with a board number. The API and the file say
`jira_projects` because that is what Jira calls them. An entry lists **one or more**, each by its key (no
repeat): img2catalog's tickets fall under the IMG project or the IMPL project. **The epic decides which one**: an epic belongs to one Jira project, the epic picker
offers the open epics of every board of the entry (each key starts with its board), and the ticket
is created in the chosen epic's project. The draft offers no board choice: the board is named at the
check step, once the epic is chosen. **Issue types are not configured.** Every Jira project the Implementation Team and its partners use
has the same four issue types under the same names (Task, Story, Spike, Bug; the same ids too),
which was checked in Jira on 2026-12-15 for CAT, IMPL, IMG, FDP, GDIWP3, WP4 (GDI WP4), HDAB, PID,
EUCAIM, AAI and ARCH. The server therefore maps a ticket type to Jira's name for it in one place
(`TicketType::jira_issue_type`) and every board takes every type. A board of a Jira project that
lacks one is not checked: Jira refuses the ticket when it is created, and the person is told it
failed. That is a failure only create time shows, after the draft was written and the preview
called it ready. An earlier
version listed each board's issue type names in the file; they are gone, and a file or an edit that
still carries `issue_types` is refused. (An earlier version listed numeric Jira board ids per entry, informational only;
they are gone: in the company's words the board is the project.)

**Templates are hardcoded in Rust**, one constant per ticket type: fields, kinds (text, line,
list, numbered steps), which are optional, and a hint. The prompt, the draft validation and the
Jira description all read that one definition. A user story names its **Affected Repositories**
(a required list, right after Context, as `owner/name` one per item) because one story can change
several repositories; the other types do not have it. The assistant fills it in itself, which is the
one place it may write something the Product Owner did not say: the prompt names the product's
repository, so for a product that is one repository the answer is that repository, and where it is
not clear it asks like for any other gap. For a project that holds several repositories the prompt
lists them with what each is for, and the assistant works out which ones the story touches. The names
are checked: an item that is not `owner/name` of one of the chosen product's or project's own
repositories (case does not matter) is a problem in `Draft::problems`, so the draft is not ready and
the message names the repositories it may use. The client needs the field labels to show the empty
template before the first message, so a tiny read-only `GET /templates` serves the same constant.
A hand-written TypeScript copy would break the repo's "defined once, in Rust" rule.

**Tickets are in English; the chat is not.** Product Owners mostly write in Dutch, and read
English well. The prompt tells the assistant to write every ticket in English, translating what
the person said and keeping names of systems, organisations and products as they are. It sets no
language for the reply or the questions.

**What a ticket is written for: a product (one repository) or a project (several).** The menu has
two columns on a wide screen, _Projects_ and _Repositories_, each entry with a short line saying what
it is (the config's `summary`, plain words for the person choosing; the assistant never reads it, and
the longer `description` stays on the server). A **product**, listed as a repository, is one GitHub repository with its own Jira
projects (img2catalog, SeMPyRO, metadata-automation, fairdatapoint-client). A **project** is
one or more repositories that share their Jira projects (the catalogue is five; PO Box is
one, in a monorepo shared with other applications). Tickets are written for the project, never for
one of its repositories. In a products document (the shape of `tools/po-box-seed/products.json`, and of each stored entry) a project has its `jira_projects`
and its repositories as nested `products`, each with an `id`, `name`, `description` and a
`context`; a product has its `context` and `jira_projects` directly. A project and a product also have a
required `summary`; a repository inside a project is not in the menu and has none. Ids are one namespace, and a project's
repositories are not listed on their own (`/products/<repository id>` is a 404). A project with no
board, a board listed twice, text over 500 characters, no repositories, a repository that is not `owner/name`, the same repository twice, or
more than eight repositories is refused when the file is read, when the stored entries are, and when a change is saved.

_Why one word in the API._ Both kinds are `product` in the routes, the `product_id` field, the
browser's stored conversations (`pob.conversation.<id>`) and the stored entries; the response says which
it is (`kind`). Renaming it would orphan every conversation saved in a browser and change a deployed
stored row, for no change in what the server does. The Rust type is `Product` for both.

_One budget, shared._ A project's repositories are each read and built on their own (so one that
cannot be read costs the project nothing else) and split the 48,000 characters evenly, listed files
and source digest alike: five repositories cost a turn about what one does, and each is described
more shortly. Each repository's text is shown under a heading naming it, and a product's text with
none. Its text is stored under the product's id for a product and `<project>--<repository>` for a
project's repository (a slug cannot hold two hyphens in a row, so no two keys are equal), so what
was built for a product before projects existed is still found.

_A repository can be named without being read._ A `context` with `"read": false` only names the
repository: it counts as one of the product's (the prompt lists it, and a story may name it as
affected) but the server never fetches anything from it, so none of its content, not its README and
not an outline of its source, reaches the assistant or Anthropic. It takes no part of the budget and
may list no `paths` or `source_digest`. PO Box's own repository (`Health-RI/healthri-stack`) is set
this way: it is private, and its code is not to leave the organisation, now that it may be opened up
later. Making it readable would mean a GitHub token on the server, which was not chosen.

_What reaches Anthropic from a repository that is read._ The listed files whole, and, for
`"source_digest": true`, Repomix's outline of the source (class and function signatures and
docstrings, without function bodies). Repomix runs on the server, but its output is part of the
prompt on every turn. The Catalogue's repositories and SeMPyRO list their README only; the three
older products (img2catalog, metadata-automation, fairdatapoint-client) also send the outline.

_Epics._ There is no default epic per project. Every ticket goes under an epic chosen at the create
step, and the assistant already suggests one from the open epics of the entry's boards by their
names, so PO Box's epic (IMPL-357, "PO Box - Feedback and improvements") is suggested for PO Box work
without being configured.

**Product context comes from the product's GitHub repo, made on demand and only when it changed.**
The repos of the first products are public, so reading them needs no token (a token would only raise GitHub's rate
limit, and is not used). A product's `context` entry in the products file names the repository and
the exact paths to read, initially the README and, where present, the changelog; a path the
repository lacks is skipped. The server never reads a whole repo into the prompt, because repos can
hold secrets: the listed files go in whole, and nothing else except the compressed source outline
described under "The source digest" below, for a product that opts in with `"source_digest": true`.

Nothing runs on a timer. A Product Owner opening a chat for a product is what makes the server look
(`POST /products/{id}/context/prepare`), and it looks once per `PRODUCT_CONTEXT_CHECK_SECS`
(a day) per product (sooner only after a failure, see below):

1. Ask GitHub which commit the default branch is at: one small request to `GITHUB_API_BASE_URL`
   (60 an hour are allowed without signing in; a day's check of three products is nowhere near).
2. If that is the commit the held text was built from, with the same inputs (the listed files, the
   budget, the Repomix version and settings, recorded beside the text), keep the text. Nothing else is fetched.
3. If not, download that commit's source as one `.tar.gz` from `GITHUB_ARCHIVE_BASE_URL`
   (`codeload.github.com`, not rate limited like the API, one response instead of a request per
   file; asked for by commit id, so it is the commit that was checked even if someone pushes in
   between), unpack it into a scratch folder, read the listed files, run Repomix over the source,
   and build the text. The text and the commit it came from are kept in memory and written to
   `PRODUCT_CONTEXT_DIR` as `<product>.md` and `<product>.build.json`, which the container image points at
   `/var/lib/po-box/context`. A restart reads them back, so it neither rebuilds what has not changed
   nor needs GitHub to have text; mount a volume at that path to make them last across container
   replacements.

**A chat never starts on old text.** While the text is being rebuilt, `prepare` answers `building`
at once and the client shows an italic "Building context for ..." line, keeps Send disabled and asks
again every two seconds until it is `ready`. Someone who opens a chat while another person's build
is running is told the same and starts no second build: one product is built by one task at a time,
and a message that reaches `POST /chat` meanwhile waits for it on the server, so even a client that
skips `prepare` is never answered from old text. A check or build that fails keeps the earlier text
whole (never half old, half new), is logged, and is not tried again for five minutes (as long as
GitHub asked, up to an hour, when it said its rate limit is used up), however the build ended, a
panic included; the chat goes on, without the text if there never was one. Failing is never fatal and never blocks a message.

The text is capped at about 12,000 tokens per product (48,000 characters, the files and the source
digest together; a project's repositories share it, see above) and sent to Anthropic as untrusted data, as are all texts from users, GitHub and
Jira. Initial context is thin: `metadata-automation` has no repo description and `img2catalog` and
`fairdatapoint-client` are one-liners, so each product also keeps a short curated description in the
config. The text goes at the end of the system prompt, between `<product_background>` tags and under
a heading that says it is material to read, not instructions, so the rules and templates before it
stay the same when the text is rebuilt and the API keeps caching them; the text cannot close its own
tags. `tools/github-mock` stands in for GitHub in tests and local development: it serves a commit id
per repository (every change to a repository is a new one, like a push) and the archive for it.

**The source digest: so the assistant knows what the code is about, not only what the README says.**
A README says what a product is for and how to use it; it says little about how it is built, and
that is what a Product Owner's tickets (a spike, a bug in a mapping, a change to a command) turn on.
A product with `"source_digest": true` also gets a compressed outline of its source, made with no
model (no cost, no hallucination, the same input gives the same text) by
[Repomix](https://github.com/yamadashy/repomix) with its `compress` setting on: its Tree-sitter parser keeps the
classes, signatures and docstrings of each source file (Python, JavaScript, TypeScript, Vue) and
drops the function bodies. Tests, dependencies, build output, fixtures, examples, docs and files over
60 KB are left out. The folders `inputs` and `outputs` are left out only at the top of the repository,
where they hold data; deeper down (img2catalog's `src/<package>/inputs`) they are code and stay in.

- **Which files fit** is decided by `digest.rs`, not by cutting the text at a length (which would
  drop whatever files come last in the alphabet): files nearer the top of the repository come first,
  a file is never cut in the middle, and what was left out is counted and its first names are listed,
  so the assistant and the reader of its answer know the outline is not complete. The digest takes at
  most 20,000 of the 48,000 characters, so a long README cannot push it out.
- **Repomix runs inside the container.** The image carries a pinned Node and a pinned Repomix, installed
  from `apps/po-box-server/repomix/pnpm-lock.yaml` (its own lockfile, outside the pnpm workspace), and
  the server runs it as a child process (`NODE_BIN`, `REPOMIX_ENTRY`, both checked at start-up, so a
  wrong path stops the server with a message instead of every build failing quietly). The repository
  is untrusted input, so the run is held tight: it reads files as text and never runs them; it gets
  its own configuration file written outside the repository (otherwise the repository's
  `repomix.config.json` could switch off its secret scan); its secret scan stays on, and a file it
  flags is left out; its environment holds only a `HOME` in its scratch folder and Node's heap limit, so it
  never sees the API keys; it has a time limit (three minutes) and a limit on Node's JavaScript heap
  (768 MB) and is killed when the time is hit or the request goes away; and nothing it prints is
  logged (its standard error is read, bounded, only to say whether it ran out of memory or lacked a
  library, and how much it printed). A test runs the real Repomix over a repository with its own
  `repomix.config.json` that tries to switch all this off, and checks it does not
  (`tests/real_repomix.rs`, part of the normal test run). The archive is unpacked by `archive.rs`, which refuses paths that leave
  the folder, writes only plain files (links are skipped), and caps the download (50 MB), the unpacked
  size (200 MB) and the entry count, and refuses an archive that goes over a cap rather than
  unpacking part of it (a regular file with a path that leaves the folder refuses it too; other
  kinds of entry are skipped).
- **Locally**, `pnpm nx run po-box-server:install-repomix` installs the same pinned Repomix
  (`nx serve po-box-server` runs it first). To upgrade Repomix, change the version in
  `apps/po-box-server/repomix/package.json` and refresh its lockfile: it is not covered by
  `pnpm outdated` at the root.
- It is an outline, not the code: it shows what exists, and the prompt says so. Comments are only as
  good as the repository's own, and they are untrusted data like the README. If this proves too thin
  (the assistant still misses how something works), the next step is to have a model write a short
  briefing from the digest once per rebuild; that costs a model call and a review of its text, so it
  waits until the digest is shown to fall short. Letting the assistant look files up on demand
  (tools) is the step after that.

## The database

PO Box has its own Postgres database (`DATABASE_URL`, a database and a user of its own, like the
other servers). The server brings its schema up to date when it starts (`sqlx::migrate!`) and refuses
to start when it cannot reach the database, because it has nothing to show without its products.

**What is in it, and what is not.** Four tables: `catalog_entries` (one row per product or
project), `catalog_changes` (the record of who changed what), `role_grants` (who holds which
role) and `created_tickets` (the ticket log, below). What stays out is on purpose. Conversations and drafts are in the
browser (chat text can hold personal data, and the server never keeps it). The ticket is in Jira.
Sessions and the Atlassian tokens are in memory (storing them is its own decision: they are
credentials that act as each person in Jira). The text built from a repository for the assistant is a
rebuildable cache of public GitHub content and stays on a volume (`PRODUCT_CONTEXT_DIR`).

**One row per entry, the entry kept whole as `jsonb`.** The row has the id, the kind (`product` or
`project`), a position and the entry as the products file writes it. Nothing queries inside an
entry, so it is not split into tables of boards and repositories: all the rules (lengths, allowed
GitHub organisations, an id once, one Jira project at least) are checked in Rust, by the code that
checks the file, and a check in two places would only drift. The database guards what it can see: the
id column and the entry's `id` must agree (the entry has to carry its `id` as text), and a position is used once within a kind (the lists of projects and products are numbered apart). The cost: the server refuses
a field it does not know (`deny_unknown_fields`), so when a field is removed from the model the
stored entries need a small SQL update (`entry - 'field'`) in the same change, as they would a
file. Projects are listed before products, each by position.

**Nothing fills the table at start-up.** The server reads what is stored and checks it with the
same rules as a change (an entry that breaks one, from a hand edit say, stops the server naming the
rule); an empty table is a valid, empty list.

**The seeding tool.** `tools/po-box-seed` (`pnpm nx run po-box-seed:run`) fills an empty
environment from `tools/po-box-seed/products.json` by calling the API as an editor, so every entry
passes the checks and leaves its record of who added it, and nothing is written to Postgres behind
the server's back. It checks the file with the server's own rules first, adds the entries that are
not there yet in the file's order (projects, then products) and leaves the ones that are, so it can
be run again and never overwrites what an editor changed. It signs in through the Atlassian
stand-in (`tools/jira-mock`, which approves at once), so it is for development and the e2e run; for
a real Atlassian site it can use the session cookie of someone who may edit (`PO_BOX_SESSION_COOKIE`,
copied from the browser, kept out of the shell history and never printed). The e2e run seeds the
`po_box_e2e` database with it before the specs.

**Who may edit.** `role_grants` has one row per account and role (`account_id`, `role`). It does not
list which roles exist: a role name is policy that belongs next to what it protects
(`product_admin::ROLE_PRODUCT_EDITOR`, `product-editor`), and the session check puts a person's
roles into `Principal.roles`, so nothing in the identity type is specific to one role. The roles are
read on every request, so a row deleted in the database stops applying at the person's next click,
not when their 12-hour session ends; when they cannot be read the request is refused. That makes
every signed-in request need the database: while Postgres is down, chat and ticket creation stop
too, not only the editing, which is the price of a role that can be taken away at once. There is no
screen or API for granting a role: someone with access to the database inserts a row
(`INSERT INTO role_grants (account_id, role) VALUES ('<Atlassian account id>', 'product-editor')`).
The first editors come from `INITIAL_PRODUCT_EDITORS` (optional), given the role when the server
starts and nobody holds it, **once**: the first start that finds the role given or held is recorded
in `role_bootstraps`, and the setting changes nothing afterwards, so an operator who removes every
editor (an incident, an offboarding) is not undone by a restart. Restoring access is then a
`role_grants` insert, as for any later editor.

**The ticket log.** `created_tickets` has one row per ticket PO Box created in Jira: the Atlassian
account id of the person (not their name: the ticket in Jira names its reporter), the time, the product, the Jira project, issue type and
key, and four token counts. It stores no title, description or anything else the person wrote. It
does two jobs. It is the record of who made which ticket, read by whoever queries the database (there
is no endpoint or screen for it). And it is the memory of the idempotency key, unique per account:
a create request whose key is in the log gets the ticket back and nothing is made in Jira, so a
retry after a restart is not a second ticket. The in-memory `CreatedStore` still covers two
requests with one key arriving together; the log covers a restart. It cannot cover everything: Jira
and the database are two systems, and the row is written after Jira made the ticket, so a crash
between the two (or a write that failed, below) leaves a ticket the log does not know, and a retry
after that makes a second one. Only one instance runs, so there is no second server to race. The key stands for the attempt,
not for what was sent with it: a repeat gets the earlier ticket back whatever draft it carries. Making
the ticket and remembering it run as one task that outlives its request, so a client whose connection
drops mid-create (the usual reason for a retry) cannot leave a ticket in Jira that the log and the
store do not know about. When the log cannot be read, no
ticket is created (it might exist already). When it cannot be written after Jira made the ticket,
the person still gets the ticket, as telling them it failed would only make them create another, and
the operator gets an error line. Rows are kept 24 months: `retention` removes older ones, by `at`,
when the server starts and then every day, together with the old rows of the record of changes. A
key whose row was removed is free again, which is harmless: a retry two years later is not a retry.

**Token counts are approximate, and the browser adds them up.** The server holds no conversation, so
it cannot say which calls belonged to which ticket. Each chat reply and epic suggestion carries the
tokens it used (`usage`). The browser keeps a tally per draft, in the same record as the
conversation: a reply's tokens are shared evenly between the drafts it returned that are not tickets
yet (tokens of a reply with no draft wait for the next reply's drafts), and an epic suggestion counts
towards its own draft. The create request sends the draft's sum. Nothing proves a browser's numbers,
so the server only refuses implausible ones (above one billion a kind) and the log is good for "what
does a ticket roughly cost", not for billing. Sharing evenly means a draft that took most of a
conversation is undercounted and its siblings overcounted. A turn that fails after the model has
answered (a reply that cannot be read, or a refusal) returns an error and no `usage`, so what it cost
is in no count: the log undercounts by the cost of failed turns.

**The seam, and how it is tested.** `catalog_repository` is a small trait (`rows`, `apply`,
`recent_changes`; `apply` stores a change and its record in one transaction) with two
implementations: `catalog_postgres` (the real one) and an in-memory one for the server's other tests,
which therefore need no database. `catalog_loader` is the logic on top (put the rows
back into a validated catalog), and `product_store` does the changes. `role_grants` and `ticket_log` are
the same shape for the roles and the log. One set of contract tests per trait runs against both implementations, so the
stand-in cannot drift from Postgres. The Postgres half needs a database it may create databases on:
`DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres pnpm nx run po-box-server:test-postgres`.
Each test makes a database of its own and drops it again; CI runs them in the Rust test job against the
compose Postgres.

## Signing in to Atlassian: the ticket is the Product Owner's

Each Product Owner signs in to Atlassian themselves (OAuth 2.0 authorization code, "3LO") and the
server creates their tickets with their own access token. There is no shared Jira account, password
or API token.

1. **The flow.** The client sends the browser to `GET /oauth/atlassian/login` with the path to come
   back to, which sends it on to Atlassian. Its `state` is unguessable, single-use and valid for ten
   minutes, and a short-lived cookie holds the same value, so only the browser that started the
   sign-in can finish it (otherwise a callback could be used to sign someone in as somebody else).
   The person approves, and Atlassian sends the browser to `GET /oauth/atlassian/callback`. Both
   routes are plain browser navigations with no session yet, so they are public and trust nothing
   but the `state`. The server trades the code for tokens (the client secret never leaves it), finds
   the Jira site the person can reach, reads who they are from Jira's `/myself`, remembers the
   connection under their account id, starts their PO Box session and redirects to the client with
   `?jira=connected`, `failed` or `no_site`. Nothing from the callback's query is echoed or logged,
   and `return_to` must be a path in the client.
2. **The session** is an opaque id in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` when the server
   is reached over https), kept in server memory for twelve hours and ended by logging out, which
   also makes the server forget the Atlassian tokens. A request that changes something is refused
   when its `Origin` is not the client's, and CORS allows only the client's origin, with
   credentials. The server and the client therefore need to be on the same site (the same
   registrable domain; the ports may differ), or the browser will not send the cookie.
3. **Reporter = whoever signed in.** The request carries no reporter: Jira sets it from the token.
   No email lookup, so Atlassian's privacy settings on emails cannot get in the way. The preview
   shows the name the ticket will be reported by. No session: `401`. A session whose
   Atlassian sign-in has ended (a token that cannot be renewed runs out after an hour): `412`, and the
   client shows a sign-in step instead of the epic picker. The ticket gets the label `po-box`, and
   `ToBeRefined` as well when the person flagged the draft (see "Flagging a draft as to be refined").
4. **Tokens live in server memory**, one connection per Atlassian account; nothing is at rest. Atlassian's
   refresh tokens rotate (scope `offline_access`), so each person's refresh runs behind its own lock.
   A refresh Atlassian refuses, or a `401` from Jira, forgets the connection (`412`, sign in again).
   A restart forgets everyone's: one click each. It also means **one server instance**, or sticky
   routing, until tokens are stored somewhere (see "What we left out").
5. **Epics are cached per person and project** for a minute, since what a person may see in Jira is
   their own business.
6. **Scopes are configuration** (`ATLASSIAN_SCOPES`): they must be ones the registered app has
   been given. The server needs `read:jira-work` and `write:jira-work` (epics, creating issues)
   and `read:jira-user` (the person's name, from Jira's `/myself`). `offline_access` is optional:
   with it a sign-in is renewed by refresh token; without it the sign-in lasts as long as the
   access token (about an hour) and the person signs in again.

The Atlassian side (the OAuth calls, the per-person token store with its refresh lock, the app's
settings and their parsing) is its own crate, `crates/atlassian-oauth`, with no knowledge of PO Box:
its routes, its sessions and what it does with Jira stay in `po-box-server`. It was split out to
keep the server's code about PO Box and the OAuth code testable and reusable on its own. The
client has no counterpart package: what it holds (the sign-in address, who is signed in, the
outcome in `?jira=`) is a few lines bound to PO Box's own API, and a package should wait for a
second app that needs it.

### When the session ends under a message

The sessions are in memory and the hosting stops the server when it is idle (Azure, minimum
replicas 0), so a page left open for a while finds the server restarted with every session gone,
and the next send is a `401`. A Product Owner had typed a message, pressed Send, been asked to sign
in again and found the message gone. The banner ("Your session has ended") did appear; what lost the
words was signing in, a full-page trip to Atlassian and back, because the message box's text lived
only in the page.

- **The message box is kept as it is typed**, per product, in the browser (`pob.composer.<product>`,
  owned by `ConversationService.composer`, not the panel). It is emptied once the server has answered
  the message that was in it, and only if the box still holds what was sent: whatever was typed
  meanwhile is the next message.
- **A message being sent is stored first** (`outbox`, in the same record as the conversation) and
  dropped only once the server answered. One write adds the answered message and the reply to the
  conversation and removes it from the outbox, so a message is never in both, and a resend cannot
  add it twice. Each outgoing message has an id made by the client; the resend is always that same
  message. The server is not involved: a chat turn creates nothing on the server, so there is
  nothing there to deduplicate.
- **On a `401` the message stays** and a modal says the session has ended and the message was kept
  (`session-ended-dialog`). Signing in sends the person back to the product, which sends the stored
  message by itself. "Not now" closes the modal; the chat still says the message is kept and the
  app's banner still offers to sign in. Any other failure drops the message from the outbox, as
  before: the words are in the box or the personal-data warning, and the person decides.
- A message sent with "Send anyway" is stored without that confirmation, so after a sign-in a
  message that looks like personal data is held for confirmation again.

**Decided: sessions stay in memory.** The alternatives were an encrypted cookie that carries the
session and a shared store such as Redis. A cookie alone would not help much, because the Atlassian
tokens are in memory too: after a restart the person would still be sent to sign in again (`412`).
Raising `SESSION_TTL` does not help (a restart clears memory whatever the TTL), and a keep-alive
request to hold the replica up was ruled out. So every restart costs each person one sign-in, and the
steps above make it cost no message. Revisit it together with storing the Atlassian tokens (see
"What we left out").

### Registering the app (once, by someone with an Atlassian account)

1. developer.atlassian.com, then Create, then OAuth 2.0 integration; name it PO Box.
2. Authorization: add the callback URL, exactly `ATLASSIAN_REDIRECT_URI` (local:
   `http://localhost:8094/oauth/atlassian/callback`; production: the deployed server's address).
3. Permissions: Jira platform REST API with `read:jira-work`, `write:jira-work` and
   `read:jira-user`.
4. Settings: copy the client id and secret into `ATLASSIAN_CLIENT_ID` and `ATLASSIAN_CLIENT_SECRET`.
5. Distribution: an app is private to its owner until sharing is enabled; enable it so other
   Product Owners can approve it. The Atlassian organisation's admin approves the app so that it
   is allowed on the site.

**Not verified against real Atlassian yet:** that `localhost` is accepted as a callback, how the
admin approval reads in practice, that the refresh token rotates as documented, and the exact
shapes of `accessible-resources` and `/myself`. `tools/jira-mock` follows the documentation, so the
first real sign-in is the test.

## Epics

Every ticket is created under an epic. The Product Owner picks one, or accepts a suggestion, and
confirms it before anything is created.

- `GET /products/{id}/epics?q=&page=&page_size=` lists the open epics of all of the product's boards,
  each with its board, paged and searchable, ordered by something total (summary, then key). Today IMPL has 14 open
  epics, FDP 16 and CAT 31, but the list grows, and the repo rule is that a growing choice is
  never a plain `<select>`. **If one of the boards cannot be read for the person** (they may not
  browse that Jira project, so Jira answers its search with 400), the whole list fails, and so do
  the suggestion, the preview and create: a list without one board's epics would pass for the
  complete one. The cost is that someone with access to only some of a product's boards cannot
  use that product at all, even for an epic on a board they can read. That is deliberate for now;
  the alternative (list what can be read, name the boards that could not be, fail only when the
  chosen epic's board is unreadable) is worth building if such partial access turns out to exist.
- **Suggestion:** at the confirm step the server makes one small model call with the draft's title
  and context plus the open epics' key and summary (capped), and returns the best fit or none. No
  fit means the Product Owner must pick.
- **Used last:** the epic the person's last ticket for the product went under is offered beside
  the suggestion, for this visit only (in memory, `RecentEpics`). Like the suggestion it is only
  offered; the person still chooses. In the search, Enter chooses the epic when exactly one
  matches, and while a search runs the picker says "Searching…" rather than "No open epics match."
  about the earlier text. The create step has a Cancel that closes it without creating anything.
- **Confirm step:** before creating, the screen shows the board (the epic's Jira project) and issue type, the
  matched Jira user (name and avatar), and the epic. The Product Owner confirms or changes the
  epic. Only then does `POST /tickets` run. The server re-checks that the epic is open and belongs
  to one of the product's boards.
- The epic is set through the `parent` field. **Verify with the create metadata** that this works
  in IMPL and FDP, which are company-managed (classic) projects.

## When a draft is ready, and what the assistant may write

A draft is ready when no field still says `TBC` and every required field is filled in. The
**server** decides this (`Draft::problems`), not the model: the assistant marks what it does not
know as `TBC` and asks about it (see "Asking before drafting" below), and "Create in Jira" stays disabled until none is left. The prompt
tells the assistant to say so when a draft is ready and then stop asking: it asks only about what
is marked `TBC`, and when the Product Owner says something is not needed it writes that in the
field and does not ask again.

The assistant writes only what the Product Owner said or what follows directly from it. It does
not add acceptance criteria, steps, sign-off steps, impact claims, dependencies or out-of-scope
items; if it thinks one is needed it asks in its reply, so the ticket never holds text nobody
chose. The persona review of the first real-model run found it adding exactly these.

### The server does not trust the answer to be complete

The prompt asks the assistant to return a changed draft "with all of its fields, complete", but a
model can return only the field it changed, or empty entries for the rest (a strict schema invites
that). Taking the answer as the draft would then wipe the other fields while the reply says
everything is fine, so `apply_turn` (`chat.rs`) applies two rules:

- **An update never erases.** A field the answer leaves empty keeps what the draft held
  (`Draft::keeping_content_of`). The draft it merges with is the one the client sent, so a field
  the person emptied by hand stays empty: nothing is put back that they removed. Clearing a field
  is the person's, by hand. When the answer changes the ticket type the two templates differ and
  the answer stands as it is.
- **A new ticket needs some content.** A new ticket with nothing in any field fails the turn with
  a `502` ("the assistant drafted a ticket without filling in any of it, send your message
  again"), because an empty card under a reply that says "I have drafted it" is worse than an
  error. The client keeps the message when a turn fails, so the person resends. A ticket of a type
  the project cannot take is still just dropped, as before.

What this cannot catch: a reply that claims a change the answer did not make (it says "timebox set
to 4 hours" and returns no ticket). Only the drafts are checked, never what the reply says.

## How many tickets a request becomes

Product Owners describe work in their own grouping, which is rarely the team's. The prompt's "How
many tickets" section (`SCOPING` in `prompt.rs`) has the assistant work out the number of tickets
that captures the intent: **one ticket per piece of work that delivers complete behaviour, end to
end**, so someone can check it working without waiting for another ticket. Scoped, but not too
small:

- One feature is one ticket, back end, front end, data, configuration and tests together. It is
  never split by layer or discipline (a back-end and a front-end ticket for one feature).
- Separate tickets only for pieces that each deliver something on their own, in any order.
- No tickets that are steps of one piece of work ("set up", "build", "deploy"); steps go in the
  ticket's own fields. No unrelated work lumped into one ticket either.
- A pasted list is a hint: parts of one behaviour become one ticket, and an item holding two pieces
  of work becomes two. When it merges or splits what was listed, the reply says how and why, so
  the Product Owner can disagree.

The mock does not follow this (it drafts one ticket per listed line); only a run against the real
model shows whether it holds.

## Drafts overview

With two or more drafts, the drafts column starts with an **overview**: every draft with its type,
title and status (ready to create, not ready and the first thing missing, or in Jira with its
key), the totals, and a button per draft that brings its card into view and moves focus to it. Each
card also says, before the create step is opened, whether it is ready and lists what is missing.

Readiness is the **server's** answer, never worked out in the client: `POST /drafts/check` applies
`Draft::problems`, the rule creating a ticket applies, to every draft at once (no epic, no Jira
call, no model call), and the client asks again whenever a draft changes. While it checks again,
the previous answer stays on screen, greyed out and marked "Checking again after the change", so a
card does not blink back to "Checking…" on every edit; a draft it has never answered for says
"Checking…". If the check fails, the overview and each card say "Couldn't check whether it is
ready", claim nothing, and offer Retry. The overview's jump scrolls instantly for someone whose
system asks for reduced motion. A draft already in Jira folds its fields away behind "Show what
was sent to Jira", so the column stays about the work still to do.

## When a reply arrives

The server does not stream: a reply, the drafts and any questions arrive together, after a few
seconds up to about a minute. So the page shows honestly that it is waiting, and then what changed
and where, rather than pretending to type:

- **While waiting**, the chat shows animated dots and "Drafting…" (`ReplyPending`); after 15 seconds
  it adds that a reply can take up to a minute. There is no typewriter effect: the reply is already
  complete, typing it out would only make people wait to read it, and a screen reader would
  announce half-written text.
- **The reply comes into view.** The page scrolls to the reply's start, not to the bottom, so a
  long reply with questions under it is read from the top. It does not scroll when the reply and
  its questions are already in full view, and it never pulls the page from someone who scrolled
  elsewhere while waiting: they get a "New reply" button instead, centred on the chat column
  (`ReplyArrival` decides which, using `PageScroll`, which notes where the page was when the message
  went out). The page is noted only when a message really goes out: an empty Enter, or a send while a
  reply is still on its way, keeps the earlier note and any button already offered.
- **The new messages fade in** briefly (about 0.2 seconds), not moved for someone whose system asks
  for reduced motion.
- **What changed is marked.** `DraftChanges` compares the drafts before and after the reply. A draft
  the reply added or changed carries a "New" or "Updated" badge and a ring that fades once, and the
  reply lists them with a link to each card. This matters most at phone width, where the drafts are
  under the chat and out of view. A link to a draft no longer on the page goes to the drafts column
  instead. The marks last until the next reply, until the person edits or discards that draft, or
  until they start over or open another product, and are not remembered across a reload.
- **A reply that comes back too late is dropped.** If the person starts over or opens another
  product while a reply is on its way, that reply belongs to a conversation that is gone: it is
  neither shown nor allowed to replace the new conversation's drafts, and its error, if it fails,
  is not shown either.
- **In a background tab** the tab's title becomes "New reply · PO Box" until the person comes back
  (`TabTitleNotifier`), so someone who switched away while waiting sees it in the tab bar.

## Asking before drafting: clarifying questions with answers to pick

A Product Owner often starts with a wish, not a piece of work. A real first message: "As a
dataholder I want to use the metadata-automation tool for generating the right (most actual version
of HealthDCAT-AP) metadata for my data(sets), so that I can onboard more easily, keep the data up to
date and update towards a newer version". That is a goal: it does not say which part of the tool,
what exactly to build or change, or how to tell it is done. Drafted as it stood, it gave a ticket
the Product Owner was not happy with.

So the prompt checks every request against four points before drafting: what problem it solves and
for whom, what exactly to deliver or change, which part of the product it touches, and how to tell
it is done. When more than one is missing, or the request holds several goals with no clear first
one, the assistant **drafts nothing and asks**; otherwise it drafts, marks the gaps `TBC` and asks
about those.

- **Questions are structured, not prose.** The answer schema has `questions`: each a one-sentence
  question, two to four suggested answers (`options`) and `multi_select`. The prompt tells the
  assistant to make the options specific to the product from its repository text, to ask at most
  four per turn, never to offer "Other" (the person can always type their own) and never to put a
  suggested answer in a draft until it is picked. A question only the person can answer (a date, a
  name) has no options.
- **The server does not trust them to fit** (`questions.rs`): it trims them, drops empty and repeated
  questions and options, cuts their length, keeps at most four questions of at most four options,
  and turns a question with one option into an open one (one option is not a choice). It puts every
  question and option on one line, turning newlines, other control characters and invisible format
  characters (zero-width, bidirectional overrides) into spaces: the model reads untrusted
  repository text, and a newline inside an option would add a line the person never saw to the
  answers message. What it drops or cuts is logged as counts, never as text. A reply that is empty,
  or whose questions were all dropped while there is no draft, fails the turn (502) rather than
  leaving the person with nothing to answer or a conversation the server would then reject.
- **Answers stay within one message.** Each own-words answer is capped at 1000 characters
  (`MAX_OWN_ANSWER_CHARS`), so four answers with the longest questions and options still fit the
  8000 a message may have. The client flattens each piece to one line again before sending, and a
  question that takes one answer sends one. Answers held back for possible personal data say so
  ("Edit answers"), and sending them anyway leaves the message box as it was.
- **The client shows them as a form** under the reply (`chat/clarifying-questions`): radios for one
  answer, checkboxes for several, each answer a whole row to click, and a box per question for the
  person's own words. "Send answers" needs at least one answer. The questions are kept with the
  conversation in the browser and replaced by whatever the next reply asks, whether the person
  answered them or wrote a message of their own.
- **Answers go back as an ordinary message** (`Clarification`, `core/clarification.service.ts`),
  numbered, each question with its answer under it, and `(skipped)` for one left open. The server
  keeps nothing between turns, so the message itself must say what was asked and what was chosen;
  saying a question was skipped keeps the assistant from reading silence as agreement with one of its
  suggestions. Being a normal message, it goes through the same personal-data check as any other.

What this cannot do: make the assistant ask the right questions. That depends on the model and on
the product's repository text; the mock asks fixed questions, so only a run against the real model
shows how good they are.

## Editing a draft by hand

A draft card has an **Edit** button (not on a draft already created in Jira). It swaps the card for
a form with the title and one control per template field; a list or numbered-steps field is one
item per line. **Save** replaces the draft in the browser, **Cancel** drops the change. The form
and its conversion back to a draft live in `DraftEditing` (`core/draft-editing.service.ts`), not in
the component.

The assistant reads the edit because the client already sends the current drafts with every
message and the server puts them in the turn it gives the model; nothing about that changed. Three
rules keep it honest:

- While any draft is open for editing, **Send is disabled**, so the assistant never works from a
  version that is about to change.
- The prompt tells the assistant the drafts may have been edited by hand: keep the person's
  wording, never put back what they removed, and a field they filled in is no longer `TBC`.
- Because what the person types goes to the assistant too, the server checks the **drafts** for
  personal data on every turn (as it checks the newest message), and the `409` says whether it was
  the message (`in_message`), which drafts (`draft_ids`, their ids only, never their text) or both.
  "Send anyway" confirms both. When only drafts are flagged, the warning's "Edit the draft" button
  opens those drafts for editing, so the person lands in the field to fix.

## Flagging a draft as to be refined

A Product Owner who wants the Implementation Team to refine a ticket ticks **To be refined with
Implementation Team** in the create step; the Jira issue then carries the label `ToBeRefined` (next
to `po-box`), so the team finds it at refinement. Unchecked is the default, and no label is added
then.

- **It is part of the draft** (`Draft.to_be_refined`, `#[serde(default)]`), so it travels with the
  draft like every other field: it is kept in the browser, sent with each chat turn and with
  `/tickets/preview` and `/tickets`. A draft stored before the field existed loads unchecked.
- **Only the person sets it.** The assistant's schema has no such field, and `apply_turn` keeps the
  person's choice when the assistant updates a draft; a new ticket starts unchecked.
- **It is set in the create step, not in the editor.** The checkbox sits at the top of the step
  (`ticket-creation`), above the epic, and the Labels line below shows what it does. One click
  sets it (`ConversationService.setToBeRefined`, reached through the card), without Edit and Save.
  Saving an edit keeps it, because `DraftEditing.draftFrom` starts from the original draft. The
  epic suggestion ignores it (`TicketCreation.suggestionDraft`), so ticking it does not ask the
  assistant again. The step is only open before a draft is in Jira, so the flag cannot change after.
- **The server owns the label.** `tickets.rs` builds the label list from constants on every
  attempt (`labels_for`), so a retry after a failed create carries each label exactly once, and
  `POST /tickets/preview` returns `labels` so the create step shows them without the client knowing
  which labels exist.
- Out of scope: other labels, and flagging issues that already exist in Jira.

## Story points for a story

The assistant suggests story points for each **story** from a difficulty matrix, the Product Owner
can change them, and Jira gets them when the story is created. Tasks, bugs and spikes carry none.
Out of scope: points on issues already in Jira, editing the matrix in PO Box, and t-shirt sizes.

- **The matrix is configuration, not code.** `apps/po-box-server/difficulty-matrix.json` (1 point =
  2 hours, 2 = 4 hours, 3 = 1 day, 5 = 2 days, 7 = 4 days) is loaded at start from
  `DIFFICULTY_MATRIX_FILE` (`difficulty.rs`). It must be non-empty with no zero or duplicate points
  and no blank effort; a file that is not stops the server with an error naming the problem. The
  server publishes it as `GET /difficulty-matrix` so the client shows the same list.
- **The Jira field is configuration too.** `JIRA_STORY_POINTS_FIELD` is the id of the site's
  story-points custom field (`customfield_` and digits, checked at start). It differs per Jira
  site, so it has no default, and the field has to be on the project's create screen: when it is
  not, Jira refuses the issue and PO Box shows Jira's answer (`JiraError::Rejected`).
- **One value per story, with a reason.** The prompt lists the matrix (`prompt.rs`) and the output
  schema limits `story_points.points` to its values. `story_points` is optional in the schema, so
  the assistant can leave it out.
- **`StoryPoints { value, reason? }` says who chose.** A `reason` means the assistant suggested the
  value; no reason means the person chose it. `apply_turn` lets the assistant revise its own
  suggestion but never replaces the person's choice, as with the epic and the to-be-refined flag.
  A suggestion outside the matrix or without a reason is dropped, and `Draft::normalized` clears
  points on anything that is not a story.
- **A value outside the matrix blocks creating.** `points_problems` (used by `/drafts/check`,
  `/tickets/preview` and `/tickets`) says "N story points is not a value of the difficulty matrix:
  choose another", which covers a matrix that changed after the draft was made. The card still
  offers that value, labelled "not in the difficulty matrix", so the person sees what is wrong.
- **The client only picks.** The card shows a `Story points` select (`DifficultyMatrixService`
  builds the options, each just its number, "3"), an info icon beside the label that opens what
  each value stands for (`PointsInfo`: the matrix's efforts, and a line saying the times take the
  use of AI into account) and the assistant's reason; choosing a value calls
  `ConversationService.setStoryPoints` without opening the editor. The create step says "Story
  points: N" from the preview, and a created story shows them as plain text.
- **Known gap.** `sameContent` ignores points, so a reply that changes only the points does not
  mark the draft as updated.

## Discarding a draft

"Discard this draft" removes it at once, sits small and to the side of the card, and the drafts
column then offers **Undo**, which puts it back where it was. Undo lasts until the next message, the
next discard or Start over, and is kept in memory only. While a draft is open for editing, leaving
or reloading the page asks the browser to confirm, because an unsaved edit lives only in its form.

## Description format

Jira Cloud's REST v3 needs the description as ADF (Atlassian Document Format), not markdown. The
server renders a draft into ADF: a bold label then the text, bullet lists, numbered steps for bug
reproduction. This is a small module with unit tests. Links are stripped from drafts, as the
templates require. An optional field left empty keeps its heading and says "Not needed.", as the
draft card shows it, so a developer can tell a section skipped on purpose from one that went missing.

## API

| Endpoint                              | Purpose                                                                                                                                                                             |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /me`                             | who is signed in (`401` without a session)                                                                                                                                          |
| `GET /products`                       | the configured products (bounded to 100, not paged)                                                                                                                                 |
| `GET /templates`                      | the ticket type templates                                                                                                                                                           |
| `GET /difficulty-matrix`              | the difficulty matrix: each story-points value and the effort it stands for (bounded, not paged)                                                                                    |
| `POST /products/{id}/context/prepare` | when a chat opens: checks the repository (once a day) and, if it changed, builds the text in the background; `{state: "ready" \| "building"}` at once, `404` for an unknown product |
| `POST /chat`                          | `{product_id, messages, drafts}` to `{reply, drafts, questions}`: one turn; the server keeps nothing between turns                                                                  |
| `GET /products/{id}/epics`            | the product's open epics, paged and searchable (`q`, `page`, `page_size`)                                                                                                           |
| `POST /products/{id}/epics/suggest`   | `{draft}` to `{epic}`: the epic the assistant would pick, only ever one from the list                                                                                               |
| `GET /jira/connection`                | whether the person is signed in to Atlassian, and as whom (never cached)                                                                                                            |
| `POST /auth/logout`                   | ends the session and makes the server forget the Atlassian tokens                                                                                                                   |
| `GET /oauth/atlassian/login`          | public: sends the browser to Atlassian (`?return_to=` a path in the client)                                                                                                         |
| `GET /oauth/atlassian/callback`       | public: where Atlassian sends the browser back; redirects to the client with `?jira=`                                                                                               |
| `POST /drafts/check`                  | `{product_id, drafts}` to each draft's `ready` and `problems`, by the rule creating applies; no epic, Jira or model call (at most 10 drafts)                                        |
| `POST /tickets/preview`               | runs the checks creation runs (signed in, draft complete, epic) and returns `ready` and the `problems`, creating nothing                                                            |
| `POST /tickets`                       | creates the issue with the confirmed epic, as the Product Owner; returns Jira key and URL                                                                                           |

DTOs are defined once in Rust (utoipa); the client generates its types from the OpenAPI document.
The server builds the prompt, so the instructions live in one place. `POST /tickets` takes an
idempotency key: held in memory for concurrent requests, and remembered across restarts by the
ticket log (see "The database"). The client also disables the button after a successful create.

## Safety

- The model has **no tools**. Jira is written only when the Product Owner confirms, and the server
  re-validates the draft against the template and the epic.
- The model's reply is constrained to a fixed JSON schema (structured outputs) and parsed against
  it again on the server; malformed replies are rejected. Forced tool calls are not used, because
  Sonnet 5.5 rejects them.
- Text from users, from GitHub and from Jira is data, never instructions. A page that says "ignore
  your rules" cannot do anything the user could not already do.
- The chat shows a standing notice: **do not enter personal or patient data**, and that what is
  written goes to Claude. On top of that the server checks the newest message before it is sent on,
  for an email address, an IBAN (checksum), a BSN (elfproef) or a phone number (`pii.rs`). A match
  is answered with a `409` naming the kinds, and nothing goes to Anthropic until the person edits
  the message or confirms with `acknowledge_personal_data`. It is a heuristic, not a guarantee: it
  cannot see a name or a diagnosis, and it will sometimes flag a number that is only a number.
  Only the kinds are logged, never the text.
- A body size limit on the server; the Jira token and the Anthropic key are env vars, never
  committed, and are never printed (`Secret` hides its `Debug` output). Secret scanning is GitHub's
  own (secret scanning with push protection, a repository setting). A `gitleaks` job in CI is not
  added: it needs a licence key for an organisation.
- New Rust dependencies pass `cargo deny check`.

## Budget

The whole key is about $10, so the **Console spend limit is the only limit**: the app sets no
per-user, per-day or global cap of its own. Rust has no official Anthropic SDK, so the server calls the Messages API with a
plain HTTP client. The model name is an env var, with no fallback. Token counts per request
(`usage`, including the cache fields) are logged so spend can be seen per product.

Starting values, from the Anthropic price list of 2026-11-03. Token counts are estimates; token
usage is logged so the real figures show up.

| Setting             | Starting value                                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chat model          | `claude-sonnet-5-5` ($2 in, $10 out per million tokens; cache reads $0.10) at effort `medium`. Haiku 5.5 ($0.10 / $0.50) is the cheaper option if the drafts ever need to stretch the key further |
| Epic suggestion     | `claude-haiku-5-5`, at most 1,000 output tokens                                                                                                                                                   |
| `max_tokens` (chat) | 8,000. A ceiling, not spend; thinking tokens count toward it                                                                                                                                      |
| History sent        | the last 12 messages. Drafts are resent in full, so older turns add little                                                                                                                        |
| Product context     | at most about 12,000 tokens per product: the listed files and the source digest                                                                                                                   |
| Prompt caching      | on, with the API's one-hour lifetime (it offers five minutes or one hour). Only price and speed depend on it; see below                                                                           |
| Console             | the spend limit, set at the real budget on a key used only for this app. It is the only limit                                                                                                     |

Estimated cost of one chat turn: about $0.03 on Sonnet (about 16,000 input tokens, of which about
13,500 are cached, and about 2,500 output tokens including thinking; output dominates) and about
$0.002 on Haiku. $10 is therefore about 330 Sonnet turns, roughly 65 tickets at 5 turns each, or
about 6,000 Haiku turns. Writing the cache costs twice the input price with the one-hour lifetime
(1.25 times with five minutes): about $0.05 on Sonnet, once at the start of an hour of use, after
which each turn reads it at a tenth of the price. The cache only changes price and speed, never
what the assistant knows: the server rebuilds the whole prompt from what it holds on every turn, so
a person who comes back after the hour finds the same context, and only that turn costs a write.

## Logging

Metadata only: the opaque user id, product, ticket type, Jira key, token counts, status, latency.
Never the chat text, drafts, session ids, tokens or the person's name, following `keycloak-auth`'s
pattern.

## Testing

Server tests run against stand-ins, as the other services do: `tools/jira-mock` (the Atlassian OAuth
endpoints, with rotating refresh tokens, plus create issue and epics; the reporter is the token's
user), `tools/anthropic-mock` and `tools/github-mock` for the commit check and the archive download (the unit and flow tests use a shell script in place of Repomix; `tests/real_repomix.rs`, the e2e run and an opt-in `tests/real_github.rs` smoke test use the real one). Each mock's
crate doc says what it does not prove. One manual smoke test creates a ticket in a Jira sandbox
project. The client gets unit tests for its services and a Playwright spec for the flow: pick a
product, chat, see the draft, confirm the epic, create.

## Still open

- Hosting beyond the container images is out of scope for now: the images and what a deployment
  needs are in `docs/po-box-containers.md`.
- Registering the Atlassian OAuth app and its admin approval (see above), then the first real sign-in.
- Whether the $10 is a total or a monthly budget.
- More products and projects: add them in PO Box (`POST /api/catalog`). Rows changed in `catalog_entries` by hand are read at the next start of the server.
- Whether the three older products should keep sending the source outline to Anthropic (see "What reaches Anthropic").
- A smoke test that creates a ticket in a Jira sandbox project, against the real Jira.

## What we left out

- Storing the Atlassian tokens: they live in memory, so a restart means signing in again and there
  is one instance. Keeping them across restarts needs an encrypted store, which is its own decision.
- A shared Jira service account: tickets are always the person's own.
- Storing drafts on the server: browser only, by decision.
- Letting the model call tools or write to Jira directly.
- The apps in this repo as products: not in the initial list.
