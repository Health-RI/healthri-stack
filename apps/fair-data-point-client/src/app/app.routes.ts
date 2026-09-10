import type { Route } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { SchemaDetail } from './schemas/schema-detail/schema-detail';
import { SchemaList } from './schemas/schema-list/schema-list';

export const appRoutes: Route[] = [
  { path: '', redirectTo: 'schemas', pathMatch: 'full' },
  { path: 'schemas', component: SchemaList, canActivate: [authGuard] },
  { path: 'schemas/:id', component: SchemaDetail, canActivate: [authGuard] },
];
