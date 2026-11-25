import { describePersonalData } from './personal-data';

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
