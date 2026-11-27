import { Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { type Breadcrumb, Breadcrumbs } from '../../shared/breadcrumbs/breadcrumbs';
import { type Tab, Tabs } from '../../shared/tabs/tabs';
import { ResourceEditor } from '../resource-editor/resource-editor';
import { ResourceImport } from '../resource-import/resource-import';
import { CREATE_MODE_PARAM, CreateMode } from './create-mode';

/** Prefix of the tab ids, so each panel can name the tab that labels it. */
const TAB_ID_PREFIX = 'create';

/**
 * Making a resource, in one place: describe one in a form, or import a file that holds one or
 * many. The way is a query parameter, so it survives a reload and the back button, and both
 * panels stay mounted so switching between them loses neither what was typed nor what was read.
 */
@Component({
  selector: 'fdp-resource-create',
  imports: [Breadcrumbs, ResourceEditor, ResourceImport, Tabs],
  templateUrl: './resource-create.html',
})
export class ResourceCreate {
  private readonly router = inject(Router);

  /** From `?mode=`; anything but `import` is the form. */
  readonly mode = input<string>();
  /** From `?type=`, which the form takes to skip choosing what to describe. */
  readonly type = input<string>();

  protected readonly CreateMode = CreateMode;
  protected readonly tabIdPrefix = TAB_ID_PREFIX;

  protected readonly breadcrumbs: readonly Breadcrumb[] = [
    { label: 'Catalogue', link: ['/resources'] },
    { label: 'New resource' },
  ];

  protected readonly tabs: readonly Tab[] = [
    { id: CreateMode.form, label: 'Fill in a form' },
    { id: CreateMode.import, label: 'Import a file' },
  ];

  protected readonly activeMode = computed<CreateMode>(() =>
    this.mode() === CreateMode.import ? CreateMode.import : CreateMode.form,
  );

  protected onModeChange(mode: string): void {
    void this.router.navigate([], {
      queryParams: { [CREATE_MODE_PARAM]: mode },
      queryParamsHandling: 'merge',
    });
  }
}
