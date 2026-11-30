import { message } from '@druid/shared';
import { describe, expect, it } from 'vitest';
import { errorMessage, toUserMessage, UserFacingError } from './errors';

describe('errorMessage', () => {
  it('keeps the headline and the first call-log entry of a Playwright error', () => {
    const error = new Error(
      [
        'locator.click: Timeout 30000ms exceeded.',
        'Call log:',
        "  - waiting for getByRole('button', { name: 'Go' })",
        '  - locator resolved to <button>Go</button>',
      ].join('\n'),
    );

    expect(errorMessage(error)).toBe(
      "locator.click: Timeout 30000ms exceeded. (waiting for getByRole('button', { name: 'Go' }))",
    );
  });

  it('drops terminal colour codes', () => {
    const escape = String.fromCharCode(27);
    expect(errorMessage(new Error(`${escape}[31mBoom${escape}[39m`))).toBe('Boom');
  });

  it('uses the first line of other multi-line messages', () => {
    expect(errorMessage(new Error('First line\nSecond line'))).toBe('First line');
  });

  it('describes values that are not errors', () => {
    expect(errorMessage('plain text')).toBe('plain text');
    expect(errorMessage(42)).toBe('42');
  });
});

describe('UserFacingError', () => {
  it('keeps the message for the UI and reads as Polish in logs', () => {
    const error = new UserFacingError(message('errors.loginTimedOut', { minutes: 15 }));

    expect(error.userMessage).toEqual({ key: 'errors.loginTimedOut', params: { minutes: 15 } });
    expect(error.message).toBe(
      'Nie zalogowano się w ciągu 15 min, więc konto nie zostało dodane. Spróbuj ponownie.',
    );
  });
});

describe('toUserMessage', () => {
  it('passes on the message of a user-facing error', () => {
    expect(toUserMessage(new UserFacingError(message('errors.browserClosed')))).toEqual({
      key: 'errors.browserClosed',
    });
  });

  it('reports anything else as unexpected, with the technical detail', () => {
    expect(toUserMessage(new Error('Timeout 30000ms exceeded.\nmore'))).toEqual({
      key: 'errors.unexpected',
      params: { detail: 'Timeout 30000ms exceeded.' },
    });
  });
});
