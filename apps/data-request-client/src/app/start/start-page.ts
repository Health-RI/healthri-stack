import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Banner, Button } from '@health-ri/ui';

@Component({
  selector: 'dr-start-page',
  imports: [RouterLink, Banner, Button],
  templateUrl: './start-page.html',
})
export class StartPage {}
