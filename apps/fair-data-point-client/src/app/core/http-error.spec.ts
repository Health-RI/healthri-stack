import { HttpErrorResponse } from '@angular/common/http';
import { conflictMessage, isNotFoundError } from './http-error';

describe('isNotFoundError', () => {
  it('is true for a 404, bare or wrapped as a cause', () => {
    expect(isNotFoundError(new HttpErrorResponse({ status: 404 }))).toBe(true);
    expect(isNotFoundError({ cause: new HttpErrorResponse({ status: 404 }) })).toBe(true);
  });

  it('is false for any other failure, or nothing', () => {
    expect(isNotFoundError(new HttpErrorResponse({ status: 500 }))).toBe(false);
    expect(isNotFoundError(new Error('boom'))).toBe(false);
    expect(isNotFoundError(undefined)).toBe(false);
  });
});

describe('conflictMessage', () => {
  it("is the server's own explanation of a conflict", () => {
    const error = new HttpErrorResponse({ status: 409, error: { error: 'already described' } });
    expect(conflictMessage(error)).toBe('already described');
  });

  it('is null for any other failure, or a conflict without a message', () => {
    expect(
      conflictMessage(new HttpErrorResponse({ status: 400, error: { error: 'bad' } })),
    ).toBeNull();
    expect(conflictMessage(new HttpErrorResponse({ status: 409, error: 'text' }))).toBeNull();
    expect(conflictMessage(undefined)).toBeNull();
  });
});
