import type { Route } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { ResourceDetail } from './resources/resource-detail/resource-detail';
import { ResourceList } from './resources/resource-list/resource-list';
import { SchemaDetail } from './schemas/schema-detail/schema-detail';
import { SchemaList } from './schemas/schema-list/schema-list';
import { SearchPage } from './search/search-page/search-page';

export const appRoutes: Route[] = [
  { path: '', redirectTo: 'schemas', pathMatch: 'full' },
  { path: 'schemas', component: SchemaList, canActivate: [authGuard] },
  { path: 'schemas/:id', component: SchemaDetail, canActivate: [authGuard] },
  { path: 'schemas/:schemaId/resources', component: ResourceList, canActivate: [authGuard] },
  {
    path: 'schemas/:schemaId/resources/:id',
    component: ResourceDetail,
    canActivate: [authGuard],
  },
  { path: 'search', component: SearchPage, canActivate: [authGuard] },
];
