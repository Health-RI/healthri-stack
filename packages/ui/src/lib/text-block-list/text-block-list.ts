import { Component, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Button } from '../button/button';
import { RemoveInvalid } from '../remove-invalid/remove-invalid';
import {
  RepeatableValueList,
  type RepeatableValueListLabels,
} from '../repeatable-value-list/repeatable-value-list';
import { Select } from '../select/select';
import { TextField } from '../text-field/text-field';

/** The words of a text-block list: the shared ones; `add` is the add button's visible text here. */
export type TextBlockListLabels = RepeatableValueListLabels;

/**
 * A repeatable multi-line text (`dct:description` in several languages) as list rows under a
 * textarea, ported from fairdata-form's `textblocks.html`: the textarea sibling of `TagInput`, with
 * the same behaviour (`RepeatableValueList`) and a different shape. A multi-line value is
 * unreadable in a badge, so each value is a paragraph-sized row that keeps its line breaks.
 *
 * Nothing splits here: a comma and a line break both belong to prose, so one committed textarea is
 * one value. Enter inserts a new line; Ctrl+Enter (Cmd+Enter on a Mac) or the add button commits.
 */
@Component({
  selector: 'ui-text-block-list',
  imports: [Button, NgTemplateOutlet, RemoveInvalid, Select, TextField],
  templateUrl: './text-block-list.html',
  styleUrl: './text-block-list.scss',
})
export class TextBlockList extends RepeatableValueList {
  readonly labels = input.required<TextBlockListLabels>();
  /** The textarea's height in lines. */
  readonly rows = input(3);

  protected split(text: string): string[] {
    return [text];
  }

  protected commitsOn(event: KeyboardEvent): boolean {
    return event.ctrlKey || event.metaKey;
  }
}
