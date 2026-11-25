# Development

One folder per application, each holding the design decisions behind it and, where work is
left, a remaining-work tracker. Build on these decisions rather than re-deciding them.

| Application                                     | Design decisions                                                                                      | Remaining work                                         |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| [FAIR Data Point](fair-data-point/index.md)     | [Reference FDP comparison](fair-data-point/reference-comparison.md)                                   | [Tracker](fair-data-point/remaining-work.md)           |
| [Federated Catalog](federated-catalog/index.md) | Live querying rather than harvesting, no metadata vocabulary, structured search, catalogs of catalogs | In the plan on its page                                |
| [Data Request Service](data-request/index.md)   | Analysis of the Power Pages original; Dataverse stays the system of record                            | In the plan on its page                                |
| [Portal](portal/index.md)                       | A one-to-one rewrite of healthdata.nl, content served from a committed crawl                          | [Caveats and remaining work](portal/remaining-work.md) |
| [NCP Sync](ncp-sync/index.md)                   | Crawl and diff on a timer, one Postgres row per dataset, failures as rows to query                    | In the plan on its page                                |

Across all clients: [Frontend styling](frontend-styling.md), the lessons learned on tokens,
units, accessibility, dark mode and screenshot tests.

Across all services: [Access control and sharing](access-control/index.md), the concept for record
roles, sharing and invitations, decided inside the transaction that makes the change
([remaining work](access-control/remaining-work.md)).
