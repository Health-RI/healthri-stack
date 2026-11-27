import { inject } from '@angular/core';
import { type Route, Router } from '@angular/router';
import { Catalogue } from './catalogue/catalogue';
import { authGuard } from './core/auth.guard';
import { Home } from './home/home';
import { ResourceDetail } from './resources/resource-detail/resource-detail';
import { ResourceEditor } from './resources/resource-editor/resource-editor';
import { ResourceCreate } from './resources/resource-create/resource-create';
import { CREATE_MODE_PARAM, CreateMode } from './resources/resource-create/create-mode';
import { schemaCuratorGuard } from './schemas/schema-curator.guard';
import { SchemaDetail } from './schemas/schema-detail/schema-detail';
import { SchemaDrafts } from './schemas/schema-drafts/schema-drafts';
import { SchemaDraftEditor } from './schemas/schema-draft-editor/schema-draft-editor';
import { SchemaEditor } from './schemas/schema-editor/schema-editor';
import { SchemaList } from './schemas/schema-list/schema-list';
import { SchemaVersionCompare } from './schemas/schema-version-compare/schema-version-compare';
import { SchemaVersionDetail } from './schemas/schema-version-detail/schema-version-detail';
import { SchemaVersions } from './schemas/schema-versions/schema-versions';
import { NotFound } from './shared/not-found/not-found';
import { SparqlPage } from './search/sparql-page/sparql-page';
import { SCHEMA_QUERY_PARAM } from './search/search-builder/search-builder.service';

export const appRoutes: Route[] = [
  // Reading needs no sign-in: the front page, the catalogue, records, schemas and their versions
  // are open to anyone, as the server's open routes are. Only the pages that change something
  // (creating, editing, drafting) carry `authGuard`.
  { path: '', title: 'Home', component: Home, pathMatch: 'full' },
  { path: 'schemas', title: 'Schemas', component: SchemaList },
  // Must be registered before 'schemas/:id' below - same ordering reason as the resources
  // routes further down: ':id' is a param and would otherwise swallow the literal 'create'.
  {
    path: 'schemas/create',
    title: 'New schema',
    component: SchemaEditor,
    canActivate: [authGuard, schemaCuratorGuard],
  },
  // Also before 'schemas/:id', for the same reason.
  {
    path: 'schemas/drafts',
    title: 'Schema drafts',
    component: SchemaDrafts,
    canActivate: [authGuard, schemaCuratorGuard],
  },
  { path: 'schemas/:id', title: 'Schema', component: SchemaDetail },
  {
    path: 'schemas/:schemaId/draft',
    title: 'Edit schema draft',
    component: SchemaDraftEditor,
    canActivate: [authGuard, schemaCuratorGuard],
  },
  {
    path: 'schemas/:schemaId/versions',
    title: 'Schema versions',
    component: SchemaVersions,
  },
  // Must be registered before 'schemas/:schemaId/versions/:version' below - same ordering reason
  // as 'schemas/create' above: ':version' is a param and would otherwise swallow the literal
  // 'compare' segment.
  {
    path: 'schemas/:schemaId/versions/compare',
    title: 'Compare schema versions',
    component: SchemaVersionCompare,
  },
  {
    path: 'schemas/:schemaId/versions/:version',
    title: 'Schema version',
    component: SchemaVersionDetail,
  },
  // A schema's resources are the catalogue narrowed to that schema; there is no separate list.
  {
    path: 'schemas/:schemaId/resources',
    // 'full', or the redirect would also take 'schemas/:id/resources/create' and '.../:id'.
    pathMatch: 'full',
    redirectTo: ({ params }) =>
      inject(Router).createUrlTree(['/resources'], {
        queryParams: { [SCHEMA_QUERY_PARAM]: params['schemaId'] },
      }),
  },
  // 'create' and ':id/edit' must be registered before ':id' below - Angular matches routes in
  // array order, and ':id' (a param) would otherwise capture the literal segment 'create' too.
  {
    path: 'schemas/:schemaId/resources/create',
    title: 'New resource',
    component: ResourceEditor,
    canActivate: [authGuard],
  },
  {
    path: 'schemas/:schemaId/resources/:id',
    title: 'Resource',
    component: ResourceDetail,
  },
  // Resources are a top-level concept (a resource may conform to zero, one, or several schemas,
  // not just the one it happens to be browsed under) - these routes are the primary way to
  // reach one directly; the schema-scoped routes above are a filtered view over the same data.
  { path: 'resources', title: 'Catalogue', component: Catalogue },
  // Registered before 'resources/:id' below, which would otherwise take 'sparql' for an id.
  {
    path: 'resources/sparql',
    title: 'Advanced search (SPARQL)',
    component: SparqlPage,
  },
  // Making a resource is one page with two ways in, a form and a file import (`?mode=import`).
  {
    path: 'resources/create',
    title: 'New resource',
    component: ResourceCreate,
    canActivate: [authGuard],
  },
  // The import used to be a page of its own; its address now opens that way of making a resource.
  {
    path: 'resources/import',
    pathMatch: 'full',
    redirectTo: () =>
      inject(Router).createUrlTree(['/resources/create'], {
        queryParams: { [CREATE_MODE_PARAM]: CreateMode.import },
      }),
  },
  {
    path: 'resources/:id/edit',
    title: 'Edit resource',
    component: ResourceEditor,
    canActivate: [authGuard],
  },
  { path: 'resources/:id', title: 'Resource', component: ResourceDetail },
  // The old search page: its text and facet parameters are the catalogue's, so they carry over.
  { path: 'search', pathMatch: 'full', redirectTo: 'resources' },
  // Anything else: say so, rather than leaving a blank page.
  { path: '**', title: 'Page not found', component: NotFound },
];
