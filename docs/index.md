# Health-RI stack

The applications Health-RI builds for the national health data infrastructure, in one repository.

Most applications are a pair of independently deployable projects: an Angular client and a Rust
server (axum, with sqlx and Postgres where it keeps data of its own). The Metadata Point, NCP sync
and PO Box also ship as container images. People sign in through one Keycloak realm, except in PO Box, which uses Atlassian. The apps
share libraries for authentication, SHACL forms, search, and a common theme and component library.
[Nx](https://nx.dev) builds, tests and lints both languages in one workspace, the
[healthri-stack](https://github.com/Health-RI/healthri-stack) repository.

## Apps

- **Metadata Point**: publishes descriptions of datasets, checked against SHACL schemas, to people
  and over SPARQL. See [importing a file of many records](apps/metadata-point-import.md).
- **[Federated catalog](apps/federated-catalog.md)**: searches across connected Metadata Points
  live, without harvesting them.
- **[Data request service](apps/data-request-service.md)**: the national data request service,
  being rebuilt from its Power Pages original, with Dataverse as its system of record.
- **[Portal](apps/portal.md)**: the national health data portal, a one-to-one rewrite of
  healthdata.nl.
- **[NCP sync](apps/ncp-sync.md)**: a server without a client that pushes an organisation's
  datasets from Piveau to the National Contact Point.
- **[PO Box](apps/po-box.md)**: a chat in which Product Owners get Jira tickets drafted in the
  Implementation Team's templates, and create them as themselves.

## About these pages

Most pages here are design notes, written while building each app: the decisions taken and why,
what was left out on purpose, and what is still to do. They describe the app as it was when they
were written, so when a detail matters, check it against the code. Each page is a Markdown file in
the repository's `docs/` folder.

New here? Start with [Getting started](getting-started.md), then read the
[Conventions](conventions.md) everyone working in the repository follows.

## Front-end

- [Styling](front-end/styling.md): lessons learned styling the clients with a shared theme and a
  component library.

## Development

- Persona reviews: subagents that each review an app as one kind of user, for the
  [Metadata Point](development/persona-reviews.md) and for [PO Box](development/persona-reviews-po-box.md).

## Deployment

- [Test environment](deployment/test-environment.md): how images reach the test environment.
- Container images of the [Metadata Point](deployment/metadata-point-containers.md) and of
  [PO Box](deployment/po-box-containers.md).

To build or preview this site, see "Documentation site" in the repository's `README.md`.
