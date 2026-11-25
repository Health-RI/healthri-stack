import type { PersonalDataKind } from './chat.model';

/** What each kind of personal data the server recognises is called to a person. */
const LABELS = new Map<PersonalDataKind, string>([
  ['email', 'an email address'],
  ['iban', 'a bank account number (IBAN)'],
  ['bsn', 'a citizen service number (BSN)'],
  ['phone', 'a phone number'],
]);

/** The flags in words, e.g. "an email address and a phone number". Empty when there are none. */
export function describePersonalData(kinds: readonly PersonalDataKind[]): string {
  const labels = kinds.map((kind) => LABELS.get(kind) ?? kind);
  const last = labels.pop();
  if (last === undefined) {
    return '';
  }
  return labels.length === 0 ? last : `${labels.join(', ')} and ${last}`;
}
