import type { Route } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { productOwnerGuard } from './core/product-owner.guard';
import { ChatPage } from './chat/chat-page/chat-page';
import { Home } from './home/home';

export const appRoutes: Route[] = [
  { path: '', component: Home, canActivate: [authGuard] },
  { path: 'products/:id', component: ChatPage, canActivate: [authGuard, productOwnerGuard] },
];
