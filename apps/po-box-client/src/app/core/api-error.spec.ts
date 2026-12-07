import { HttpErrorResponse } from '@angular/common/http';
import { errorMessage, isJiraNotConnected, isSessionEnded, personalDataHold } from './api-error';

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

describe('personalDataHold', () => {
  const conflict = (error: unknown) => new HttpErrorResponse({ status: 409, error });

  it('reads the kinds and where they were found', () => {
    expect(
      personalDataHold(
        conflict({ error: 'x', kinds: ['email'], in_message: false, draft_ids: ['d1', 'd2'] }),
      ),
    ).toEqual({ kinds: ['email'], inMessage: false, draftIds: ['d1', 'd2'] });
  });

  it('says neither when the server did not say where', () => {
    expect(personalDataHold(conflict({ error: 'x', kinds: ['phone'] }))).toEqual({
      kinds: ['phone'],
      inMessage: false,
      draftIds: [],
    });
  });

  it('keeps only draft ids that are text', () => {
    expect(
      personalDataHold(conflict({ error: 'x', kinds: ['email'], draft_ids: ['d1', 7, null] })),
    ).toEqual({ kinds: ['email'], inMessage: false, draftIds: ['d1'] });
    expect(personalDataHold(conflict({ error: 'x', kinds: ['email'], draft_ids: 'd1' }))).toEqual({
      kinds: ['email'],
      inMessage: false,
      draftIds: [],
    });
  });

  it('is null for any other failure, including a conflict that is not about personal data', () => {
    expect(personalDataHold(conflict({ error: 'something else' }))).toBeNull();
    expect(personalDataHold(conflict({ error: 'x', kinds: 'email' }))).toBeNull();
    expect(
      personalDataHold(new HttpErrorResponse({ status: 500, error: { kinds: [] } })),
    ).toBeNull();
    expect(personalDataHold(new Error('409'))).toBeNull();
  });
});

describe('isJiraNotConnected', () => {
  it('is true only for the server saying the person has not signed in to Atlassian', () => {
    expect(isJiraNotConnected(new HttpErrorResponse({ status: 412 }))).toBe(true);
    expect(isJiraNotConnected(new HttpErrorResponse({ status: 409 }))).toBe(false);
    expect(isJiraNotConnected(new Error('412'))).toBe(false);
    expect(isJiraNotConnected(undefined)).toBe(false);
  });
});

describe('isSessionEnded', () => {
  it('is true only for the server saying there is no session', () => {
    expect(isSessionEnded(new HttpErrorResponse({ status: 401 }))).toBe(true);
    expect(isSessionEnded(new HttpErrorResponse({ status: 412 }))).toBe(false);
    expect(isSessionEnded(new HttpErrorResponse({ status: 0 }))).toBe(false);
    expect(isSessionEnded(new Error('401'))).toBe(false);
  });
});
