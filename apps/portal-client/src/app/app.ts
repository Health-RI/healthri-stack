import { Component, ElementRef, effect, inject, viewChild } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { Meta, Title } from '@angular/platform-browser';
import { RouterOutlet } from '@angular/router';
import { PageService } from './core/page.service';
import { SiteService } from './core/site.service';
import { LocationService } from './core/location.service';
import { Footer } from './layout/footer/footer';
import { Header } from './layout/header/header';

const DESCRIPTION_META = 'description';

@Component({
  imports: [RouterOutlet, Header, Footer],
  selector: 'pt-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  private readonly pages = inject(PageService);
  private readonly sites = inject(SiteService);
  private readonly location = inject(LocationService);
  private readonly document = inject(DOCUMENT);
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);

  private readonly main = viewChild.required<ElementRef<HTMLElement>>('main');

  protected readonly site = () => (this.sites.site.error() ? undefined : this.sites.site.value());
  protected readonly alternates = () =>
    this.pages.page.error() ? [] : (this.pages.page.value()?.alternates ?? []);

  constructor() {
    effect(() => {
      this.document.documentElement.lang = this.location.language();
    });
    effect(() => {
      const page = this.pages.page.error() ? undefined : this.pages.page.value();
      if (!page) {
        return;
      }
      this.title.setTitle(page.document_title);
      if (page.description) {
        this.meta.updateTag({ name: DESCRIPTION_META, content: page.description });
      } else {
        this.meta.removeTag(`name="${DESCRIPTION_META}"`);
      }
    });
  }

  protected skipToContent(event: Event): void {
    event.preventDefault();
    this.main().nativeElement.focus();
  }
}
