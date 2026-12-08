import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Product } from '../../core/product.model';
import { ProductLink } from './product-link';

const product: Product = {
  id: 'cat',
  name: 'Catalogue',
  summary: 'The data catalogue.',
  kind: 'project',
  project_key: 'CAT',
  board_id: 110,
  ticket_types: ['task'],
};

describe('ProductLink', () => {
  it('links to the chat for the product and says where its tickets go in Jira', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(ProductLink);
    fixture.componentRef.setInput('product', product);
    await fixture.whenStable();

    const element = fixture.nativeElement as HTMLElement;
    const link = element.querySelector('a');
    expect(link?.getAttribute('href')).toBe('/products/cat');
    expect(element.textContent).toContain('Catalogue');
    expect(element.textContent).toContain('The data catalogue.');
    expect(element.textContent).toContain('Jira project CAT, board 110');
  });
});
