import { createTranslator, DEFAULT_LANGUAGE, message, type Message } from '@druid/shared';

const ANSI_COLOR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const forLogs = createTranslator(DEFAULT_LANGUAGE);

/**
 * A one-line technical description of an error. Playwright errors carry a long "Call log";
 * only its first entry is kept, because it usually names the locator involved.
 */
export function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const [head = '', callLog] = error.message.replace(ANSI_COLOR, '').split(/\n\s*Call log:\s*\n/);
  const firstLine = head.trim().split('\n')[0] ?? '';
  const firstCall = callLog
    ?.split('\n')
    .map((line) => line.replace(/^\s*-\s*/, '').trim())
    .find(Boolean);
  return firstCall ? `${firstLine} (${firstCall})` : firstLine || error.name;
}

/**
 * An error that says what went wrong in the user's terms. The UI shows its message in the
 * user's language; any other error is reported as unexpected, with its technical detail.
 */
export class UserFacingError extends Error {
  override name = 'UserFacingError';

  constructor(
    readonly userMessage: Message,
    options?: ErrorOptions,
  ) {
    super(forLogs.message(userMessage), options);
  }
}

/** What to tell the user about an error. */
export function toUserMessage(error: unknown): Message {
  return error instanceof UserFacingError
    ? error.userMessage
    : message('errors.unexpected', { detail: errorMessage(error) });
}
