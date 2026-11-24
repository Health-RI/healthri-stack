/**
 * Persistent identifiers (PIDs) as the identity of a record.
 *
 * Two records describing one dataset are found by comparing subject IRIs as strings, so every way
 * of writing one identifier has to come out as the same IRI. `identify` reduces what a person
 * pastes (a bare identifier, a `doi:` style prefix, or a resolver link) to one canonical IRI per
 * identifier, and says which scheme it belongs to.
 *
 * The same rules are implemented in Rust by `fair-data-point-server`'s `pid.rs`, which
 * canonicalises the subject of every stored record. Both are tested against `test-vectors.json`
 * in this package, so they cannot drift apart: change a rule here, change the vectors, and the
 * Rust tests fail until it follows.
 *
 * Only printable ASCII is recognised. Anything else is "not a PID" and is left alone.
 */

/** The identifier schemes this library knows. */
export const PidScheme = {
  doi: 'doi',
  handle: 'handle',
  ark: 'ark',
  urnNbn: 'urn-nbn',
  w3id: 'w3id',
} as const;
export type PidScheme = (typeof PidScheme)[keyof typeof PidScheme];

/** An identifier, recognised and written in its one canonical form. */
export interface Pid {
  readonly scheme: PidScheme;
  /** The IRI a record under this identifier has as its subject. */
  readonly canonicalIri: string;
  /** The identifier as people write it (`10.5281/zenodo.1`, `ark:/12345/x1`). */
  readonly display: string;
  /** Where the identifier resolves, for a link. */
  readonly resolverUrl: string;
}

/** What a person is told a scheme is, and what one looks like. */
export interface PidSchemeInfo {
  readonly scheme: PidScheme;
  readonly label: string;
  readonly example: string;
}

/** The schemes, in the order they are offered and explained to a person. */
export const PID_SCHEMES: readonly PidSchemeInfo[] = [
  { scheme: PidScheme.doi, label: 'DOI', example: '10.5281/zenodo.1234567' },
  { scheme: PidScheme.handle, label: 'Handle', example: '21.T11148/abc123' },
  { scheme: PidScheme.ark, label: 'ARK', example: 'ark:/12345/x6np1wh8k' },
  { scheme: PidScheme.urnNbn, label: 'URN:NBN', example: 'urn:nbn:nl:ui:13-abc-123' },
  { scheme: PidScheme.w3id, label: 'w3id', example: 'https://w3id.org/health-ri/dataset/1' },
];

/** The label of `scheme` for a person ("DOI", "URN:NBN"). */
export function pidSchemeLabel(scheme: PidScheme): string {
  return PID_SCHEMES.find((info) => info.scheme === scheme)?.label ?? scheme;
}

// Resolvers and the prefixes a pasted identifier may carry. Protocol values, not configuration.
const DOI_RESOLVER = 'https://doi.org/';
const HANDLE_RESOLVER = 'https://hdl.handle.net/';
const ARK_RESOLVER = 'https://n2t.net/';
const NBN_RESOLVER = 'https://nbn-resolving.org/';
const W3ID_ORIGIN = 'https://w3id.org/';

const DOI_PREFIXES: readonly string[] = [
  'https://doi.org/',
  'http://doi.org/',
  'https://dx.doi.org/',
  'http://dx.doi.org/',
  'https://hdl.handle.net/',
  'http://hdl.handle.net/',
  'doi:',
  'hdl:',
];
const HANDLE_PREFIXES: readonly string[] = [
  'https://hdl.handle.net/',
  'http://hdl.handle.net/',
  'hdl:',
];

/** An identifier is at most a few hundred characters; refusing more keeps matching cheap. */
const MAX_INPUT_LENGTH = 300;

/** Printable ASCII only: no whitespace, no control characters, nothing beyond U+007E. */
const PRINTABLE_ASCII = /^[!-~]+$/;

/* eslint-disable security/detect-unsafe-regex -- every pattern is anchored, built from disjoint character classes and only ever applied to input of at most MAX_INPUT_LENGTH characters, so none can backtrack badly. */
// A DOI: `10.`, a registrant code of four to nine digits (dot-separated subdivisions allowed), a
// slash and a suffix.
const DOI_PATTERN = /^10\.\d{4,9}(?:\.\d+)*\/\S+$/;
// A Handle: a naming authority of dot-separated parts (`21.T11148`, `20.500.12345`) and a local
// name. A `10.` authority is a DOI, never a Handle.
const HANDLE_PATTERN = /^\d+(?:\.[0-9A-Za-z-]+)+\/\S+$/;
const DOI_AUTHORITY = /^10\./;
// An ARK, written alone or inside a resolver link on any host: `ark:/NAAN/name`.
const ARK_PATTERN = /^(?:https?:\/\/[^/]+\/)?ark:\/?([0-9A-Za-z]{5,9})\/(\S+)$/i;
// A URN:NBN: `urn:nbn:` and a two-letter country code, then the rest.
const URN_NBN_PATTERN = /^urn:nbn:([a-z]{2}):(\S+)$/i;
// A w3id.org address, with or without its scheme.
const W3ID_PATTERN = /^(?:https?:\/\/)?w3id\.org\/(\S+)$/i;
/* eslint-enable security/detect-unsafe-regex */

/** Removes `prefix` from the start of `input`, ignoring case, if it is there. */
function withoutPrefix(input: string, prefixes: readonly string[]): string {
  const lower = input.toLowerCase();
  const prefix = prefixes.find((candidate) => lower.startsWith(candidate));
  return prefix === undefined ? input : input.slice(prefix.length);
}

/** Cuts a query string or fragment off: an ARK's `?info` is a question about it, not part of it. */
function withoutQuery(value: string): string {
  const cut = value.search(/[?#]/);
  return cut === -1 ? value : value.slice(0, cut);
}

function doi(input: string): Pid | null {
  const bare = withoutPrefix(input, DOI_PREFIXES).toLowerCase();
  // DOI names are case-insensitive (ISO 26324), so the canonical form is lower case: two writings
  // of one DOI must give one IRI.
  return DOI_PATTERN.test(bare)
    ? {
        scheme: PidScheme.doi,
        canonicalIri: `${DOI_RESOLVER}${bare}`,
        display: bare,
        resolverUrl: `${DOI_RESOLVER}${bare}`,
      }
    : null;
}

function handle(input: string): Pid | null {
  const bare = withoutPrefix(input, HANDLE_PREFIXES);
  if (!HANDLE_PATTERN.test(bare) || DOI_AUTHORITY.test(bare)) {
    return null;
  }
  // The naming authority is case-insensitive; the local name after the slash is not.
  const slash = bare.indexOf('/');
  const normalized = `${bare.slice(0, slash).toLowerCase()}${bare.slice(slash)}`;
  return {
    scheme: PidScheme.handle,
    canonicalIri: `${HANDLE_RESOLVER}${normalized}`,
    display: normalized,
    resolverUrl: `${HANDLE_RESOLVER}${normalized}`,
  };
}

function ark(input: string): Pid | null {
  const match = ARK_PATTERN.exec(withoutQuery(input));
  if (match === null) {
    return null;
  }
  // Hyphens in an ARK's name are not significant (the ARK specification), so they are dropped.
  const naan = (match[1] ?? '').toLowerCase();
  const name = (match[2] ?? '').replaceAll('-', '');
  if (name === '') {
    return null;
  }
  const display = `ark:/${naan}/${name}`;
  return {
    scheme: PidScheme.ark,
    canonicalIri: `${ARK_RESOLVER}${display}`,
    display,
    resolverUrl: `${ARK_RESOLVER}${display}`,
  };
}

function urnNbn(input: string): Pid | null {
  const match = URN_NBN_PATTERN.exec(input);
  if (match === null) {
    return null;
  }
  const canonical = `urn:nbn:${(match[1] ?? '').toLowerCase()}:${match[2] ?? ''}`;
  return {
    scheme: PidScheme.urnNbn,
    canonicalIri: canonical,
    display: canonical,
    // The international NBN resolver, which routes any country's URN:NBN.
    resolverUrl: `${NBN_RESOLVER}${canonical}`,
  };
}

function w3id(input: string): Pid | null {
  const match = W3ID_PATTERN.exec(input);
  const path = match?.[1];
  if (path === undefined || path.replaceAll('/', '') === '') {
    return null;
  }
  return {
    scheme: PidScheme.w3id,
    canonicalIri: `${W3ID_ORIGIN}${path}`,
    display: `w3id.org/${path}`,
    resolverUrl: `${W3ID_ORIGIN}${path}`,
  };
}

/** The recognisers, most specific first: a DOI before a Handle, which is the more general. */
const RECOGNISERS: readonly ((input: string) => Pid | null)[] = [doi, ark, urnNbn, w3id, handle];

const TRIMMED = ' \t\n\r';

/** Trims ASCII whitespace only, so every implementation trims exactly the same characters. */
function trimAscii(input: string): string {
  let start = 0;
  let end = input.length;
  while (start < end && TRIMMED.includes(input.charAt(start))) {
    start += 1;
  }
  while (end > start && TRIMMED.includes(input.charAt(end - 1))) {
    end -= 1;
  }
  return input.slice(start, end);
}

/**
 * Recognises what a person typed as a persistent identifier, or `null` when it is none of the
 * supported schemes. Surrounding whitespace is ignored.
 */
export function identify(input: string): Pid | null {
  const trimmed = trimAscii(input);
  if (trimmed.length === 0 || trimmed.length > MAX_INPUT_LENGTH || !PRINTABLE_ASCII.test(trimmed)) {
    return null;
  }
  for (const recognise of RECOGNISERS) {
    const pid = recognise(trimmed);
    if (pid !== null) {
      return pid;
    }
  }
  return null;
}

/**
 * The IRI to compare a record's subject by: its canonical form when it is a PID in any supported
 * written form, otherwise `iri` unchanged. Never invents an identity for an IRI that is not one.
 */
export function canonicalSubject(iri: string): string {
  return identify(iri)?.canonicalIri ?? iri;
}
