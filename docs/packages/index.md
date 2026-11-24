# Packages

The shared pieces that more than one app is built from. Each page here is that package's own
README, shown from where it lives next to its code, so the two never differ.

| Package                                     | What it is                                                                                     |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| [Theme](health-ri-theme.md)                 | The look of every app: colours, typeface, and the basic styles for buttons, fields and tables. |
| [UI components](ui.md)                      | Buttons, form fields, messages, page navigation and save indicators for every app.             |
| [SHACL form](shacl-form.md)                 | Turns a metadata schema into a form, and a record into something a person can read.            |
| [SHACL viewer](shacl-viewer.md)             | Turns a metadata schema into a diagram of boxes and lines.                                     |
| [Search builder](search-builder.md)         | The rules behind the search filters: which ones, in which order, and the query they run.       |
| [Search builder UI](search-builder-ui.md)   | The filter panel on the catalogue and the federated catalog's search page.                     |
| [RDF negotiation](rdf-negotiation.md)       | Lets one web address answer with JSON or with RDF, whichever the caller asks for (Rust).       |
| [Scripts](scripts.md)                       | Small helper scripts for working on the repository.                                            |

The other Rust crates (such as `crates/keycloak-auth`, `crates/auth-core` and `crates/dataverse`)
are documented in their code: `cargo doc --open -p <crate>`.
