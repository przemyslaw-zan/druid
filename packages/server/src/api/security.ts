import { apiError, message } from '@druid/shared';
import type { MiddlewareHandler } from 'hono';

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function isLoopbackUrl(value: string): boolean {
  try {
    return LOOPBACK_HOSTNAMES.has(new URL(value).hostname);
  } catch {
    return false;
  }
}

/**
 * This server can act on a logged-in account, so it only accepts requests meant for
 * this machine:
 * - the Host must be loopback, which defeats DNS rebinding;
 * - state-changing requests sent by a browser must come from a loopback page, so other
 *   websites open in the browser can't post to the API.
 * Requests without an Origin header come from local programs (curl, tests), not web pages.
 */
export function localOnly(): MiddlewareHandler {
  return async (c, next) => {
    if (!isLoopbackUrl(c.req.url)) return c.json(apiError(message('api.forbidden')), 403);
    const origin = c.req.header('origin');
    if (!SAFE_METHODS.has(c.req.method) && origin !== undefined && !isLoopbackUrl(origin)) {
      return c.json(apiError(message('api.forbidden')), 403);
    }
    await next();
  };
}
