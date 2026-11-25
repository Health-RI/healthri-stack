import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { App } from './app';
import { ConfigService } from './core/config.service';
import { SessionService } from './core/session.service';

describe('App', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  it('renders the header, with who is signed in and a way to log out', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    http
      .expectOne(`${TestBed.inject(ConfigService).apiBaseUrl}/api/me`)
      .flush({ name: 'Olivia Owner' });
    await fixture.whenStable();
    fixture.detectChanges();

    const header = (fixture.nativeElement as HTMLElement).querySelector('pob-header');
    expect(header?.textContent).toContain('PO Box');
    expect(header?.textContent).toContain('Olivia Owner');
    expect(header?.textContent).toContain('Log out');
  });

  it('offers to sign in when nobody is', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    http
      .expectOne(`${TestBed.inject(ConfigService).apiBaseUrl}/api/me`)
      .flush({ error: 'sign in' }, { status: 401, statusText: 'Unauthorized' });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(
      (fixture.nativeElement as HTMLElement).querySelector('pob-header')?.textContent,
    ).toContain('Sign in with Atlassian');
  });

  it('says so when a call finds the session gone', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    http
      .expectOne(`${TestBed.inject(ConfigService).apiBaseUrl}/api/me`)
      .flush({ name: 'Olivia Owner' });
    TestBed.inject(SessionService).markExpired();
    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Your session has ended.');
  });
});
