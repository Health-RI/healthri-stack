import { Component, computed, input, signal } from '@angular/core';
import type { Template, TicketType } from '../../core/chat.model';

/**
 * The empty ticket, before anything is drafted: what each type asks for, so a Product Owner sees
 * what the assistant will fill in as they talk. It shows the real templates (from the server),
 * not an example, so there is nothing made up to mistake for a draft.
 */
@Component({
  selector: 'pob-template-preview',
  templateUrl: './template-preview.html',
  styleUrl: './template-preview.scss',
})
export class TemplatePreview {
  /** The templates of the ticket types the product's Jira project can take. */
  readonly templates = input.required<readonly Template[]>();

  private readonly picked = signal<TicketType | null>(null);

  protected readonly selected = computed<Template | undefined>(() => {
    const templates = this.templates();
    return templates.find((template) => template.ticket_type === this.picked()) ?? templates[0];
  });

  protected pick(type: TicketType): void {
    this.picked.set(type);
  }
}
