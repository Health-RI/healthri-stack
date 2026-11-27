import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { RepeatableValue } from '../repeatable-value-list/repeatable-values';
import { UrlList, type UrlListLabels, linkFor } from './url-list';

const LABELS: UrlListLabels = {
  entry: 'Landing page',
  placeholder: 'Add a URL',
  language: 'Language',
  add: 'Add or update',
  edit: (url) => `Edit ${url}`,
  remove: (url) => `Remove ${url}`,
  removeInvalid: (count) => `Remove ${count} invalid items`,
};

const PAGE = 'https://example.org/datasets/heart-failure-cohort?lang=en,nl';

@Component({
  imports: [UrlList],
  templateUrl: './url-list.spec.host.html',
})
class TestHost {
  readonly value = signal<readonly RepeatableValue[]>([]);
  readonly disabled = signal(false);
  readonly labels = LABELS;
}

describe('linkFor', () => {
  it('links only http and https URLs', () => {
    expect(linkFor(PAGE)).toBe(PAGE);
    expect(linkFor('http://test')).toBe('http://test');
    expect(linkFor('javascript:alert(1)')).toBeNull();
    expect(linkFor('mailto:data@example.org')).toBeNull();
    expect(linkFor('not a url')).toBeNull();
  });
});

describe('UrlList', () => {
  let fixture: ComponentFixture<TestHost>;
  let host: TestHost;

  function render(): void {
    fixture.detectChanges();
  }

  function entry(): HTMLInputElement {
    return fixture.nativeElement.querySelector('input[data-repeatable-entry]');
  }

  function rows(): HTMLElement[] {
    return Array.from(fixture.nativeElement.querySelectorAll('.value-row'));
  }

  function type(text: string): void {
    entry().value = text;
    entry().dispatchEvent(new Event('input'));
    render();
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TestHost] }).compileComponents();
    fixture = TestBed.createComponent(TestHost);
    host = fixture.componentInstance;
    render();
  });

  it('asks for a URL, so a phone shows its URL keyboard', () => {
    expect(entry().type).toBe('url');
    expect(entry().getAttribute('aria-label')).toBe('Landing page');
  });

  it('adds one URL per entry on Enter, never splitting on a comma', () => {
    type(PAGE);
    entry().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    render();
    expect(host.value()).toEqual([{ value: PAGE }]);
  });

  it('shows a web URL as a link that opens in a new tab, anything else as text', () => {
    host.value.set([{ value: PAGE }, { value: 'javascript:alert(1)', errors: ['Not a web URL'] }]);
    render();
    const link = rows()[0]?.querySelector('a') as HTMLAnchorElement;
    expect(link.href).toBe(PAGE);
    expect(link.target).toBe('_blank');
    expect(link.rel).toBe('noopener noreferrer');
    expect(rows()[1]?.querySelector('a')).toBeNull();
    expect(rows()[1]?.querySelector('.value-row__text')?.textContent?.trim()).toBe(
      'javascript:alert(1)',
    );
  });

  it('edits a URL from its pencil button', () => {
    host.value.set([{ value: PAGE }]);
    render();
    const edit = rows()[0]?.querySelector('[data-repeatable-item]') as HTMLButtonElement;
    expect(edit.getAttribute('aria-label')).toBe(`Edit ${PAGE}`);
    edit.click();
    render();
    expect(entry().value).toBe(PAGE);
    expect(edit.getAttribute('aria-pressed')).toBe('true');
    type('https://example.org/datasets/hf');
    entry().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    render();
    expect(host.value()).toEqual([{ value: 'https://example.org/datasets/hf' }]);
  });

  it('keeps the link but drops the buttons when disabled', () => {
    host.value.set([{ value: PAGE }]);
    host.disabled.set(true);
    render();
    expect(rows()[0]?.querySelector('a')).not.toBeNull();
    expect(rows()[0]?.querySelector('button')).toBeNull();
  });
});
