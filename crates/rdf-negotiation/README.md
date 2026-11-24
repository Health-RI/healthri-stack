# RDF negotiation

Lets one web address answer in the format the caller asks for. A browser or the web client gets a
short summary in JSON; a linked-data tool that asks for RDF gets the full record as RDF, in the
serialization it names: Turtle, N-Triples, N-Quads, TriG, RDF/XML, JSON-LD or N3.

The FAIR Data Point and the federated catalog both answer this way. This Rust crate,
`rdf-negotiation`, holds the one shared implementation, so neither server has its own copy.

## How it decides

The caller says what it wants in the `Accept` header of its request.

| The caller asks for                                     | It gets                   |
| ------------------------------------------------------- | ------------------------- |
| One of the RDF formats above                            | The record in that format |
| JSON (`application/json`), anything (`*/*`), or nothing | The JSON summary          |

Some addresses have no JSON summary, such as a preview of a composed schema. Those always answer
with RDF, unchanged.

## In code

| Function             | What it does                                                                   |
| -------------------- | ------------------------------------------------------------------------------ |
| `negotiate`          | Chooses between an RDF document and a JSON summary, as in the table above.     |
| `negotiate_rdf_only` | The same choice for an address with no JSON summary: returns the RDF as it is. |
| `RDF_MEDIA_TYPES`    | The list of RDF formats it recognises.                                         |

All three are in `src/lib.rs`.

## Details for maintainers

- **Works with any server's errors.** Both functions are generic over the caller's own error type,
  so the crate depends on neither server's `AppError`.
- **The list of formats is public** so the FAIR Data Point's SPARQL endpoint can reuse it. That
  endpoint has a different problem (it returns query results in tables, not a document) but
  accepts the same RDF formats, and this way there is one list instead of two.
- **No vocabulary of its own.** It is plain HTTP content negotiation; the conversion between RDF
  formats comes from the `shacl-validation` crate (`crates/shacl-validation`). Any endpoint that
  offers both an RDF and a JSON form of the same thing can use it.
