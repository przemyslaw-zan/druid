import { z } from 'zod';
import { isTranslationKey, message, type Message } from './i18n';
import { MessageSchema } from './message';

export const HealthSchema = z.object({ app: z.literal('druid'), version: z.string() });
export type Health = z.infer<typeof HealthSchema>;

/** A problem with one field of a request, e.g. `{ path: 'username', message }`. */
export const ApiIssueSchema = z.object({ path: z.string(), message: MessageSchema });
export type ApiIssue = z.infer<typeof ApiIssueSchema>;

export const ApiErrorBodySchema = z.object({
  error: MessageSchema,
  issues: z.array(ApiIssueSchema).optional(),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;

export function apiError(error: Message, issues?: ApiIssue[]): ApiErrorBody {
  return issues === undefined ? { error } : { error, issues };
}

export const StartRunResponseSchema = z.object({ runId: z.string() });
export type StartRunResponse = z.infer<typeof StartRunResponseSchema>;

/**
 * Flattens Zod issues for API responses and forms. The schemas use translation keys as
 * error messages; anything else (Zod's own English defaults) becomes a generic message.
 */
export function toApiIssues(error: z.ZodError): ApiIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: message(isTranslationKey(issue.message) ? issue.message : 'validation.invalid'),
  }));
}
