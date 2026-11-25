import { Component } from '@angular/core';

/**
 * The reminder shown wherever a Product Owner types: what they write is sent to an external AI
 * service, so it must describe the work and not the people or patients involved.
 */
@Component({
  selector: 'pob-data-notice',
  templateUrl: './data-notice.html',
  styleUrl: './data-notice.scss',
})
export class DataNotice {}
