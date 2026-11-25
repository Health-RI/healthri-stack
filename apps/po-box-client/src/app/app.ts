import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Header } from './layout/header/header';

@Component({
  imports: [RouterOutlet, Header],
  selector: 'pob-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {}
