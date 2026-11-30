import type { LogLevel, RunEvent, Translator } from '@druid/shared';
import type { Tone } from './tone';

export interface EventLine {
  text: string;
  /** A second, quieter line, e.g. why a run failed. */
  detail?: string;
  tone: Tone;
}

const LOG_TONES: Record<LogLevel, Tone> = { info: 'neutral', warn: 'warning', error: 'critical' };

/** One line per event, in the UI's language, for the activity log. */
export function describeEvent(event: RunEvent, i18n: Translator): EventLine {
  const { t } = i18n;
  switch (event.type) {
    case 'run_started':
      return {
        text: t('events.runStarted', { title: i18n.message(event.title) }),
        tone: 'neutral',
      };
    case 'step_started':
      return { text: t('events.stepStarted', { step: i18n.message(event.step) }), tone: 'running' };
    case 'step_finished': {
      const step = i18n.message(event.step);
      const duration = i18n.formatDuration(event.durationMs);
      switch (event.status) {
        case 'ok':
          return { text: t('events.stepDone', { step, duration }), tone: 'good' };
        case 'stopped':
          return { text: t('events.stepStopped', { step }), tone: 'neutral' };
        case 'failed':
          // Why it failed is shown once, on the line that ends the run.
          return { text: t('events.stepFailed', { step, duration }), tone: 'critical' };
      }
      break;
    }
    case 'log':
      return { text: i18n.message(event.message), tone: LOG_TONES[event.level] };
    case 'screenshot':
      return { text: t('activity.screenshotAlt'), tone: 'neutral' };
    case 'run_finished':
      switch (event.outcome) {
        case 'completed':
          return { text: t('events.runCompleted'), tone: 'good' };
        case 'stopped':
          return { text: t('events.runStopped'), tone: 'neutral' };
        case 'failed':
          return {
            text: t('events.runFailed'),
            ...(event.error && { detail: i18n.message(event.error) }),
            tone: 'critical',
          };
      }
  }
}

type StepStarted = Extract<RunEvent, { type: 'step_started' }>;

/**
 * The events that get a line in the activity log. A finished step replaces the line that
 * said it started, so each step takes one line; screenshots are shown separately.
 */
export function logEvents(events: RunEvent[]): RunEvent[] {
  const replaced = new Set<number>();
  const open: StepStarted[] = [];
  for (const event of events) {
    if (event.type === 'step_started') open.push(event);
    if (event.type !== 'step_finished') continue;
    const index = open.findLastIndex(
      (started) =>
        started.runId === event.runId &&
        JSON.stringify(started.step) === JSON.stringify(event.step),
    );
    if (index === -1) continue;
    replaced.add(open[index]!.seq);
    open.splice(index, 1);
  }
  return events.filter((event) => event.type !== 'screenshot' && !replaced.has(event.seq));
}
