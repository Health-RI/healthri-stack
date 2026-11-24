import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PID_SCHEMES, PidScheme, canonicalSubject, identify, pidSchemeLabel } from './pid';

interface Vectors {
  readonly recognised: readonly {
    readonly input: string;
    readonly scheme: string;
    readonly canonicalIri: string;
    readonly display: string;
    readonly resolverUrl: string;
  }[];
  readonly unrecognised: readonly string[];
}

// The vectors both this library and `fair-data-point-server`'s `pid.rs` are tested against.
/* eslint-disable security/detect-non-literal-fs-filename -- a fixed path inside this package. */
const vectors = JSON.parse(
  readFileSync(join(__dirname, '../../test-vectors.json'), 'utf8'),
) as Vectors;
/* eslint-enable security/detect-non-literal-fs-filename */

describe('identify', () => {
  it.each(vectors.recognised.map((vector) => [vector.input, vector] as const))(
    'recognises %j',
    (_input, vector) => {
      expect(identify(vector.input)).toEqual({
        scheme: vector.scheme,
        canonicalIri: vector.canonicalIri,
        display: vector.display,
        resolverUrl: vector.resolverUrl,
      });
    },
  );

  it.each(vectors.unrecognised.map((input) => [input] as const))('refuses %j', (input) => {
    expect(identify(input)).toBeNull();
  });

  it('refuses an identifier longer than any real one', () => {
    expect(identify(`10.5281/${'a'.repeat(400)}`)).toBeNull();
  });

  it('covers every scheme in the vectors', () => {
    const covered = new Set(vectors.recognised.map((vector) => vector.scheme));
    expect([...covered].sort()).toEqual(Object.values(PidScheme).sort());
  });
});

describe('canonicalSubject', () => {
  it('writes every form of one identifier as one IRI', () => {
    const forms = [
      '10.5281/zenodo.1',
      'doi:10.5281/ZENODO.1',
      'http://dx.doi.org/10.5281/zenodo.1',
    ];
    expect(new Set(forms.map(canonicalSubject))).toEqual(
      new Set(['https://doi.org/10.5281/zenodo.1']),
    );
  });

  it('leaves an IRI that is not a persistent identifier unchanged', () => {
    for (const iri of [
      'urn:uuid:11111111-1111-4111-8111-111111111111',
      'https://data.example/ds/1',
    ]) {
      expect(canonicalSubject(iri)).toBe(iri);
    }
  });
});

describe('pidSchemeLabel', () => {
  it('names every scheme for a person', () => {
    expect(PID_SCHEMES.map((info) => pidSchemeLabel(info.scheme))).toEqual([
      'DOI',
      'Handle',
      'ARK',
      'URN:NBN',
      'w3id',
    ]);
  });

  it('gives every scheme an example that is recognised as that scheme', () => {
    for (const info of PID_SCHEMES) {
      expect(identify(info.example)?.scheme).toBe(info.scheme);
    }
  });
});
