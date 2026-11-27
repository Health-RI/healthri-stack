import { Component, input } from '@angular/core';
import { Button } from '../button/button';
import { RemoveInvalid } from '../remove-invalid/remove-invalid';
import {
  RepeatableValueList,
  type RepeatableValueListLabels,
} from '../repeatable-value-list/repeatable-value-list';
import { Select } from '../select/select';
import { TextField } from '../text-field/text-field';

/** The words of a URL list: the shared ones, plus the button that selects a URL for editing. */
export interface UrlListLabels extends RepeatableValueListLabels {
  /** e.g. `(url) => \`Edit ${url}\`` */
  readonly edit: (value: string) => string;
}

/** The schemes a stored URL is shown as a link for; anything else (`javascript:`) stays text. */
const LINK_SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:']);

/** The URL to link to for a stored value, or `null` when it isn't a web address to open. */
export function linkFor(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  return LINK_SCHEMES.has(url.protocol) ? value : null;
}

/**
 * A repeatable URL (`foaf:page`, `dcat:landingPage`) as list rows under a single-line `type="url"`
 * entry, ported from fairdata-form's `urls.html` and `_url_entry.html`: `TagInput`'s entry (so a
 * phone shows its URL keyboard) with `TextBlockList`'s rows, since a URL is short enough to type on
 * one line but far too long to read in a badge. The behaviour is `RepeatableValueList`'s.
 *
 * Nothing splits: a comma is a legal URL character, so one entry is one URL. Each stored URL is a
 * link that opens in a new tab (the form stays), and a pencil button selects it for editing; a
 * value that isn't an `http(s)` URL is shown as plain text, never as a link.
 */
@Component({
  selector: 'ui-url-list',
  imports: [Button, RemoveInvalid, Select, TextField],
  templateUrl: './url-list.html',
  styleUrl: './url-list.scss',
})
export class UrlList extends RepeatableValueList {
  readonly labels = input.required<UrlListLabels>();

  protected readonly linkFor = linkFor;

  protected split(text: string): string[] {
    return [text];
  }

  protected commitsOn(): boolean {
    return true;
  }
}
