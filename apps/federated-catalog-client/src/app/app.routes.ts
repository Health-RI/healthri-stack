import type { Route } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { SearchPage } from './search/search-page/search-page';
import { SourceList } from './sources/source-list/source-list';

export const appRoutes: Route[] = [
  { path: '', redirectTo: 'search', pathMatch: 'full' },
  { path: 'search', component: SearchPage, canActivate: [authGuard] },
  { path: 'sources', component: SourceList, canActivate: [authGuard] },
];
