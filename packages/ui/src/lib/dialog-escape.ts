/**
 * Whether an Escape keydown was meant for a modal `<dialog>` (a `Drawer`) that is open above
 * `surface`, not for `surface` itself. A modal dialog's keydown still bubbles to `document`, so a
 * panel listening there would otherwise close behind the dialog, and by preventing the default it
 * would also stop the dialog's own `cancel`. A dialog that contains `surface` does not count.
 */
export function escapeIsForDialogAbove(event: Event, surface: HTMLElement): boolean {
  const target = event.target;
  if (!(target instanceof Element)) {
    return false;
  }
  const dialog = target.closest('dialog[open]');
  return dialog !== null && !dialog.contains(surface);
}
