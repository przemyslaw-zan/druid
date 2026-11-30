import { RunEventSchema, RunStatusSchema } from '@druid/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { logInAs } from './fake-plemiona';
import { startHarness, type Harness } from './harness';

let harness: Harness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

interface SseFrame {
  event: string;
  data: string;
}

/** Splits a text/event-stream body into frames, skipping keep-alive comments. */
async function* readFrames(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<SseFrame, void, undefined> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true }).replaceAll('\r\n', '\n');
    let end;
    while ((end = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const frame: SseFrame = { event: 'message', data: '' };
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) frame.event = line.slice(6).trim();
        else if (line.startsWith('data:')) frame.data += line.slice(5).trim();
      }
      if (frame.data) yield frame;
    }
  }
}

describe('the live event stream', () => {
  it('sends the current status, then every event of a run as it happens', async () => {
    const player = { username: 'Gracz_1', password: 'tajne' };
    harness = await startHarness([player]);
    const abort = new AbortController();
    const response = await harness.request('/api/events', { signal: abort.signal });
    const frames = readFrames(response.body!);

    const first = await frames.next();
    expect(first.value?.event).toBe('status');
    expect(RunStatusSchema.parse(JSON.parse(first.value!.data))).toMatchObject({ state: 'idle' });

    const window = harness.nextWindow();
    expect((await harness.startAddingAccount()).status).toBe(202);
    await logInAs(await window, player);
    const types: string[] = [];
    const states = new Set<string>();
    for (;;) {
      const { value: frame, done } = await frames.next();
      if (done) throw new Error('The stream ended before the run finished.');
      if (frame.event === 'status') states.add(RunStatusSchema.parse(JSON.parse(frame.data)).state);
      if (frame.event !== 'run') continue;
      const event = RunEventSchema.parse(JSON.parse(frame.data));
      types.push(event.type);
      if (event.type === 'run_finished') break;
    }
    abort.abort();

    expect(types[0]).toBe('run_started');
    expect(types.at(-1)).toBe('run_finished');
    expect(types).toContain('screenshot');
    expect(states).toContain('running');
  });
});
