import { TestBed } from '@angular/core/testing';
import type { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { unsavedChangesGuard, type MayHoldUnsavedChanges } from './unsaved-changes.guard';

describe('unsavedChangesGuard', () => {
  function run(screen: MayHoldUnsavedChanges) {
    return TestBed.runInInjectionContext(() =>
      unsavedChangesGuard(
        screen,
        {} as ActivatedRouteSnapshot,
        {} as RouterStateSnapshot,
        {} as RouterStateSnapshot,
      ),
    );
  }

  it('lets the person go when the screen says nothing would be lost', () => {
    expect(run({ canLeave: () => true })).toBe(true);
  });

  it('holds the person on the screen when it says they may not leave', async () => {
    expect(await run({ canLeave: () => Promise.resolve(false) })).toBe(false);
  });

  it('waits for the screen to ask, and goes on once the person has said to leave', async () => {
    expect(await run({ canLeave: () => Promise.resolve(true) })).toBe(true);
  });
});
