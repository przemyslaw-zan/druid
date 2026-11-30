import { describe, expect, it } from 'vitest';
import { accountKey, AccountSchema } from './accounts';

describe('AccountSchema', () => {
  it('describes an account by its player name, worlds and browser profile', () => {
    const account = {
      username: 'Gracz_1',
      addedAt: '2026-11-26T10:00:00.000Z',
      worlds: [{ id: 'pl236', name: 'Świat 236' }],
      profile: '0b7c5a1e-2f4d-4c1a-9e3b-6d8f0a2b4c6e',
    };

    expect(AccountSchema.parse(account)).toEqual(account);
  });

  it('has no place for a password', () => {
    const parsed = AccountSchema.parse({
      username: 'Gracz_1',
      addedAt: '2026-11-26T10:00:00.000Z',
      worlds: [],
      profile: '0b7c5a1e-2f4d-4c1a-9e3b-6d8f0a2b4c6e',
      password: 'tajne',
    });

    expect(parsed).not.toHaveProperty('password');
  });

  it('only accepts profile names that cannot point outside the profiles folder', () => {
    const account = { username: 'x', addedAt: '2026-11-26T10:00:00.000Z', worlds: [] };

    expect(AccountSchema.safeParse({ ...account, profile: '../../Windows' }).success).toBe(false);
  });
});

describe('accountKey', () => {
  it('ignores letter case and surrounding spaces', () => {
    expect(accountKey(' Jan_Kowalski ')).toBe(accountKey('jan_kowalski'));
    expect(accountKey('ŁUCJA')).toBe('łucja');
  });
});
