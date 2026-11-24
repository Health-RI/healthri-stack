import type { Route } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { Home } from './home/home';

export const appRoutes: Route[] = [{ path: '', component: Home, canActivate: [authGuard] }];
