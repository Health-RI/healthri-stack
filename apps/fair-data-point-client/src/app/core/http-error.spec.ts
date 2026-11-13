import { HttpErrorResponse } from '@angular/common/http';
import { isNotFoundError } from './http-error';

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
