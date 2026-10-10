import type { Route } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { SourceList } from './sources/source-list/source-list';

export const appRoutes: Route[] = [
  { path: '', redirectTo: 'sources', pathMatch: 'full' },
  { path: 'sources', component: SourceList, canActivate: [authGuard] },
];
