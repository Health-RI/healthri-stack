import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Header } from './layout/header/header';

@Component({
  imports: [RouterOutlet, Header],
  selector: 'fdp-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- root shell component has no state of its own; layout lives entirely in app.html.
export class App {}
