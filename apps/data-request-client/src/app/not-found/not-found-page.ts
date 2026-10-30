import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

/** Where an address that matches nothing in this app lands. */
@Component({
  selector: 'dr-not-found-page',
  imports: [RouterLink],
  templateUrl: './not-found-page.html',
})
export class NotFoundPage {}
