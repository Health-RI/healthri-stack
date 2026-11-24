# Packages

Shared code that more than one application uses. Each page here is that package's own README,
included from next to its code, so it is never out of step with it.

| Package                                   | Kind           | What it is                                                                     |
| ----------------------------------------- | -------------- | ------------------------------------------------------------------------------ |
| [health-ri-theme](health-ri-theme.md)     | Sass           | The Health-RI design tokens and base styles every client uses                  |
| [ui](ui.md)                               | Angular        | `@health-ri/ui`: the shared UI primitives (buttons, pagination, form controls) |
| [shacl-form](shacl-form.md)               | TypeScript     | SHACL parsing, widget derivation and serialization for generated forms         |
| [shacl-viewer](shacl-viewer.md)           | TypeScript     | Parsing a SHACL shapes graph into a diagram-ready model                        |
| [search-builder](search-builder.md)       | TypeScript     | Framework-agnostic filter rows and SPARQL generation                           |
| [search-builder-ui](search-builder-ui.md) | Angular        | The filter-row components both clients share                                   |
| [rdf-negotiation](rdf-negotiation.md)     | Rust crate     | `Accept`-header negotiation between RDF serializations and a JSON DTO          |
| [scripts](scripts.md)                     | Node and shell | The single-file scripts some Nx targets run                                    |

The other Rust crates (`crates/keycloak-auth`, `crates/auth-core`, `crates/dataverse`, and more)
document themselves in their module docs: `cargo doc --open -p <crate>`.
