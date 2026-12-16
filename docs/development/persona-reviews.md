# Persona reviews of the Metadata Point

Subagents that each review the Metadata Point as one kind of user, to find what a developer's eye misses.

Six subagents each review the Metadata Point (`metadata-point-client` and `-server`) as one kind
of person who would actually use it, or, for the designer, who judges how it is made to be used. They exist to find what a single developer's eye misses:
confusing words, dead ends, missing capabilities and wrong assumptions about who knows what.

| Agent                    | Who they are                                                                | Drives the app through                   |
| ------------------------ | --------------------------------------------------------------------------- | ---------------------------------------- |
| `persona-data-steward`   | Data steward at a hospital or biobank, publishes metadata, no RDF knowledge | Browser                                  |
| `persona-rdm`            | Research data manager keeping many datasets in order                        | Browser                                  |
| `persona-data-user`      | Researcher looking for data to reuse                                        | Browser (including a phone-sized window) |
| `persona-schema-curator` | Maintains DCAT-AP and Health-RI profiles, knows SHACL                       | Browser, plus the schema files           |
| `persona-integrator`     | Runs another Metadata Point or catalog and queries this one by machine      | `curl` against the API                   |

PO Box has its own personas, which share this file's report format: see `docs/development/persona-reviews-po-box.md`.

These are working hypotheses about users, not research. A finding is a lead to check with a real
person of that kind, not a verdict.

## Before running

The stack must be up and seeded. From the repository root:

```
docker compose up -d
pnpm nx serve metadata-point-server     # :8081, needs apps/metadata-point-server/.env
pnpm nx serve metadata-point-client     # :4200
pnpm nx run seed-data:run                # two schemas and four dataset records
```

`seed-data:run` reads its settings from the environment; copy `tools/seed-data/.env.example` to
`tools/seed-data/.env` and export it first (`set -a && . tools/seed-data/.env && set +a`).

The realm seeds three users (`tools/docker/keycloak/healthri-realm.json`); tell each persona which
to use and have it say, per finding, who it was logged in as:

| User                      | Roles            | Use it for                                                  |
| ------------------------- | ---------------- | ----------------------------------------------------------- |
| `testuser` / `testuser`   | `schema-curator` | Owns every seeded resource; the curator's own account       |
| `otheruser` / `otheruser` | none             | A plain signed-in user who owns nothing (data user, reader) |
| `adminuser` / `adminuser` | `admin`          | What an administrator can do to other people's records      |

Everything the Metadata Point publishes can be read without an account: the front page, the catalogue, records,
schemas and their versions, and the SPARQL endpoint (`/api/search/sparql`). A persona can start as an
anonymous visitor; creating or changing anything needs a login. A development database that has also run the Playwright suite
holds its records too, so it is bigger and messier than a fresh seed; the seeded ones are the
COVID-19 cohort, biobank registry, EHR linkage and genomics reference panel examples.

**The browser personas share one browser.** The Playwright MCP server drives a single browser, so
two personas running at once navigate each other's page and log each other in and out. Run the
browser personas one after another (the integrator, which uses only `curl`, can run alongside),
and have each close the browser when it is done. In a cloud or root container the browser will
not start with its sandbox on: set `PLAYWRIGHT_MCP_CONFIG=playwright-mcp.cloud.json` in that
environment before the session starts (see the `e2e-playwright-testing` skill).

## Ground rules for every persona

1. **Stay in character.** Use only what that person would know. Do not read application source
   (`apps/`, `packages/`, `crates/`) unless your own agent file says you may. Read this file and
   nothing else in the repository unless told otherwise.
2. **Do not change the repository.** You review; you do not fix.
3. **Mark what you create.** Any resource, schema or draft you make gets `[persona-review]` at the
   start of its title or label, so it can be found and cleared. Do not edit or delete anything you
   did not create.
4. **Think aloud, in character.** Write what you expected before each step and what actually
   happened. Quote the wording that confused you exactly.
5. **Time-box.** Stop a task that is clearly stuck after a few honest attempts and record that you
   got stuck and where. Do not try clever workarounds a real person would not find.
6. **Say what you observed and what you only suspect.** A finding needs the screen or URL and the
   steps you took. Mark guesses as guesses.
7. **Report what worked too.** The review should say what to keep.

## Report format

End with one message in this shape, and nothing after it. A persona's own file may name extra
sections to add after "Missing" (the designer adds journey maps and measurements):

```
## <Persona> review

### Verdict
Two or three sentences, in character: would you use this, and what would stop you?

### Tasks
| Task | Result | Notes |
| --- | --- | --- |
| <what you tried> | Done / Done with trouble / Stuck / Not possible | <where and why> |

### Findings
Ranked most serious first. For each:
- **<Short title>** (blocker | major | minor | polish; observed | suspected)
  - Where: <screen or URL>
  - What happened: <steps and what you saw, with exact wording>
  - Why it matters to someone like me: <one sentence>
  - What would help: <a user-level suggestion, not an implementation>

### What worked
Bullets.

### Missing
Things this kind of person needs that the application does not do at all.
```

## Running them

In Claude Code, ask for one by name ("use the `persona-rdm` agent to review the Metadata Point") or for all six;
the five browser personas then run one after another (see above) and the integrator alongside. They share the same development database, so they can see each
other's `[persona-review]` records; that is realistic for the RDM and the data user and does no
harm.

To turn six reports into a plan, have the main session merge them: group findings about the same
screen, rank by how many personas hit them and how badly, and separate "the interface is
confusing" from "the capability is missing" from "the data is wrong".

Clear the review's own records afterwards by filtering the catalogue for `[persona-review]`.
