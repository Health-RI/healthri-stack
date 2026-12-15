import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Product } from '../../core/product.model';
import { ProductLink } from './product-link';

const product: Product = {
  id: 'cat',
  name: 'Catalogue',
  summary: 'The data catalogue.',
  kind: 'project',
  boards: ['CAT'],
};

describe('ProductLink', () => {
  it('links to the chat for the product and says which board its tickets go to', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(ProductLink);
    fixture.componentRef.setInput('product', product);
    await fixture.whenStable();

    const element = fixture.nativeElement as HTMLElement;
    const link = element.querySelector('a');
    expect(link?.getAttribute('href')).toBe('/products/cat');
    expect(element.textContent).toContain('Catalogue');
    expect(element.textContent).toContain('The data catalogue.');
    expect(element.textContent).toContain('CAT board');
  });

  it('names every board its tickets can go to, joined with "or"', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(ProductLink);
    fixture.componentRef.setInput('product', { ...product, boards: ['IMG', 'IMPL'] });
    await fixture.whenStable();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('IMG or IMPL board');
  });
});
