import { Component, computed, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Button } from '../button/button';
import { RemoveInvalid } from '../remove-invalid/remove-invalid';
import {
  RepeatableValueList,
  type RepeatableValueListLabels,
} from '../repeatable-value-list/repeatable-value-list';
import { splitOnCommas as splitText } from '../repeatable-value-list/repeatable-values';
import { Select } from '../select/select';
import { TextField } from '../text-field/text-field';

/** The words of a badge list: the shared ones of every list control. */
export type TagInputLabels = RepeatableValueListLabels;

/**
 * A repeatable single-line text (`dcat:keyword`, a language-tagged `dct:title`) as badges under an
 * entry field, ported from fairdata-form's `tags.html` and `tag-input.js`. Typing one value, or
 * several separated by commas, and pressing Enter or the add button adds a badge per value. The
 * behaviour (editing a badge in place, removing, the keyboard, the per-language picker and cap,
 * flagged values) is `RepeatableValueList`'s; see there.
 *
 * Commas split, except with `splitOnCommas` off or `maxPerLanguage` 1: a field that holds one value
 * per language (a title) keeps a comma as part of its one value.
 */
@Component({
  selector: 'ui-tag-input',
  imports: [Button, NgTemplateOutlet, RemoveInvalid, Select, TextField],
  templateUrl: './tag-input.html',
  styleUrl: './tag-input.scss',
})
export class TagInput extends RepeatableValueList {
  readonly labels = input.required<TagInputLabels>();
  /** Whether a comma separates values; ignored (never splits) when `maxPerLanguage` is 1. */
  readonly splitOnCommas = input(true);

  private readonly splits = computed(() => this.splitOnCommas() && this.maxPerLanguage() !== 1);

  protected split(text: string): string[] {
    return this.splits() ? splitText(text) : [text];
  }

  protected commitsOn(): boolean {
    return true;
  }
}
