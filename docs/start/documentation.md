# Documentation

These pages are built with [MkDocs](https://www.mkdocs.org/) and
[Material for MkDocs](https://squidfunk.github.io/mkdocs-material/) from the Markdown in `docs/`.
They are versioned with the code, so a documentation change rides along in the same pull request
as the feature it describes.

## Local preview

```bash
pnpm nx serve docs
```

The site runs with live reload at <http://localhost:8090>. The first run installs the pinned
toolchain into `docs/.venv` with [uv](https://docs.astral.sh/uv/).

```bash
pnpm nx build docs
```

builds the static site into `dist/docs` with `--strict`: a broken link, a missing page in the
navigation or a missing snippet fails the build, locally and in CI.

## The toolchain

`docs/` is the `docs` Nx project. Next to the pages it holds the toolchain, which MkDocs leaves out
of the site (`exclude_docs` in `mkdocs.yml`):

- **`docs/pyproject.toml`** pins MkDocs, Material, glightbox and pymdown-extensions exactly, and
  **`docs/uv.lock`** pins everything they pull in, with hashes. `--locked` refuses to run when the
  two disagree. Upgrade with `uv lock --upgrade --project docs`, as a reviewable diff.
- **`docs/project.json`** defines the `build` and `serve` targets.
- **`docs/hooks/details_anchors.py`** and **`docs/assets/details-anchors.js`** make collapsible
  blocks linkable (see below).
- **`docs/assets/mermaid.min.js`** is Mermaid 11.17.2, copied from the npm package's
  `dist/mermaid.min.js` so diagrams render without a request to a CDN. To upgrade it, download the
  package tarball from the npm registry, check its `sha512` against the registry's `integrity`
  field, and replace the file.

The `privacy` plugin downloads the theme's font (Roboto) at build time and serves it from the site, so a
reader's browser never contacts Google Fonts.

## Adding a page

Create a Markdown file under `docs/` and add it to `nav` in `mkdocs.yml`. A page that isn't in
`nav` fails the strict build.

**Document as you build.** Add the documentation for a feature when you build it, not later.

## Writing so it reads

Write for someone who wants to understand what a thing is and what it does, before they need
to know how it is built. The package READMEs follow the same rules, since they are pages here too;
[UI components](../packages/ui.md) is the example to copy.

- **Start with what it is and what it is for, in plain words.** The first sentences say what a
  user of the app sees or gets from it. No code names, no package names, no history.
- **Name things by what they are.** Write "Save status", "the record form", "the schema list",
  not `SaveStatus`, `resource-editor` or `@health-ri/ui`. A code name appears only where a
  developer has to type it: in a code block, or in an "In code" column next to the plain name.
- **One idea per sentence.** Short sentences. No asides in brackets that carry a second idea; if
  it matters, it gets its own sentence.
- **An inventory is a table or a list**, with what each item is and when to use it, not a
  paragraph per item.
- **Say what it doesn't do.** Where the responsibility stops (what the app has to do itself) is
  often what a reader most needs to know.
- **History and reasons go last.** "Why it isn't a native datalist" and "which bug this fixed"
  belong in a "Details for maintainers" section at the end, not in the description.
- **Order a page by what a reader asks first**: what is it, what's in it, how do I use it, how is
  it tested, details.

## Structure

- **`start/`**: onboarding: setup, development, this page.
- **`development/<feature>/index.md`**: one folder per application or feature, holding its design
  decisions: what it is, what was decided and why, and how it was built.
- **`development/<feature>/remaining-work.md`**: the implementation tracker for that feature
  (see below).
- **`packages/`**: one page per shared package. The README stays next to the package's code and
  the page includes it with a snippet, so there is one copy:

    ```markdown
    ;--8<-- "packages/ui/README.md"
    ```

    Snippet paths resolve from the repository root. (To show the syntax itself, as above, write
    `;--8<--` in the source: the leading `;` stops it from being included.) A README included this way must not use links
    relative to its own folder (`src/lib.rs`), since they would point nowhere on the site; name the
    file in code instead.

### Remaining-work format

Tasks use `pymdownx.details` collapsible blocks, ordered by what blocks what, colour-coded by
state:

```markdown
??? danger "1. Task still to build"
What to build and how it connects.

    **Location:** `apps/<app>/src/<file>`
    **Status:** Planned

??? success "2. Task done"
What was delivered.

    **Status:** Done
```

`danger` = to do, `note` = deferred or a decision is needed, `success` = done.

### Linking to a task

Every collapsible block gets an id slugged from its title, the same way headings do, so
`??? success "B4. Schema version diff"` is reachable as
`remaining-work.md#b4-schema-version-diff`. Opening such a link expands the block.

- **`docs/hooks/details_anchors.py`**: MkDocs hook that adds the ids at build time.
- **`docs/assets/details-anchors.js`**: opens the targeted block on page load and on hash change.

`validation: anchors: warn` in `mkdocs.yml` (an error under `--strict`) reports links whose slug
no longer matches a title; when you rename a task, update the links that point at it.

## Admonitions

A status block at the top of a design document:

```markdown
!!! abstract "Status"
**Concept.** One paragraph on where this document stands.
```

Use `!!! note`, `!!! warning` and `!!! tip` for callouts in running text.

## Diagrams

Mermaid is available through `pymdownx.superfences`:

````markdown
```mermaid
graph LR
  A[Client] --> B[Server] --> C[(Postgres)]
```
````
