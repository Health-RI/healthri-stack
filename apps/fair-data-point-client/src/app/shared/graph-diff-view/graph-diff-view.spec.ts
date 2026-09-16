import { TestBed } from '@angular/core/testing';
import { GraphDiffView } from './graph-diff-view';

describe('GraphDiffView', () => {
  it('shows a "No changes." message when both sides are empty', () => {
    const fixture = TestBed.createComponent(GraphDiffView);
    fixture.componentRef.setInput('diff', { added: [], removed: [] });
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('No changes.');
    expect(fixture.nativeElement.querySelector('.graph-diff-view')).toBeNull();
  });

  it('renders removed lines before added lines, each with its own marker', () => {
    const fixture = TestBed.createComponent(GraphDiffView);
    fixture.componentRef.setInput('diff', {
      added: ['<urn:a> <urn:p> "new" .'],
      removed: ['<urn:a> <urn:p> "old" .'],
    });
    fixture.detectChanges();

    const lines: HTMLLIElement[] = Array.from(
      fixture.nativeElement.querySelectorAll('.graph-diff-view__line'),
    );
    expect(lines.length).toBe(2);
    expect(lines[0].classList).toContain('graph-diff-view__line--removed');
    expect(lines[0].textContent).toContain('"old"');
    expect(lines[1].classList).toContain('graph-diff-view__line--added');
    expect(lines[1].textContent).toContain('"new"');
  });
});
