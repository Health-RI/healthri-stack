import { HttpErrorResponse } from '@angular/common/http';
import { errorMessage } from './api-error';

describe('errorMessage', () => {
  it("shows the server's own explanation as it is", () => {
    const error = new HttpErrorResponse({
      status: 422,
      error: { error: 'To do is empty; Choose the epic this ticket belongs under' },
    });
    expect(errorMessage(error)).toBe('To do is empty; Choose the epic this ticket belongs under');
  });

  it.each([
    ['no body', new HttpErrorResponse({ status: 0 })],
    ['a body without an explanation', new HttpErrorResponse({ status: 500, error: { x: 1 } })],
    ['a blank explanation', new HttpErrorResponse({ status: 500, error: { error: '  ' } })],
    ['a text body', new HttpErrorResponse({ status: 502, error: '<html>Bad gateway</html>' })],
    ['something that is not an HTTP error', new Error('boom')],
  ])('gives a generic line for %s, never a status code or a stack', (_name, error) => {
    expect(errorMessage(error)).toBe('Something went wrong. Try again in a moment.');
  });
});
