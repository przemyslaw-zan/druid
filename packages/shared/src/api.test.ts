import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toApiIssues } from './api';
import { translationKey } from './i18n';

describe('toApiIssues', () => {
  it('keeps translation keys and joins nested paths with dots', () => {
    const schema = z.object({
      outer: z.object({ name: z.string().min(1, { error: translationKey('validation.invalid') }) }),
    });
    const result = schema.safeParse({ outer: { name: '' } });

    expect(result.success).toBe(false);
    expect(toApiIssues(result.error!)).toEqual([
      { path: 'outer.name', message: { key: 'validation.invalid' } },
    ]);
  });

  it('replaces Zod’s own English messages with a translated generic one', () => {
    const result = z.object({ headless: z.boolean() }).safeParse({ headless: 'yes' });

    expect(toApiIssues(result.error!)).toEqual([
      { path: 'headless', message: { key: 'validation.invalid' } },
    ]);
  });
});
