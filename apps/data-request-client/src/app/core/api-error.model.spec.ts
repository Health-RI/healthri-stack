import { HttpErrorResponse } from '@angular/common/http';
import { apiErrorMessage } from './api-error.model';

describe('apiErrorMessage', () => {
  it("returns the server's own message", () => {
    const error = new HttpErrorResponse({ status: 409, error: { error: 'already registered' } });
    expect(apiErrorMessage(error, 'fallback')).toBe('already registered');
  });

  it('falls back when the body is not the server error shape', () => {
    expect(apiErrorMessage(new HttpErrorResponse({ status: 500, error: 'boom' }), 'fallback')).toBe(
      'fallback',
    );
    expect(apiErrorMessage(new Error('network'), 'fallback')).toBe('fallback');
  });
});
