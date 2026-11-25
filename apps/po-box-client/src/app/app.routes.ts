import type { Route } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { ChatPage } from './chat/chat-page/chat-page';
import { Home } from './home/home';

export const appRoutes: Route[] = [
  // Public: it offers to sign in when nobody is, and lists the products when someone is.
  { path: '', component: Home },
  { path: 'products/:id', component: ChatPage, canActivate: [authGuard] },
];
