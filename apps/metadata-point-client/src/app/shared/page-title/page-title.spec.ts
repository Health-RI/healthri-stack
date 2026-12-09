import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { Router, TitleStrategy, provideRouter } from '@angular/router';
import { Component } from '@angular/core';
import { APP_TITLE, PageTitleService } from './page-title.service';
import { PageTitleStrategy } from './page-title.strategy';

@Component({ templateUrl: './page-title-test-host.html' })
class Page {}

describe('page titles', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'catalogue', component: Page, title: 'Catalogue' },
          { path: 'untitled', component: Page },
        ]),
        { provide: TitleStrategy, useClass: PageTitleStrategy },
      ],
    });
  });

  it('puts the application after the page', () => {
    const service = TestBed.inject(PageTitleService);
    expect(service.format('Catalogue')).toBe(`Catalogue · ${APP_TITLE}`);
  });

  it('is the application alone for a page with no name', () => {
    const service = TestBed.inject(PageTitleService);
    expect(service.format(undefined)).toBe(APP_TITLE);
    expect(service.format('   ')).toBe(APP_TITLE);
  });

  it('names the tab after the route the person is on', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/catalogue');
    expect(TestBed.inject(Title).getTitle()).toBe(`Catalogue · ${APP_TITLE}`);

    await router.navigateByUrl('/untitled');
    expect(TestBed.inject(Title).getTitle()).toBe(APP_TITLE);
  });

  it('lets a page name itself once it knows what it is about', () => {
    TestBed.inject(PageTitleService).set('Cohort 2020');
    expect(TestBed.inject(Title).getTitle()).toBe(`Cohort 2020 · ${APP_TITLE}`);
  });
});
