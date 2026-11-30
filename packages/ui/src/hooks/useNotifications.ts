import type { RunStatus } from '@druid/shared';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import {
  askForNotifications,
  notificationState,
  notify,
  type NotificationState,
} from '../lib/notifications';
import { waitingForPlayer } from '../lib/status';

/**
 * Whether notifications may be shown, kept up to date: the user may allow or block them in
 * the browser's site settings at any time. `ask` asks the user again, where the browser
 * still asks.
 */
export function useNotificationState(): { state: NotificationState; ask: () => Promise<void> } {
  const [state, setState] = useState(notificationState);

  useEffect(() => {
    const update = () => setState(notificationState());
    let watched: PermissionStatus | undefined;
    let gone = false;
    // The browser says when its answer changes; coming back to the tab checks again anyway.
    navigator.permissions?.query({ name: 'notifications' }).then(
      (status) => {
        if (gone) return;
        watched = status;
        status.addEventListener('change', update);
      },
      () => undefined,
    );
    window.addEventListener('focus', update);
    return () => {
      gone = true;
      watched?.removeEventListener('change', update);
      window.removeEventListener('focus', update);
    };
  }, []);

  const ask = async () => {
    await askForNotifications();
    setState(notificationState());
  };
  return { state, ask };
}

/**
 * A notification when the game's bot check waits for the player: once for each run that
 * waits, however often the status arrives.
 */
export function useBotCheckNotification(status: RunStatus | null): void {
  const { t } = useI18n();
  const notified = useRef<string | null>(null);
  const waiting = waitingForPlayer(status) ? (status?.runId ?? null) : null;

  useEffect(() => {
    if (waiting === null || notified.current === waiting) return;
    notified.current = waiting;
    notify(t('notify.botCheckTitle'), {
      body: t('notify.botCheckBody'),
      // One at a time, staying until the player dismisses it.
      tag: 'druid-bot-check',
      requireInteraction: true,
    });
  }, [waiting, t]);
}
