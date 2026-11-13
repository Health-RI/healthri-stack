import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Header } from './layout/header/header';
import { SessionNotice } from './shared/session-notice/session-notice';

@Component({
  imports: [RouterOutlet, Header, SessionNotice],
  selector: 'fdp-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {}
