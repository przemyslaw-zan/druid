import type { RunStatus, Translator } from '@druid/shared';
import { countdown } from './game';
import type { Tone } from './tone';

export interface StatusView {
  label: string;
  detail: string | null;
  tone: Tone;
}

/** The short summary in the header: what Druid is doing, or how its last task ended. */
export function describeStatus(status: RunStatus | null, i18n: Translator): StatusView {
  const { t } = i18n;
  if (!status) return { label: t('connection.connecting'), detail: null, tone: 'neutral' };
  if (status.state === 'running') {
    const doing = status.currentStep ?? status.title;
    return {
      label: t(waitingForPlayer(status) ? 'status.botCheck' : 'status.running'),
      detail: doing ? i18n.message(doing) : null,
      tone: waitingForPlayer(status) ? 'warning' : 'running',
    };
  }
  if (status.state === 'stopping') {
    return { label: t('status.stopping'), detail: null, tone: 'warning' };
  }

  const label = t('status.idle');
  switch (status.lastRun?.outcome) {
    case undefined:
      return { label, detail: null, tone: 'neutral' };
    case 'completed':
      return { label, detail: t('status.lastCompleted'), tone: 'good' };
    case 'failed':
      return { label, detail: t('status.lastFailed'), tone: 'critical' };
    case 'stopped':
      return { label, detail: t('status.lastStopped'), tone: 'neutral' };
  }
}

/**
 * The browser tab's title: what Druid is doing, or how long until the next farming cycle
 * (`nextAt`, of the soonest waiting loop, null if none is waiting).
 */
export function tabTitle(
  status: RunStatus | null,
  connected: boolean,
  nextAt: number | null,
  now: number,
  i18n: Translator,
): string {
  const { t } = i18n;
  if (!status) return t('tab.connecting');
  if (!connected) return t('tab.disconnected');
  if (status.state === 'running') {
    // Every other second, so that the tab catches the eye.
    if (waitingForPlayer(status)) {
      return t(Math.floor(now / 1000) % 2 === 0 ? 'tab.botCheck' : 'tab.botCheckHint');
    }
    const doing = status.currentStep ?? status.title;
    return doing ? t('tab.running', { doing: i18n.message(doing) }) : t('tab.busy');
  }
  if (status.state === 'stopping') return t('tab.stopping');
  if (nextAt === null) return t('tab.idle');
  return nextAt > now ? t('tab.next', { left: countdown(nextAt - now) }) : t('tab.due');
}

/** Whether Druid waits for the player to solve the game's bot check in its window. */
export function waitingForPlayer(status: RunStatus | null): boolean {
  return status?.state === 'running' && status.currentStep?.key === 'steps.waitForBotCheck';
}
