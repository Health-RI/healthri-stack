import type { Route } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { ResourceDetail } from './resources/resource-detail/resource-detail';
import { ResourceEditor } from './resources/resource-editor/resource-editor';
import { ResourceList } from './resources/resource-list/resource-list';
import { SchemaDetail } from './schemas/schema-detail/schema-detail';
import { SchemaDraftEditor } from './schemas/schema-draft-editor/schema-draft-editor';
import { SchemaEditor } from './schemas/schema-editor/schema-editor';
import { SchemaList } from './schemas/schema-list/schema-list';
import { SchemaVersionCompare } from './schemas/schema-version-compare/schema-version-compare';
import { SchemaVersionDetail } from './schemas/schema-version-detail/schema-version-detail';
import { SchemaVersions } from './schemas/schema-versions/schema-versions';
import { SearchPage } from './search/search-page/search-page';

export const appRoutes: Route[] = [
  { path: '', redirectTo: 'schemas', pathMatch: 'full' },
  { path: 'schemas', component: SchemaList, canActivate: [authGuard] },
  // Must be registered before 'schemas/:id' below - same ordering reason as the resources
  // routes further down: ':id' is a param and would otherwise swallow the literal 'create'.
  { path: 'schemas/create', component: SchemaEditor, canActivate: [authGuard] },
  { path: 'schemas/:id', component: SchemaDetail, canActivate: [authGuard] },
  { path: 'schemas/:schemaId/draft', component: SchemaDraftEditor, canActivate: [authGuard] },
  { path: 'schemas/:schemaId/versions', component: SchemaVersions, canActivate: [authGuard] },
  // Must be registered before 'schemas/:schemaId/versions/:version' below - same ordering reason
  // as 'schemas/create' above: ':version' is a param and would otherwise swallow the literal
  // 'compare' segment.
  {
    path: 'schemas/:schemaId/versions/compare',
    component: SchemaVersionCompare,
    canActivate: [authGuard],
  },
  {
    path: 'schemas/:schemaId/versions/:version',
    component: SchemaVersionDetail,
    canActivate: [authGuard],
  },
  { path: 'schemas/:schemaId/resources', component: ResourceList, canActivate: [authGuard] },
  // 'create' and ':id/edit' must be registered before ':id' below - Angular matches routes in
  // array order, and ':id' (a param) would otherwise capture the literal segment 'create' too.
  {
    path: 'schemas/:schemaId/resources/create',
    component: ResourceEditor,
    canActivate: [authGuard],
  },
  {
    path: 'schemas/:schemaId/resources/:id',
    component: ResourceDetail,
    canActivate: [authGuard],
  },
  // Resources are a top-level concept (a resource may conform to zero, one, or several schemas,
  // not just the one it happens to be browsed under) - these routes are the primary way to
  // reach one directly; the schema-scoped routes above are a filtered view over the same data.
  { path: 'resources', component: ResourceList, canActivate: [authGuard] },
  { path: 'resources/create', component: ResourceEditor, canActivate: [authGuard] },
  { path: 'resources/:id/edit', component: ResourceEditor, canActivate: [authGuard] },
  { path: 'resources/:id', component: ResourceDetail, canActivate: [authGuard] },
  { path: 'search', component: SearchPage, canActivate: [authGuard] },
];
