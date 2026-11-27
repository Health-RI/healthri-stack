import { describeHoldSubject, describePersonalData } from './personal-data';

describe('describeHoldSubject', () => {
  it('names the message, a draft, or both', () => {
    expect(describeHoldSubject({ inMessage: true, inDrafts: false })).toBe('This message');
    expect(describeHoldSubject({ inMessage: false, inDrafts: true })).toBe('A draft');
    expect(describeHoldSubject({ inMessage: true, inDrafts: true })).toBe(
      'The message and a draft',
    );
  });

  it('says "This message" when the server did not say where', () => {
    expect(describeHoldSubject({ inMessage: false, inDrafts: false })).toBe('This message');
  });
});

describe('describePersonalData', () => {
  it('names one kind', () => {
    expect(describePersonalData(['email'])).toBe('an email address');
  });

  it('joins two with "and"', () => {
    expect(describePersonalData(['email', 'phone'])).toBe('an email address and a phone number');
  });

  it('separates three with commas and a last "and"', () => {
    expect(describePersonalData(['email', 'bsn', 'phone'])).toBe(
      'an email address, a citizen service number (BSN) and a phone number',
    );
  });

  it('says nothing for nothing', () => {
    expect(describePersonalData([])).toBe('');
  });
});
