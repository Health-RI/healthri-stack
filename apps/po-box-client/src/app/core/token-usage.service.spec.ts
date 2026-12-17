import { TestBed } from '@angular/core/testing';
import {
  MAX_REPORTED_TOKENS,
  type TokenTally,
  type Tokens,
  TokenUsageService,
} from './token-usage.service';

const tokens = (input: number, output = 0, write = 0, read = 0): Tokens => ({
  input_tokens: input,
  output_tokens: output,
  cache_creation_input_tokens: write,
  cache_read_input_tokens: read,
});

describe('TokenUsageService', () => {
  let service: TokenUsageService;
  let empty: TokenTally;

  beforeEach(() => {
    service = TestBed.inject(TokenUsageService);
    empty = service.emptyTally();
  });

  it('adds counts of every kind, and counts a kind the API left out as zero', () => {
    expect(service.plus({ input_tokens: 5, output_tokens: 2 }, { output_tokens: 3 })).toEqual(
      tokens(5, 5),
    );
  });

  it('shares a reply evenly between the drafts it returned', () => {
    const tally = service.spend(empty, ['draft-1', 'draft-2'], tokens(1000, 400, 20, 600));

    expect(service.of(tally, 'draft-1')).toEqual(tokens(500, 200, 10, 300));
    expect(service.of(tally, 'draft-2')).toEqual(tokens(500, 200, 10, 300));
  });

  it('loses nothing to rounding: the first drafts take the odd tokens', () => {
    const tally = service.spend(empty, ['a', 'b', 'c'], tokens(10, 2));

    expect(service.of(tally, 'a')).toEqual(tokens(4, 1));
    expect(service.of(tally, 'b')).toEqual(tokens(3, 1));
    expect(service.of(tally, 'c')).toEqual(tokens(3, 0));
  });

  it('adds a later reply to what a draft already had', () => {
    const first = service.spend(empty, ['draft-1'], tokens(100, 10));
    const second = service.spend(first, ['draft-1', 'draft-2'], tokens(60, 20));

    expect(service.of(second, 'draft-1')).toEqual(tokens(130, 20));
    expect(service.of(second, 'draft-2')).toEqual(tokens(30, 10));
  });

  it('keeps the cost of a reply with no draft for the drafts of the next one', () => {
    const questionsOnly = service.spend(empty, [], tokens(300, 30));
    expect(questionsOnly.drafts).toEqual({});
    expect(questionsOnly.unassigned).toEqual(tokens(300, 30));

    const drafted = service.spend(questionsOnly, ['draft-1'], tokens(100, 10));

    expect(service.of(drafted, 'draft-1')).toEqual(tokens(400, 40));
    expect(drafted.unassigned).toEqual(service.none());
  });

  it('books a call about one draft to that draft only', () => {
    const tally = service.spendOn(
      service.spend(empty, ['draft-1', 'draft-2'], tokens(100)),
      'draft-2',
      tokens(7, 1),
    );

    expect(service.of(tally, 'draft-1')).toEqual(tokens(50));
    expect(service.of(tally, 'draft-2')).toEqual(tokens(57, 1));
  });

  it('does not hand out a cost the server would refuse, so a ticket is never held up by a count', () => {
    const over = service.spend(empty, ['draft-1'], tokens(MAX_REPORTED_TOKENS + 1));
    const atTheLimit = service.spend(empty, ['draft-1'], tokens(MAX_REPORTED_TOKENS));

    expect(service.of(over, 'draft-1')).toBeNull();
    expect(service.of(atTheLimit, 'draft-1')).toEqual(tokens(MAX_REPORTED_TOKENS));
  });

  it('knows nothing about a draft nothing was booked to', () => {
    expect(service.of(empty, 'draft-1')).toBeNull();
  });

  it('drops the cost of a draft that is gone, and leaves the others and the unassigned', () => {
    const before = service.spend(service.spend(empty, [], tokens(9)), ['a', 'b'], tokens(10));

    const after = service.forget(before, 'a');

    expect(service.of(after, 'a')).toBeNull();
    expect(service.of(after, 'b')).toEqual(service.of(before, 'b'));
  });

  it('does not change the tally it was given', () => {
    const before = service.spend(empty, ['a'], tokens(10));
    const snapshot = JSON.parse(JSON.stringify(before)) as TokenTally;

    service.spend(before, ['a', 'b'], tokens(10));
    service.spendOn(before, 'a', tokens(5));
    service.forget(before, 'a');

    expect(before).toEqual(snapshot);
  });
  it('treats a draft id such as __proto__ as an ordinary id', () => {
    const tally = service.spend(empty, ['__proto__'], tokens(10));

    expect(service.of(tally, '__proto__')).toEqual(tokens(10));
    expect(({} as Record<string, unknown>)['input_tokens']).toBeUndefined();
  });
});
