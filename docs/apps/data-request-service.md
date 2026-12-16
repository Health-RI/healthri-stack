# Data request service: analysis of the Power Pages original

What the national data request service does today, as the starting point for rebuilding it in this repository.

The "Nationale Gezondheidsdata Aanvraagservice" is live as a Microsoft Power Pages site over a
Dataverse back end. This document records what that implementation does, as read from the
solution export in `docs/PowerPagesSprint4/` (solution `PowerPagesSprint4` v1.0.0.4, built by GAC
Business Solutions, changelog "RQ-72"). It is the starting point for rebuilding it as a
`data-request-client` / `data-request-server` pair in this repo. The "Rebuilding it in this repo" section records the design decisions made
so far.

**What the export does not contain.** It holds the portal (pages, form, permissions, login) and
the Case table's main form. It does _not_ hold the Dataverse schema: column types, option-set
values, relationships' definitions, views, or the model-driven app the Health-RI staff use. The
column types and option values in this document come from `docs/PowerPagesSprint4/incidents.csv`
instead (see "Schema findings"), and are inferred from its values, not read from a schema
definition. Option _labels_ are still unknown.

## Reading the export

~600 of the 664 files are `powerpagecomponents/<guid>/powerpagecomponent.xml`. Each has a numeric
`powerpagecomponenttype`, a JSON `content` blob, and refers to other components by GUID.

| Type         | Meaning                                                         | Relevant here              |
| ------------ | --------------------------------------------------------------- | -------------------------- |
| 2            | Web page (one row per language and draft, hence the duplicates) | few                        |
| 3            | Web file (images, CSS)                                          | branding only              |
| 4 / 5        | Web link set / web link (navigation)                            | little                     |
| 6, 8, 7      | Page template / web template / content snippet                  | starter-portal boilerplate |
| 9            | Site setting                                                    | auth config                |
| 10           | Page access rule                                                | yes                        |
| 11           | Web role                                                        | yes                        |
| 15-17        | Basic form / entity form field / entity list                    | little                     |
| 18           | Table permission                                                | yes                        |
| 19 / 20 / 21 | Web form / web form step / web form field                       | the request form           |
| 27           | Copilot bot consumer                                            |                            |

Most of it is the Microsoft starter-portal template (search facets, header labels and similar
snippets) and abandoned drafts: pages named `test`, `testing5`, `Dont use 4`,
`...-deleted`, `...niet gebruiken` ("don't use"), nearly all inactive (`statecode=1`). Only the
components below carry the actual service.

## What the service does

1. A researcher finds a dataset in the national catalogue (`catalogus.healthdata.nl`).
2. The catalogue links to
   `/Health-RI-data-request-form?dataset=<base64url JSON {title, uuid}>`.
3. A script on the form page decodes the parameter and fills two form fields: dataset title and
   dataset identifier. A missing or invalid parameter only logs to the console (the blocking
   popup that would stop the user is commented out).
4. The researcher signs in (Keycloak) and fills a 4-step form that creates a **Case**.
5. Health-RI staff handle the case manually: they contact the data holder(s), the request is
   approved by all parties, and the data is provided in a secure processing environment (SPE).

There is no workflow automation in the export (`Workflows: 0`). Everything after submission
happens in Dataverse by hand.

The site also has a start page (NL and EN text describing the process, a "first version, send
feedback to servicedesk" notice), a profile page, access denied, 404 and offline pages, and two
"my requests" lists (see Roles). Site search is disabled. A Copilot bot consumer
("Health-RI bot Answers") is attached but not part of the request flow.

## Data model: the Case

A request is one row in the Dataverse `incident` ("Case") table. All custom columns use the
publisher prefix `gacheal_` (the SPE columns use `cr060_`). Labels are from the Case main form
in `customizations.xml`; NL labels are the portal's.

Legend for **Portal**: the step of the portal form that shows the field. "-" means it is on the
internal Case form only. "Req" is as marked on the portal form.

### Requestor and request

| Column                                                                         | Label                                                 | Portal | Req |
| ------------------------------------------------------------------------------ | ----------------------------------------------------- | ------ | --- |
| `gacheal_requestingaccess` / `gacheal_organizationlegalentityorasanindividual` | On behalf of a legal entity or as an individual       | 1      | yes |
| `gacheal_requestaccesother`                                                    | If on behalf of other, specify                        | 1      | yes |
| `customerid`                                                                   | Organisation (lookup to `account`)                    | 1      | no  |
| `gacheal_responsibleperson`                                                    | Delegated responsible person (PI, head of department) | 1      | no  |
| `gacheal_firstnamedatarequestor`                                               | First name                                            | -      |     |
| `gacheal_nameofthedatarequestor`                                               | Last name                                             | 1      | no  |
| `gacheal_mobiletelephonenumberofthedatarequestor`                              | Phone (E.123)                                         | 1      | no  |
| `gacheal_emailaddressofthedatarequestor`                                       | Email                                                 | 1      | no  |
| `gacheal_countryoftherequestingentity`                                         | Country (lookup to `gac_masterdatagac`)               | 1      | no  |
| `gacheal_titleoftherequesteddataset`                                           | Dataset title (prefilled from URL)                    | hidden | yes |
| `gacheal_datasetidentifier`                                                    | Dataset identifier (prefilled from URL)               | hidden | yes |
| `gacheal_fromwhichdataholderswillthedatabeextract`                             | Data holder(s)                                        | -      |     |
| `ownerid`                                                                      | "Data-facilitator" (Health-RI case owner)             | -      |     |

`gacheal_accountselection` (lookup to `account`, an organisation picker) is also on the portal
form.

### Project and dataset

| Column                                                | Label                                            | Portal | Req |
| ----------------------------------------------------- | ------------------------------------------------ | ------ | --- |
| `ticketnumber`                                        | Request number (Dataverse autonumber)            | 2      | yes |
| `title`                                               | Request title                                    | 2      | yes |
| `gacheal_purposeforwhichthedatawillbeused`            | Purpose for which the data will be used (choice) | 2      | yes |
| `gacheal_purposeoftheproject`                         | Purpose of the project                           | 2      | yes |
| `gacheal_descriptionofthedataset`                     | Description of the dataset                       | 2      | yes |
| `gacheal_doyourequestanonymousdataorpseudonymousdata` | Anonymous or pseudonymous (choice)               | 2      | yes |
| `gacheal_thedatawillbelinkedtodatafromothersources`   | Linked to other sources (yes/no)                 | 2      | yes |
| `gacheal_owwillthedatafromdifferentsourcesbelinked`   | How they will be linked                          | 2      | yes |
| `gacheal_describetheoutcomemeasuresstudyparameters`   | Outcome measures / study parameters              | 4      | yes |
| `gacheal_describetherequiredvariables`                | Required variables                               | -      |     |

### Approvals, plans, statements

| Column                                                                                 | Label                                 | Portal | Req    |
| -------------------------------------------------------------------------------------- | ------------------------------------- | ------ | ------ |
| `gacheal_approvalwasgivenbymyinstituteorganization`                                    | Institute approval (yes/no)           | 3      | yes    |
| `gacheal_approvalwasgivenbythelocalethicscommittee`                                    | Ethics committee approval (yes/no)    | 3      | yes    |
| `gacheal_approvalsandstatementsattachment`                                             | Approvals attachment (file)           | -      |        |
| `gacheal_nietwmoverklaring`                                                            | Has non-WMO declaration (yes/no)      | -      |        |
| `gacheal_oyouhavearesearchproposalplanthatoutlines`                                    | Has research proposal plan (yes/no)   | 3      | yes    |
| `gacheal_researchproposalplanattachment`                                               | Research proposal (file)              | -      |        |
| `gacheal_sizeofthestudycohort`                                                         | Cohort size                           | -      |        |
| `gacheal_descriptionofdatasubjects`                                                    | Data subjects, in/exclusion criteria  | -      |        |
| `gacheal_timeperiods`                                                                  | Time periods the data covers          | -      |        |
| `gacheal_doyouhavethedmp`                                                              | Has data management plan (yes/no)     | 3      | yes    |
| `gacheal_datamanagementplandmpaattachment`                                             | DMP (file)                            | -      |        |
| `gacheal_projectname`, `gacheal_summaryofproject`, `gacheal_designmethodsoftheproject` | Project name, summary, design/methods | 3      | partly |
| `gacheal_whenistheprojectisexpectedtostart` / `...tobefinished`                        | Expected start / end (date)           | -      |        |

For each "has X" answer the form text says "if yes, the case owner will contact you to share the
files securely": attachments are deliberately handled out of band, not uploaded through the
portal. The attachment columns exist only on the internal form.

### Secure processing environment and confirmation

| Column                                  | Label                                  | Portal       |
| --------------------------------------- | -------------------------------------- | ------------ |
| `cr060_doyouwanttousethehealhrispe`     | Use the Health-RI SPE? (yes/no)        | -            |
| `cr060_alternativespe`                  | Alternative SPE                        | -            |
| `cr060_areyoualsotheworkspacerequester` | Also the workspace requester? (yes/no) | -            |
| (SPE users, description)                | Embedded sub-grid and help text        | -            |
| `cr060_iagreewiththetermsandconditions` | Agrees with terms and conditions       | -            |
| `gacheal_confirmation`                  | "I confirm the information is correct" | 4 (required) |

### Form steps

The web form's four steps chain via `nextstep`:

1. Information on the data requestor and the request
2. Description of the project and dataset needed
3. Approvals, plan and statements
4. Scientific quality and value, and confirmation (shows the thank-you message)

Step 1 disallows going back, steps 2-4 allow it. The web form's configured `startstep` is step 2,
not step 1; that looks like a leftover. Progress indicator on, multiple records per user allowed,
editing existing records allowed. Success text (NL/EN): "Thank you, your request was submitted,
Health-RI will follow up soon."

The portal form shows the Case's `incident` fields under different labels and descriptions than
the internal form in places (for example an organisation lookup labelled "Klant" with the
responsible-person help text), so the two label sets drifted. The Case form in
`customizations.xml` is the more complete and more consistent reference.

### Related tables

`account` (organisation), `contact` (the requester; a Case links to one as `primary_contact` and a
second as `responsible_contact`), `systemuser` (the data facilitator), `gac_masterdatagac`
(country master data), `feedback`, `adx_portalcomment` + `annotation` (portal comment thread per
Case) and `activitypointer` (activity timeline).

A Case also has an `applicationreviewer` contact (`gacheal_applicationreviewerid`); this is how a
**data provider** is attached to it.

## Schema findings

`docs/PowerPagesSprint4/incidents.csv` is an export of the Case table: 245 columns and 43 rows.
**It is a data export, not a schema, and its rows are real cases** with requester names, emails
and phone numbers. Only its header and the shape of its values were used here (column names,
whether a column is a GUID, date, number, boolean or text, and the distinct values of a few
non-personal low-cardinality columns). It should not be committed to git.

**Column types.**

- `gacheal_` has 91 columns, `gac_` 45, `cr060_` 18, and 73 are Dataverse system columns.
  About half of all columns are empty in every row (unused fields from earlier designs, for
  example the `...code` and `main applicant` columns), and the new service should ignore them.
- **Yes/no** columns hold `True`/`False`: all the approval, DMP, research proposal, "linked to
  other sources" and confirmation questions, and the SPE questions.
- **Choice** columns hold integers in the publisher's option range (labels unknown):
  `gacheal_organizationlegalentityorasanindividual` (3 options, 659850000 to 659850002),
  `gacheal_purposeforwhichthedatawillbeused` (the same 3), `gacheal_requestingaccess`
  (659850001 in the 6 rows that use it), and
  `gacheal_doyourequestanonymousdataorpseudonymousdata` (803130000 and 803130001).
- **File columns** (values are file ids): `gacheal_datamanagementplandmpaattachment`,
  `gacheal_approvalsandstatementsattachment`, `gacheal_researchproposalplanattachment`, and on the
  staff side `gac_attachsummary`, `gac_confirmationofarchiving`, `gac_confirmationofdeletion`,
  `cr060_other_document_1` to `_3`. This confirms uploads can go to Dataverse file columns.
- **Dates:** `gacheal_whenistheprojectisexpectedtostart` and `...tobefinished`. **Lookups:**
  `gacheal_countryoftherequestingentity`, `gacheal_applicationreviewerid` (the assigned
  provider's contact), `gacheal_organizationdataprovider`, and `primarycontactid`.
- **Text:** the free-text answers, plus `ticketnumber` and `title`.

**Things that differ from the portal form.**

- The portal form's `gacheal_requestingaccess` is used in only 6 of 43 cases, while
  `gacheal_organizationlegalentityorasanindividual` (the internal form's equivalent) is filled in 34. They look like two generations of the same question. The new service should use the second
  one and ask Health-RI whether the first can be dropped.
- **`primarycontactid` is set in only 18 of 43 cases.** The requester-visibility rule
  ("a requester sees Cases where they are the primary contact") would hide the other 25 from
  everyone, so what those are (staff-created cases, tests, imports) needs checking before the
  rule is built on.
- `gacheal_nameofthedatarequestor` and `gac_nameofthedatarequester` both exist, and the
  portal fills the first.

**A staff workflow lives on the same table.** Most `gac_` and `cr060_` columns are not part of the
request but of Health-RI's handling of it, and none of them is on the portal form:

- `gac_stage` (text), with the values seen: Request Received, Pre-Screening, Provisioning,
  Completed, Request Rejected; plus `cr060_stagestartedon` and `gac_stagedurationdays`.
- Progress flags: request submitted, request sent (to the data holder), approved and rejected
  with "requester informed" flags, extra information requested and received, cost agreement,
  agreements signed, credentials received, data received in the SPE, SPE provisioned, output
  control requested and completed, SPE archived and deleted, with their confirmation files.
- `gac_decision`, `gac_approvalgivenbydataprovider` (choice), `gac_allapproved`, and
  `statuscode`/`statecode` (`statuscode` takes 1, 1000 and 803130000 in the data).
- SPE access: `cr060_datapermitexpiredate`, extension count, and 3- and 30-day closure
  notifications.

This matters for scope: a requester will want to see where their request stands, which is the
"stage" and a few of those flags. The new service should expose them **read-only** to the
requester (and provider), and leave writing them to the staff in Dataverse (decision 1). Which flag
means what is Health-RI's business process and should be confirmed with them, not inferred.

## Actors, roles and access

Actors: **data requester** (researcher), **data provider / data holder** (reviews requests for
its data), **Health-RI staff** (data facilitators, admins).

Portal web roles in the export: `Beheerders` (admins), `Anonieme gebruikers` (anonymous),
`Geverifieerde gebruikers` (verified users), `Training powerpages`, and two roles whose names
contain "niet gebruiken" (`Data providniet gebruiken`, `Data requestniet gebruiken`) which are
nevertheless the ones most permissions and page rules reference. The role names were evidently
renamed "don't use" while still in use; treat them as the intended Data provider and Data
requester roles.

Effective rules:

- **Requester:** sees and edits only Cases where they are `primary_contact` (contact-scoped
  permission, create/read/write on the Case, plus read/write on its portal comments).
- **Data provider:** sees only Cases where they are `applicationreviewer`, and can comment.
- **Lookups** (country, organisation, data facilitator) are readable by all roles.
- **Staff** work in Dataverse's own model-driven app, outside this export.

## Authentication

Sign-in is OpenID Connect against **Keycloak** (`OpenId_1`, caption "Health-RI Keycloak", client
`power-pages-client`, test realm `ckan` on `keycloak-test.healthdata.nl`), response type
`code id_token`, scope `openid email`. A portal contact is matched to the Keycloak user by email.
Open registration is off and invitation is on; local (username/password) login is still enabled.
`ValidateIssuer` and `ValidateAudience` are both `false`.

## Problems in the original (do not carry over)

1. **Over-broad permission.** Table permission `Form aanvragen` has _global_ scope on `incident`
   with full create/read/write/delete/append for `Anonieme gebruikers`, `Geverifieerde gebruikers`
   and `Beheerders`. If the portal's data endpoints are reachable, anyone can read or alter every
   request (health-research project metadata and contact details). Needs verifying against the
   running site; it is the most important finding.
2. **Live access depends on "niet gebruiken" roles** (above), so the "unused" roles cannot be
   cleaned up without breaking access.
3. **Keycloak token validation is switched off** (issuer and audience).
4. **The dataset link is unsigned.** The base64 `?dataset=` payload is trusted as-is, so anyone
   can submit an arbitrary dataset title and identifier. The two fields are also required but
   not validated.
5. **Dataset title and identifier are free text on the Case**, copied once. If the catalogue
   entry changes or is withdrawn, the Case does not know.
6. **No workflow, no status model, no notifications** in the export; progress is tracked
   outside the portal.
7. **Labels and descriptions are inconsistent** between the portal form and the internal form,
   and Dutch and English are mixed.
8. **Personal data without a retention rule:** name, email and phone of the requester are stored
   on the Case indefinitely.

## Rebuilding it in this repo

A `data-request-client` (Angular) / `data-request-server` (Rust, axum) pair on this repo's
`healthri` Keycloak realm, following the repo's conventions: DTOs defined once in Rust and
generated into the client via OpenAPI, no hardcoded configuration, role names defined next to the
resource they protect (see `AGENTS.md`).

### Decisions

1. **Dataverse stays the system of record.** The new server talks to the same Dataverse Web API
   (OData v4, `/api/data/v9.x`) and keeps no copy of the requests. It is a backend-for-frontend:
   it authenticates the user with Keycloak, then reads and writes Cases in Dataverse on their
   behalf. Staff keep working in Dataverse's own app, and nothing there has to change.
2. **Any Health-RI Keycloak login may act as a data requester, for now.** Finer-grained
   permissions come later. Providers work as in the original: a Case is assigned to a provider
   (its `applicationreviewer` contact, set by Health-RI staff in Dataverse), and the provider sees
   the Cases assigned to them. Role names stay local to the resource (a `ROLE_...` constant in
   the server's requests module, as in the other services), so adding finer roles later is a local
   change.
3. **The four form steps stay, and the process stays splittable.** The request is modelled as
   named sections (requestor, project, approvals, scientific quality and confirmation), each its
   own DTO, validated and saved on its own. The client's stepper is one way to present them;
   other layouts, or handing a section to someone else, shouldn't need server changes.
4. **Retention is out of scope for now.** The server logs neither request bodies nor contact
   details, and the Case holds the requester's personal data in Dataverse as it does today.
5. **Identity is this repo's `healthri` realm,** not the catalogue's `ckan` realm.

### Local Dataverse: no ready-made emulator

Microsoft publishes no Dataverse container, and a search found no maintained open-source
emulator of the Web API. What exists works at a different level: unit-test libraries that fake the
.NET SDK's `IOrganizationService` (`FakeXrmEasy`, `CloudAwesome.Xrm.Simulate`), the Power Apps
Test Engine's in-test `SimulateDataverse`, and generic OData mock servers that would need
Dataverse's metadata supplied by hand. None gives a real HTTP endpoint with Dataverse's behaviour.

Options, in the order I'd consider them:

- **A small mock in `tools/`** (Rust, like `tools/seed-data`), implementing only the subset the
  server uses (see below), backed by in-memory state or the existing Postgres. It runs in
  `docker compose` beside Keycloak and makes the Playwright e2e specs self-contained. It
  proves the server's own behaviour, not Dataverse's, so it needs a contract check against the real
  thing (next option).
- **A free Power Platform developer environment** as the real Dataverse for integration checks:
  the same `incident` table (the Case table's columns are custom, so the `gacheal_` schema must
  be imported from Health-RI's solution) and a service principal. Needs a Microsoft tenant and
  can't run offline or in CI without secrets.
- **Run against Health-RI's development environment** (`healthri-development`), which already
  has the schema. Cheapest to start, but shares state with other people's tests.

Whichever is used, the server reaches Dataverse through one small trait (`CaseStore`) so the mock
and the real client are interchangeable, and the Web API's URL and credentials are plain
configuration with nothing hardcoded.

The subset to implement and mock is small: create a Case, read one, list Cases for a contact,
PATCH a Case (one section at a time), read and add portal comments on a Case, and read the
lookups (countries, organisations). Dataverse specifics to account for: OData `@odata.bind` for
lookups, choice columns as integers (the option values are not in the export), `ticketnumber`
assigned by Dataverse, and auth through Microsoft Entra ID (OAuth client credentials for an
application user) rather than Keycloak, so the server holds that secret and the browser never
sees it.

### Server (`data-request-server`)

- Sections as separate DTOs (`utoipa::ToSchema`), choice fields as Rust enums so the client gets
  union types. Required flags from the portal form become server-side validation per section;
  submitting validates the whole request.
- A request moves through draft and submitted. Whether that is a Dataverse status reason or a
  `gacheal_` column the server writes: see "Schema findings" (`statuscode` and `gac_stage`).
- Requester identity comes from the Keycloak `sub`. A Dataverse `contact` must be found or
  created for it. The original matched by email, and `sub` is stable, so store it on the contact
  (needs a new column in Dataverse, or a mapping the server owns).
- The requester reads and edits only their own Cases (`primary_contact`). Providers: see below.
- Do not log request bodies or contact details.

### Client (`data-request-client`)

- Standalone Angular app with its own selector prefix (e.g. `dr`), scaffolded per the
  `angular-keycloak-app` skill.
- A stepper over the four sections, a "my requests" list, and a request detail view. Business
  logic (section validation, dataset-link parsing) lives in `@Service()` classes with unit tests,
  not in components.
- A Playwright spec for the full submit flow ships with the first version (see the
  `e2e-playwright-testing` skill), run against the Dataverse mock.

### Design points

Decided:

- **A provider sees the Cases assigned to them**, as today: the Case's `applicationreviewer`
  contact, which Health-RI staff set in Dataverse. This is not the same as "created by": the
  requester who created a Case is its `primary_contact`, and sees it through that. A person who is
  both requester on one Case and provider on another sees both. Any Keycloak login can submit
  requests; becoming a provider is an assignment by staff.
- **Uploads are accepted** (the attachment columns for approvals, research proposal and DMP).
  Where the files live is in "Uploads" below.
- **The SPE section stays in the requester's journey** for now. Sections are separate DTOs
  (decision 3), so moving it to a staff step later is cheap.

Open:

- **Dataset reference.** Decided as a Metadata Point IRI (below); how the source Metadata Point is found is open.
- **Dataverse schema.** Needs the `gacheal_` column types and option values; see the appendix.

#### Uploads

Dataverse is the system of record, and staff read the Case there, so the files should be reachable
from the Case. The three `...attachment` columns on the internal Case form are probably Dataverse
file columns (their values in the data export are file ids, which fits), and Dataverse also supports note attachments. Storing
uploads there needs no separate storage solution: the server streams the upload to Dataverse
and the file never touches the server's disk. Dataverse caps file size per column (by default
128 MB, configurable). A separate object store would only be needed for files larger than that, or
if the files must not live in Dataverse.

Either way the server enforces an allow-list of media types and a maximum size (as named
constants), and neither logs file names nor stores a copy. Virus scanning is not in the original and
is worth a decision, since staff open these files. The local Dataverse mock must accept uploads
too.

#### Dataset reference

Today the catalogue links to the form with
`?dataset=<base64 JSON {"title": ..., "uuid": ...}>`. A script copies the two values into the
Case's `gacheal_titleoftherequesteddataset` and `gacheal_datasetidentifier` text fields. Nothing
checks them, so a request can name a dataset that doesn't exist, with any title.

Signing the link would not fix that, and isn't needed: anyone may request any real dataset, so
there is nothing to protect in the link itself. What matters is that the server only accepts
datasets that exist, and takes the title from the catalogue instead of the URL.

Proposal:

1. The link carries one opaque identifier, `?dataset=<identifier>`.
2. The server resolves it against the catalogue, and rejects an unknown identifier before the
   form opens.
3. The Case stores the identifier plus a snapshot of the title the server read, so a later
   change in the catalogue doesn't rewrite what was requested.

Decided: the identifier is a **dataset IRI** as a Metadata Point holds it, resolved through a
`DatasetCatalog` trait. (The live site uses a CKAN dataset id; this repo's catalogue is
based on Metadata Points, and a CKAN implementation would be one more impl behind the same trait if the live
catalogue ever has to send links here before it moves. Links from it won't resolve until then, so
the cut-over order with the catalogue needs agreeing.)

**An earlier version of this section assumed the IRI is a URL on the Metadata Point that could be fetched,
so its origin would say which Metadata Point holds it. That is wrong.** A Metadata Point's dataset IRIs are the
publisher's own subject IRIs (the seed fixtures use `https://data.health-ri.example/datasets/...`),
and a Metadata Point's only public surface is its SPARQL endpoint. So the resolver asks the endpoints named
in configuration (`DATASET_SPARQL_ENDPOINTS`), all of them, one query each, and the one listed
first that knows the dataset supplies the title. Which Metadata Point holds an IRI therefore needs no
guessing, and the server never requests the identifier itself, which removes the SSRF risk
instead of mitigating it.

## Plan

One PR each, in this order. Every step passes `nx build`, `test`, `lint` and `stylelint` for the
projects it touches, ships its own tests, and a user-visible flow ships with its Playwright spec
(per `AGENTS.md`). Everything is configured by env vars or `environment.ts`, with no fallback
values. Names are proposals.

### What gets created

| Piece            | Where                      | Notes                                                                              |
| ---------------- | -------------------------- | ---------------------------------------------------------------------------------- |
| Client           | `apps/data-request-client` | selector prefix `dr`, port 4202 (confirmed), Keycloak client `data-request-client` |
| Server           | `apps/data-request-server` | port 8083, no Postgres of its own (decision 1)                                     |
| Dataverse client | `crates/dataverse`         | OData v4 + Entra token handling; generic, knows no `gacheal_` column               |
| Dataverse mock   | `tools/dataverse-mock`     | dev tooling that serves the same subset over HTTP, so not a crate or an app        |
| UI primitives    | `packages/ui`              | see step 1                                                                         |

The server has no migrations and no `sqlx`. Dataverse is the store, so a "my requests" list is a
Dataverse query, not a table. If the server later needs state of its own (an audit log, say), that
is when it gains a database.

### Step 1: UI primitives first (`packages/ui`) (done)

As built: `Banner`, `FormField` (with its `FormFieldControl` directive), `RadioGroup`, `Stepper`
and `FileUpload`, each with a Jest spec and a Storybook story (including an all-states story).
`Textarea` and `DateField` were not needed: `uiTextField` already applies to `<textarea>` and
`<input type="date">`, and its all-states story shows both. The theme gained `.field-radio`,
`.field-choice`, `.field-label`, `.field-hint`, `.field-error` and `.field-group` (the pieces
`FormField`, `RadioGroup` and `FileUpload` share) and no new color tokens. `Banner` replaced both
clients' `error-banner` components, and the hand-written `.banner` blocks in the clients now use
it. The original plan for this step follows.

The form needs controls `@health-ri/ui` doesn't have. Each ships with a Storybook story including
an all-states story, a Jest spec, and its theme CSS in `@health-ri/theme` where it is a look rather
than a template (the existing split: marker directives for native elements, components for
anything with its own template).

New, because this app is the first to need them:

- **`Stepper`** (component): the progress indicator for the four sections. Inputs: the ordered
  steps with a state each (current, complete, incomplete, has errors); output: a step was
  chosen. Presentation only. It renders an `<ol>` with `aria-current="step"` and marks reachable
  steps as buttons. Replaces Power Pages' `ol.progress` list-group.
- **`FormField`** (component): label, hint, required marker and error message around one control,
  wired to it with `aria-describedby` and `aria-invalid`. Today every page re-builds that
  grouping by hand around `uiTextField`.
- **`Textarea`** (marker directive on `<textarea>`): `TextField` is documented for `<input>` and
  `<textarea>`, so check whether it already covers this (it may only need a story and an
  auto-grow variant); add it only if not.
- **`RadioGroup`** (component): the yes/no and few-option choice questions (about 15 of the form's
  fields). A `<fieldset>`/`<legend>` with native radios, so keyboard and screen-reader behaviour
  stay native. Used with a yes/no convenience (`YesNoField`) only if it earns it in step 4.
- **`FileUpload`** (component): choose or drop a file, shows name, size, progress and an error,
  with remove. Presentation only: the parent decides allowed types and the maximum size and
  does the HTTP call, so the limits stay named constants in one place.
- **`DateField`** (marker directive on `<input type="date">`): project start and end. Only if
  `TextField` doesn't already cover the look.

Moved, because the second app now uses it (the repo's rule is not to wait for a third; decided
to do it in this step):

- **`Banner`** (component): `metadata-point-client` and `federated-catalog-client` each have
  their own `shared/error-banner`. Merge into one `ui-banner` (variants `danger`, `success`,
  plus `info`/`warning` if the theme gains them), and make both existing apps use it.

Theme additions (tokens, with measured dark values per the skill): a step-state color pair for the
`Stepper`, nothing else expected. Section headings reuse the existing heading tokens.

### Step 2: the Dataverse mock and client (`tools/dataverse-mock`, `crates/dataverse`) (done)

As built: `crates/dataverse` has a `Client<T: TokenProvider>` (`create`, `get`, `list`, `update`,
`upload_file`, `download_file`, `delete_file`), typed `Filter`/`Query` builders (column and entity
set names are `&'static str`, string values are escaped, so a request value can't change a
filter's meaning), `lookup()` for `@odata.bind`, and two token providers: `ClientCredentials`
(Entra, cached and renewed a minute before expiry) and `StaticToken`. Errors carry the status and
Dataverse's error code but never a URL or a body. A list is one page; nothing follows
`@odata.nextLink`.

`tools/dataverse-mock` (port 8084) serves the same API in memory, plus an Entra token endpoint
(`POST /<tenant>/oauth2/v2.0/token`) and `POST /__mock/reset`. It is stricter than Dataverse on
purpose: `PATCH` must carry `If-Match: *`, `$filter` is equality joined by `and`, and anything
else is a 400. It fills in a Case's `ticketnumber`, `statecode`, `statuscode` and `createdon`. It
has no schema, so it proves our code's behaviour, not Dataverse's. Its settings are `PORT`,
`DATAVERSE_MOCK_CLIENT_ID` and `DATAVERSE_MOCK_CLIENT_SECRET` (see its `.env.example`).

`crates/dataverse/tests/contract.rs` checks all of that against the mock. Pointed at a real
environment with `DATAVERSE_CONTRACT_*` (listed in the file), it runs a **read-only** subset.
The write cases (create, update, file column, lookup binding) have so far only run against the
mock and still have to be confirmed against a development environment.

The original plan for this step follows.

- **`crates/dataverse`:** a typed OData client: build a request, token acquisition through a
  `TokenProvider` trait (Entra client credentials in production, a static token in the mock),
  `create`, `get`, `list` with `$filter`/`$select`/`$top`, `patch`, file upload and download for
  a file column, and error mapping that never carries the response body into logs. No column
  names in here; the server owns those.
- **`tools/dataverse-mock`:** the same subset as an axum app, backed by an in-memory store (its
  data is disposable and restarts empty). Added to `docker-compose.yml`? No: Playwright starts
  it like the extra Metadata Points in `federated-catalog-client`'s config, so a plain `docker compose up`
  stays Postgres + Keycloak. A contract test in `crates/dataverse` runs the same cases against the
  mock, and, only when its env vars are set, against a real environment.
- `cargo deny check` for every new dependency.

### Step 3: server skeleton and the Case sections (`apps/data-request-server`) (done)

As built: port 8083, no database of its own. Five section DTOs (`requestor`, `project`,
`approvals`, `spe`, `confirmation`), each saved with its own `PUT /api/requests/{id}/<section>`
that replaces the whole section (a field left out is cleared) and each with two checks: format
(runs on every save, so a draft can be half-filled) and completeness (runs on submit). Also
`POST /api/requests`, `GET /api/requests` (mine), `GET /api/assigned-requests`,
`GET /api/requests/{id}`, `POST /api/requests/{id}/submit` and `GET /api/me`. A submitted request
is read-only (409); someone else's request answers 404, exactly like a missing one; a provider
may read an assigned request but not change it (403).

There is no role anywhere: a person relates to a request as its requester (`primarycontactid`) or
its provider (`gacheal_applicationreviewerid`), see `access.rs`. `schema.rs` is the only file that
knows Dataverse's table and columns. `CaseStore` and `ContactDirectory` are traits, with Dataverse
implementations; there is no second hand-written fake, because the endpoint tests run the real
implementations against `dataverse-mock` over HTTP (13 of them).

**Provisional or unconfirmed, all marked in `schema.rs`:**

- The choice enums (`RequesterKind`, `Purpose`, `DataKind`): the integers are real, which variant
  each means is an assumption read off the form's wording, and `Purpose` is the weakest guess.
  Confirm against the option-set metadata before anything is written to a real environment.
- `CONTACT_SUBJECT` (`gacheal_keycloaksubject`) is a column that does not exist yet and must be
  added to `contact`.
- `SUBMITTED` (`gac_requestsubmitted`): the obvious "handed in" column, but how staff use it is
  not known.

**Left out on purpose:** the organisation and country lookups (writing a custom lookup needs its
navigation-property name, which only the schema metadata gives), the file columns (step 6), and the
dataset identifier and title still come from the caller (step 5 resolves them). Text length limits
are our own, not Dataverse's.

- Scaffold per `rust-axum-sqlx-service` (workspace member, `project.json` with the OpenAPI
  targets, `lib.rs`/`main.rs`/`export_openapi` split, `default-run`, `[lints] workspace`, Keycloak
  client + audience mapper in the realm file, `implicitDependencies`).
- DTOs, one per section (decision 3): `RequestorSection`, `ProjectSection`, `ApprovalsSection`,
  `ConfirmationSection`, plus `SpeSection` (decision 4 above, in the requester's journey for now).
  Each carries its own validation (the original's required flags), unit-tested directly. The
  choice fields are Rust enums.
- A `CaseStore` trait over Dataverse, with the real implementation (mapping DTO fields to
  `gacheal_`/`cr060_` columns, constants named in one module) and an in-memory test double.
  The mapping module can be written from "Schema findings"; the choice options still need their
  labels from a Dataverse admin.
- Routes: `GET /api/me`, `POST /api/requests` (create draft), `GET /api/requests`,
  `GET /api/requests/{id}`, `PUT /api/requests/{id}/sections/{section}`,
  `POST /api/requests/{id}/submit`. Requesters reach only their own Cases (`primary_contact`),
  and providers only those where they are the `applicationreviewer`; a role constant sits next to
  the resource, per the repo's RBAC rule.
- **Keycloak user to Dataverse contact:** by Keycloak `sub`, stored on the contact. Until the
  schema shows whether a column for it exists (none of the exported columns is one), the mapping
  sits behind a small `ContactDirectory` trait.
- **Logging:** the section DTOs never derive `Debug` output into a log; only ids and error kinds
  are logged, per the repo's privacy rule.

### Step 4: the client shell and the request form (`apps/data-request-client`) (done)

As built: port 4202, prefix `dr`, scaffolded with the Nx generator and wired like the other
clients (Keycloak, `ConfigService`, generated `api-types.ts`, the theme, `ui-imports`). Routes, all
behind `authGuard`: `/` (start page), `/requests` (mine), `/requests/new?dataset=<iri>&title=<t>`
(says which dataset is meant and starts the request only when asked, so a reload can't start a
second), and `/requests/:id`.

`RequestEditor` shows a stepper over the five sections while the request is a draft the person may
edit, and a read-only summary otherwise (`can_edit` from the server). Leaving a section saves it; a
section the server refuses keeps the person there with the message beside the field; submitting
lists what is missing and goes to the first section with a problem. The stepper's states come from
what the server reports (`missing`, the `422` problems), so the client holds no completeness rules.
`RequestFormService` holds the logic (step states, message mapping, unsaved-change detection,
summary) and has direct specs; the five step components are presentational and the question wording
is one typed catalogue (`questions.ts`) shared by the form and the summary. Two small shared
components carry the repeated controls: `dr-text-question` and `dr-yes-no-field`.

Tests: 69 Jest specs and 10 Playwright specs against the real stack (Keycloak, the server, the
mock). They cover the whole journey, including a second person who cannot open the first's request.
The e2e run caught a real bug the unit specs did not: each step emitted the whole section built
from its input, so edits made before a re-render overwrote each other (browser autofill does
exactly that). Steps now emit patches, and a spec reproduces it (it fails against the old code);
the Angular skill records the rule.

Not in this step: file uploads (step 6), the dataset resolved server-side (step 5), the provider's
view (step 7), and Dutch text (English only for now: question wording is in `questions.ts` and the
templates).

- Scaffold per `angular-keycloak-app` (`nx g @nx/angular:app`, `ConfigService`, Keycloak wiring,
  `generate-types`, theme via `stylePreprocessorOptions`, `ui-imports`, the `dr` prefix in ESLint
  and `project.json`, the `core/api-types.ts` ESLint ignore).
- Routes: `/` (start), `/requests` (mine), `/requests/new?dataset=<iri>`,
  `/requests/:id` (the stepper, editable while draft), `/requests/:id/summary` (read-only).
  Guarded with `createAuthGuard`.
- Per section, a presentational component built from `FormField`, `uiTextField`, `Textarea`,
  `RadioGroup`, `uiSelect`, `Dropdown`, `FileUpload`, and `uiButton`. A `RequestFormService`
  (`@Service()`) owns section validation, "which sections are complete", saving a section, and
  navigation rules, with direct unit tests; the components only call it.
- English only for now (decided). Translations come later, so keep user-facing text in templates
  and in one constants module for text built in code, not scattered through services, to make
  adding a mechanism later a mechanical change.
- Start page content (the process steps, the "first version" notice) as plain template text, not
  CMS content.
- E2E: log in, open a link with a dataset, fill the four sections, reload to see the saved draft,
  submit, and see it in "my requests"; plus requester A cannot open requester B's request.

### Step 5: dataset reference (`DatasetCatalog` trait) (done)

As built: `POST /api/requests` takes only `dataset_identifier`; the server validates it
(`DatasetIri`: an absolute `http`, `https` or `urn` IRI with nothing in it that could break out of
a SPARQL `<...>` reference), asks the catalog, answers 404 for a dataset no answering endpoint
knows, 502 when no endpoint answers (so an outage is never reported as "no such dataset"), and
stores the title the catalog gave. `GET /api/datasets/resolve?iri=` lets the client show the title
first. `MetadataPointSparqlCatalog` sends one `SELECT ?title` per configured endpoint (existence and title
in one query: `dct:title`, `rdfs:label` or `skos:prefLabel`, whichever is found), refuses
redirects, and bounds each answer in time and size.

The title predicates are vocabulary knowledge this server holds so the federated catalog doesn't
have to; a dataset with none of them is still found and shows by its identifier. The e2e specs use
a small stand-in for a Metadata Point's SPARQL endpoint (`e2e/support/metadata-point-stub.mjs`) rather than a real Metadata Point.
Unverified against a real Metadata Point's endpoint: the response is read as SPARQL 1.1 JSON results, which
the endpoint advertises, but no real Metadata Point has been queried.

### Step 6: uploads (done)

As built: `PUT`, `GET` and `DELETE /api/requests/{id}/attachments/{kind}` for `approvals`,
`research_proposal` and `dmp`, each stored in the Dataverse file column that already exists for it
(their values in the data export are file ids). An upload is refused before a byte is read unless
it is the requester's own draft, the media type is on an allow-list of documents (PDF, Word,
OpenDocument text, plain text), the name is usable (it is made safe: anything but letters, digits
and ` .-_()` becomes `_`) and the declared size is within 25 MiB; the actual size is checked again
while it streams, and it goes to Dataverse as it arrives without being buffered or touching this
server's disk. A download is for the requester and the assigned provider, always as an
attachment, with `nosniff` and no caching. File names are never logged.

In the client the approvals step offers an upload where the answers call for one, with progress
and a remove button, and holds attachments apart from the request so attaching one cannot discard
answers typed but not yet saved (a spec covers it). The read-only view downloads a file with the
person's own token, since a plain link carries none.

Still open: **virus scanning.** Staff open these files and the original had none. It would be a
hook after the upload; whether to add it is undecided. The request lists a file's name only, not
its size, as nothing reports one.

### Step 7: providers (done)

As built: `GET /api/assigned-requests` (step 3) now has a screen, `/assigned`, which is the same
table as a person's own requests. A provider opens an assigned request read-only (answers,
documents, no stepper, no submit), and below it, as below a requester's submitted request, a
**conversation**: `GET`/`POST /api/requests/{id}/comments`, readable and writable by its requester
and its assigned provider at any stage and by no one else (404). A message needs some text and is
signed with the name the author signed in with.

**Unconfirmed:** the comments are stored as Dataverse portal comments (`adx_portalcomment`), whose
columns are not in the export. They are the standard activity ones (text in `description`, author
in `subject`, the case in a `regardingobjectid` lookup, a direction code) and are marked
`UNCONFIRMED` in `schema.rs` with the other guesses. In particular, the lookup's binding name
(`regardingobjectid_incident_adx_portalcomment`) is the one place where a wrong guess fails loudly.

The e2e spec has the provider's whole journey; the one part with no screen here, staff assigning a
request, is done against the mock.

### Step 8: hardening and cleanup (done)

As built: an address that matches nothing shows a not-found page (not behind the sign-in guard);
the full build, test, lint and stylelint run passes for all 20 projects uncached, as do clippy and
tests for the whole Rust workspace and `cargo deny check` in full; both colour schemes were looked
at on the new screens; `AGENTS.md` lists the pair and its ports.

Left out on purpose: an "access denied" page (nothing here is gated by a role: a request someone
may not see is a 404, the same as a missing one), an offline page (the app is not a PWA), and the
screenshot regression suite (it runs only inside the pinned Playwright image). The other two
clients' e2e suites were not run: they need Postgres, and this machine's port 5432 was taken.

### Order and what blocks what

All eight steps are built. The original order was: steps 1 and 2 independent, step 3 needing step
2's trait and mock, step 4 needing steps 1 and 3, and steps 5 to 7 each needing step 4. Nothing is blocked on the
schema any more; the choice options' labels and a reconciliation against the real environment
are what remain. The whole UI can be built against the mock.

## Appendix: re-reading the export

There is no tool in the repo for this yet. The analysis was done with throwaway Python scripts
that read every `powerpagecomponent.xml`, parse its JSON `content`, and resolve GUID references
(page tree, web form steps and fields, web roles, table permissions, site settings). If the
export is refreshed, those are straightforward to recreate and could be promoted to a
`tools/` crate or script.

## Appendix: still missing from the schema

The solution export in `docs/PowerPagesSprint4/` includes the Case table only as a reference with
an empty `<attributes />`, and `incidents.csv` carries values but no definitions. Still unknown:
the **labels** of every choice option, which of the yes/no and choice columns are required in
Dataverse itself, string length limits, and the relationships' definitions.

Both of these give them, and neither involves record data:

- **Read it from the Web API** (read-only): `GET /api/data/v9.2/$metadata` on the Dataverse
  environment's own host (not the portal; see make.powerapps.com, Settings, Developer resources)
  returns every table's columns, types and relationships as EDMX. For choice options,
  `GET /api/data/v9.2/EntityDefinitions(LogicalName='incident')/Attributes/Microsoft.Dynamics.CRM.PicklistAttributeMetadata?$select=LogicalName&$expand=OptionSet($select=Options)`
  returns the option values and labels. It needs an account with read access to the environment.
- **Export the owning solution:** in make.powerapps.com, Solutions, find the solution that holds
  the Case customisations (ask GAC Business Solutions or Health-RI's Dataverse admin which), then
  Export, unmanaged. The Power Platform CLI does the same with `pac solution export`.

Note that this solution's publisher prefix is `gac`, while the columns are `gacheal_` and
`cr060_`, so they come from other publishers or solutions.

## Before this is connected to a real Dataverse

Everything below has only ever run against `dataverse-mock` and is marked `UNCONFIRMED` (or called
provisional) in `apps/data-request-server/src/schema.rs`. Each is a guess that fails, or worse
writes the wrong thing, against a real environment until checked:

1. **The choice enums** (`RequesterKind`, `Purpose`, `DataKind`): the integers are real, which
   variant each means is read off the form's wording, and `Purpose` is the weakest guess. Needs the
   option-set labels.
2. **`gacheal_keycloaksubject`** on `contact`: a column that does not exist and has to be added.
3. **`gac_requestsubmitted`** as the "handed in" flag: how staff use it is not known.
4. **The portal comment columns** and the `regardingobjectid_incident_adx_portalcomment` binding
   name (see step 7).
5. **The organisation and country lookups**: not mapped at all, as writing a custom lookup needs
   its navigation-property name.
6. **Text length limits**: ours, not Dataverse's.
7. **The write cases of `crates/dataverse`'s contract suite** (create, update, file column, lookup
   binding): the real-environment run is read-only, so these are confirmed against the mock only.
8. **A real Metadata Point's SPARQL endpoint**: the dataset lookup has only met a stand-in.

Also undecided rather than unconfirmed: virus scanning of uploads, and whether staff, not only
providers, should be able to write in the conversation from Dataverse's own app (they can; the
direction code is written as "incoming" for every message sent from here).
