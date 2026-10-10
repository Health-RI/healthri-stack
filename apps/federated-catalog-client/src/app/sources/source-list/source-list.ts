import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Button } from '@health-ri/ui';
import { apiErrorMessage } from '../../core/api-error.model';
import { MeService } from '../../core/me.service';
import { ErrorBanner } from '../../shared/error-banner/error-banner';
import { canManageSources } from '../source-admin-role';
import { SourceHealthLabel, SourceKindLabel, type Source } from '../source.model';
import { SourceService } from '../source.service';
import { SourceForm } from '../source-form/source-form';

/** The form is closed, adding a source, or editing this one. */
type FormState = null | 'new' | Source;

/** Admin page for the sources this catalog federates to. */
@Component({
  selector: 'fc-source-list',
  imports: [DatePipe, Button, ErrorBanner, SourceForm],
  templateUrl: './source-list.html',
  styleUrl: './source-list.scss',
})
export class SourceList {
  private readonly sourceService = inject(SourceService);
  private readonly meService = inject(MeService);

  protected readonly kindLabel = SourceKindLabel;
  protected readonly healthLabel = SourceHealthLabel;

  protected readonly me = rxResource({ stream: () => this.meService.get() });
  protected readonly canManage = computed(() => {
    const user = this.me.error() ? null : this.me.value();
    return user ? canManageSources(user) : false;
  });

  // Only fetched for someone who may see it: the server answers anyone else with a 403.
  protected readonly sources = rxResource({
    params: () => (this.canManage() ? true : undefined),
    stream: () => this.sourceService.list(),
  });

  protected readonly form = signal<FormState>(null);
  protected readonly editing = computed(() => {
    const state = this.form();
    return state === 'new' ? null : state;
  });
  protected readonly confirmingDelete = signal<string | null>(null);
  protected readonly checking = signal<ReadonlySet<string>>(new Set());
  protected readonly checkingAll = signal(false);
  protected readonly actionError = signal<string | null>(null);

  protected add(): void {
    this.form.set('new');
  }

  protected edit(source: Source): void {
    this.form.set(source);
  }

  protected closeForm(): void {
    this.form.set(null);
  }

  protected onSaved(): void {
    this.closeForm();
    this.sources.reload();
  }

  protected checkOne(source: Source): void {
    this.actionError.set(null);
    this.checking.update((ids) => new Set(ids).add(source.id));
    this.sourceService.checkHealth(source.id).subscribe({
      next: () => {
        this.stopChecking(source.id);
        this.sources.reload();
      },
      error: (error: unknown) => {
        this.stopChecking(source.id);
        this.actionError.set(apiErrorMessage(error, `Unable to check ${source.label}.`));
      },
    });
  }

  protected checkAll(): void {
    this.actionError.set(null);
    this.checkingAll.set(true);
    this.sourceService.checkAllHealth().subscribe({
      next: () => {
        this.checkingAll.set(false);
        this.sources.reload();
      },
      error: (error: unknown) => {
        this.checkingAll.set(false);
        this.actionError.set(apiErrorMessage(error, 'Unable to check the sources.'));
      },
    });
  }

  protected askDelete(source: Source): void {
    this.confirmingDelete.set(source.id);
  }

  protected cancelDelete(): void {
    this.confirmingDelete.set(null);
  }

  protected confirmDelete(source: Source): void {
    this.actionError.set(null);
    this.sourceService.remove(source.id).subscribe({
      next: () => {
        this.confirmingDelete.set(null);
        this.sources.reload();
      },
      error: (error: unknown) => {
        this.confirmingDelete.set(null);
        this.actionError.set(apiErrorMessage(error, `Unable to delete ${source.label}.`));
      },
    });
  }

  private stopChecking(id: string): void {
    this.checking.update((ids) => {
      const remaining = new Set(ids);
      remaining.delete(id);
      return remaining;
    });
  }
}
