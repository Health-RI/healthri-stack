import { Component } from '@angular/core';
import { ErrorState } from '../error-state/error-state';

/** The page for an address that leads nowhere in this app. */
@Component({
  selector: 'fdp-not-found',
  imports: [ErrorState],
  templateUrl: './not-found.html',
})
export class NotFound {}
