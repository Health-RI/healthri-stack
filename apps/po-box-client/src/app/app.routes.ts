import type { Route } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { productEditorGuard } from './core/product-editor.guard';
import { unsavedChangesGuard } from './core/unsaved-changes.guard';
import { CatalogEditPage } from './catalog/catalog-edit-page/catalog-edit-page';
import { CatalogPage } from './catalog/catalog-page/catalog-page';
import { ChatPage } from './chat/chat-page/chat-page';
import { Home } from './home/home';

export const appRoutes: Route[] = [
  // Public: it offers to sign in when nobody is, and lists the products when someone is.
  { path: '', component: Home },
  { path: 'products/:id', component: ChatPage, canActivate: [authGuard] },
  // Only for the people the server lists as editors of the products and projects.
  { path: 'catalog', component: CatalogPage, canActivate: [productEditorGuard] },
  {
    path: 'catalog/new',
    component: CatalogEditPage,
    canActivate: [productEditorGuard],
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'catalog/:id/edit',
    component: CatalogEditPage,
    canActivate: [productEditorGuard],
    canDeactivate: [unsavedChangesGuard],
  },
];
