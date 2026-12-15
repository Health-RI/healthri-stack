import { BoardsPipe } from './boards.pipe';

describe('BoardsPipe', () => {
  const pipe = new BoardsPipe();

  it('names a single board by the key of its Jira project', () => {
    expect(pipe.transform(['CAT'])).toBe('CAT board');
  });

  it('joins two boards with "or", because the epic chosen decides between them', () => {
    expect(pipe.transform(['IMG', 'IMPL'])).toBe('IMG or IMPL board');
  });

  it('lists three or more boards in the order given', () => {
    expect(pipe.transform(['IMG', 'IMPL', 'FDP'])).toBe('IMG, IMPL, or FDP board');
  });

  it('reads the key from an entry of the edit screen as well as from a plain key', () => {
    expect(pipe.transform([{ project_key: 'IMG' }, { project_key: 'IMPL' }])).toBe(
      'IMG or IMPL board',
    );
  });
});
