import { Component, ElementRef, viewChild } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Header } from './layout/header/header';
import { SessionNotice } from './shared/session-notice/session-notice';

@Component({
  imports: [RouterOutlet, Header, SessionNotice],
  selector: 'mdp-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  private readonly main = viewChild.required<ElementRef<HTMLElement>>('main');

  /**
   * Moves keyboard focus past the header to the content, for someone who tabs rather than points:
   * without it every page makes them tab through the navigation first. Handled here, not left to
   * the browser's own jump to `#main`, which would put the fragment in the router's URL.
   */
  protected skipToContent(event: Event): void {
    event.preventDefault();
    this.main().nativeElement.focus();
  }
}
