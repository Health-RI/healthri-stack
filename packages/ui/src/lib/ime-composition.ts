/**
 * The key code a browser reports for a key pressed to an input method editor (IME). Safari fires
 * the keydown that confirms a composition after it has ended, with `isComposing` already false
 * but this key code, so both are checked.
 */
const IME_KEY_CODE = 229;

/**
 * Whether a keydown belongs to an IME composition (Japanese, Chinese, Korean typing). Its Enter
 * confirms a candidate; it must not also commit the half-typed text.
 */
export function isComposing(event: KeyboardEvent): boolean {
  // keyCode is deprecated but the only signal Safari gives for the keydown that ends a composition.
  return event.isComposing || event.keyCode === IME_KEY_CODE;
}
