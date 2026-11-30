import { z } from 'zod';
import type { Message } from './i18n';

/** A translatable text sent by the server: a translation key and its parameters. */
export const MessageSchema: z.ZodType<Message> = z.object({
  key: z.string(),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});
