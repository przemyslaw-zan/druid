import type { RunEvent, RunStatus } from '@druid/shared';
import type { SSEMessage, SSEStreamingApi } from 'hono/streaming';
import type { RunController } from '../automation/controller';

const KEEPALIVE_MS = 15_000;

function runMessage(event: RunEvent): SSEMessage {
  return { event: 'run', id: String(event.seq), data: JSON.stringify(event) };
}

function statusMessage(status: RunStatus): SSEMessage {
  return { event: 'status', data: JSON.stringify(status) };
}

/**
 * Streams the controller to one client: first a snapshot (current status and recent
 * events), then every change as it happens, with a comment every 15 s to keep the
 * connection open.
 */
export async function pumpRunEvents(
  stream: SSEStreamingApi,
  controller: RunController,
): Promise<void> {
  const pending: SSEMessage[] = [];
  let wake: (() => void) | undefined;
  let closed = false;
  const push = (message: SSEMessage) => {
    pending.push(message);
    wake?.();
  };

  const unsubscribe = controller.subscribe({
    onEvent: (event) => push(runMessage(event)),
    onStatus: (status) => push(statusMessage(status)),
  });
  // Taken synchronously after subscribing, so nothing is missed or sent twice.
  pending.push(statusMessage(controller.status), ...controller.recentEvents().map(runMessage));
  stream.onAbort(() => {
    closed = true;
    wake?.();
  });

  try {
    while (!closed) {
      const message = pending.shift();
      if (message) {
        await stream.writeSSE(message);
        continue;
      }
      const timedOut = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          wake = undefined;
          resolve(true);
        }, KEEPALIVE_MS);
        wake = () => {
          clearTimeout(timer);
          wake = undefined;
          resolve(false);
        };
      });
      if (timedOut && !closed) await stream.write(': keep-alive\n\n');
    }
  } catch (error) {
    // Writing fails once the client has gone; anything else is worth knowing about.
    if (!closed) console.error('Event stream failed:', error);
  } finally {
    unsubscribe();
  }
}
