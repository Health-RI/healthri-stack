import type { Route } from '@angular/router';
import { ContentPage } from './pages/content-page/content-page';

/** The portal's pages are content, not routes: any path is handed to `ContentPage`, which asks
 * the server what is there. */
export const appRoutes: Route[] = [{ path: '**', component: ContentPage }];
