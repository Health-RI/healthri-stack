import { TestBed } from '@angular/core/testing';
import { FlashMessage } from './flash-message';
import { FlashMessageService } from './flash-message.service';

describe('FlashMessageService', () => {
  it('hands a message over once', () => {
    const service = TestBed.inject(FlashMessageService);
    service.show('Saved.');

    expect(service.take()).toBe('Saved.');
    expect(service.take()).toBeNull();
  });
});

describe('FlashMessage', () => {
  it('shows the waiting message as a polite status, once', () => {
    TestBed.inject(FlashMessageService).show('Saved.');

    const first = TestBed.createComponent(FlashMessage);
    first.detectChanges();
    expect((first.nativeElement as HTMLElement).textContent).toContain('Saved.');
    expect((first.nativeElement as HTMLElement).querySelector('[role="status"]')).not.toBeNull();

    const second = TestBed.createComponent(FlashMessage);
    second.detectChanges();
    expect((second.nativeElement as HTMLElement).textContent?.trim()).toBe('');
  });
});
