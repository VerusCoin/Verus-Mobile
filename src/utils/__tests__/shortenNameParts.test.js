import {shortenNameParts} from '../fullyqualifiedname';

describe('shortenNameParts', () => {
  it('leaves a short name unchanged', () => {
    expect(shortenNameParts('chattingapp.VRSCTEST@')).toBe('chattingapp.VRSCTEST@');
  });

  it('keeps a part of exactly 16 characters', () => {
    expect(shortenNameParts('abcdefghijklmnop.VRSCTEST@')).toBe('abcdefghijklmnop.VRSCTEST@');
  });

  it('shortens a long part to 8 + ellipsis + 7 and keeps the dots', () => {
    expect(shortenNameParts('ThisIsAVeryLongVerusIDNameCantyousee.VRSCTEST@')).toBe(
      'ThisIsAV…tyousee.VRSCTEST@',
    );
  });

  it('shortens each long part on its own', () => {
    expect(shortenNameParts('aaaaaaaabbbbbbbbc.x.ddddddddeeeeeeeef@')).toBe(
      'aaaaaaaa\u2026bbbbbbc.x.dddddddd\u2026eeeeef@',
    );
  });
});
