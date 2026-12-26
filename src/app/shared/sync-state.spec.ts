import {hashDoc} from './sync-state';

describe('hashDoc', () => {
  it('ignores the order of the keys, also in nested objects', () => {
    expect(hashDoc({a: 1, b: {c: 2, d: 3}})).toBe(hashDoc({b: {d: 3, c: 2}, a: 1}));
  });

  it('changes when a value or the order of an array changes', () => {
    expect(hashDoc({a: [1, 2]})).not.toBe(hashDoc({a: [2, 1]}));
    expect(hashDoc({a: 1})).not.toBe(hashDoc({a: 2}));
  });
});
