import type { Route } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { NotFoundPage } from './not-found/not-found-page';
import { NewRequest } from './requests/new-request/new-request';
import { RequestEditor } from './requests/request-editor/request-editor';
import { RequestList } from './requests/request-list/request-list';
import { StartPage } from './start/start-page';

export const appRoutes: Route[] = [
  { path: '', component: StartPage, canActivate: [authGuard] },
  { path: 'requests', component: RequestList, canActivate: [authGuard] },
  {
    path: 'assigned',
    component: RequestList,
    data: { assigned: true },
    canActivate: [authGuard],
  },
  // Before `requests/:id`, which would otherwise take "new" for an id.
  { path: 'requests/new', component: NewRequest, canActivate: [authGuard] },
  { path: 'requests/:id', component: RequestEditor, canActivate: [authGuard] },
  { path: '**', component: NotFoundPage },
];
