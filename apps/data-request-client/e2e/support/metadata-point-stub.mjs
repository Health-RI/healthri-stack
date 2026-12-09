// A stand-in for a Metadata Point's public SPARQL endpoint, so the specs have datasets to ask
// about without running a Metadata Point (and its database). It answers the one query shape
// data-request-server sends, in the SPARQL 1.1 JSON results format a real endpoint uses.
//
//   node e2e/support/metadata-point-stub.mjs <port>
import { createServer } from 'node:http';

const port = Number(process.argv[2]);
export const DATASETS = new Map([
  ['https://metadata-point.example/datasets/cohort-1', 'Cohort data'],
  ['https://metadata-point.example/datasets/untitled', undefined],
]);

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  if (url.pathname === '/health') {
    response.writeHead(204).end();
    return;
  }
  if (url.pathname !== '/sparql') {
    response.writeHead(404).end();
    return;
  }
  // The dataset is the first `<...>` after the opening brace of the query that is sent.
  const query = url.searchParams.get('query') ?? '';
  const iri = query.split('{ <')[1]?.split('>')[0] ?? '';
  const bindings = !DATASETS.has(iri)
    ? []
    : [
        DATASETS.get(iri) === undefined
          ? {}
          : { title: { type: 'literal', value: DATASETS.get(iri) } },
      ];
  response.writeHead(200, { 'content-type': 'application/sparql-results+json' });
  response.end(JSON.stringify({ head: { vars: ['title'] }, results: { bindings } }));
});

server.listen(port, () => console.log(`Metadata Point stub listening on ${port}`));
