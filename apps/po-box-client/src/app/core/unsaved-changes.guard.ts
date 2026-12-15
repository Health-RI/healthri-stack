import type { CanDeactivateFn } from '@angular/router';

/** A screen that can say whether leaving it would lose something, and ask the person. */
export interface MayHoldUnsavedChanges {
  /** Resolves to whether the person may leave: at once when nothing would be lost, else once asked. */
  canLeave(): boolean | Promise<boolean>;
}

/**
 * Keeps a person on a screen with unsaved changes until they have said they want to leave. The
 * question itself is the screen's (an in-page dialog); this only asks it on every navigation away.
 */
export const unsavedChangesGuard: CanDeactivateFn<MayHoldUnsavedChanges> = (component) =>
  component.canLeave();
