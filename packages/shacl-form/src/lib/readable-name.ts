/**
 * A name a person can read for something that is only known by its IRI: a type, or a value that is
 * a link to a term in someone else's vocabulary (an access right, a licence). It is the last part
 * of the IRI tidied up, never a lookup: the vocabulary's own label is not available here, so a
 * code such as `HEAL` stays as it is, and a caller keeps the full IRI as the link and its hover.
 */

/** A file extension a web address often ends in, which is not part of the name. */
const FILE_EXTENSION = /\.(?:html?|ttl|rdf|jsonld?|xml)$/i;

/** A name written entirely in capitals, digits and underscores: a code from a controlled list. */
const CODE = /^[A-Z0-9_]+$/;

/** The longest all-capitals name without a separator that is left alone as an acronym. */
const MAX_ACRONYM_LENGTH = 4;

function lastPart(iri: string): string {
  const trimmed = iri.replace(/[/#:]+$/, '');
  const at = Math.max(trimmed.lastIndexOf('#'), trimmed.lastIndexOf('/'), trimmed.lastIndexOf(':'));
  return trimmed.slice(at + 1);
}

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    // A stray `%` is not an escape; the part is already as readable as it will get.
    return part;
  }
}

function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * `…/access-right/PUBLIC` is "Public", `…/NON_PUBLIC` is "Non public", `dcat#DataService` is
 * "Data service", `…/licenses/CC-BY-4.0.html` is "CC-BY-4.0", `…/theme/HEAL` stays "HEAL". A
 * name with nothing to untangle is kept as written; an IRI with no last part is returned whole.
 */
export function readableName(iri: string): string {
  const part = decode(lastPart(iri)).replace(FILE_EXTENSION, '');
  if (part === '') {
    return iri;
  }
  if (CODE.test(part)) {
    return part.length <= MAX_ACRONYM_LENGTH && !part.includes('_')
      ? part
      : sentenceCase(part.replace(/_/g, ' ').toLowerCase());
  }
  const spaced = part.replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  if (spaced === part) {
    // Nothing to untangle (`cc-by`, `Dataset`, `CC-BY-4.0`): it is already as the author wrote it.
    return part;
  }
  const words = spaced
    .split(' ')
    // A word split off a camel-case name reads as part of a sentence: "Data service".
    .map((word, index) => (index > 0 && /^[A-Z][a-z]+$/.test(word) ? word.toLowerCase() : word));
  return sentenceCase(words.join(' '));
}
