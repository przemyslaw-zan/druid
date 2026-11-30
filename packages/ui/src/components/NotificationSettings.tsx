import { useState } from 'react';
import { useNotificationState } from '../hooks/useNotifications';
import { useI18n } from '../i18n';
import { notify } from '../lib/notifications';
import { InfoTip } from './InfoTip';
import { Button } from './ui';

/**
 * Windows notifications for when the game's bot check waits for the player: whether the
 * browser allows them, a way to ask again, and a test.
 */
export function NotificationSettings() {
  const { t } = useI18n();
  const { state, ask } = useNotificationState();
  // Asked again while blocked: the browser answered without asking.
  const [stillBlocked, setStillBlocked] = useState(false);

  return (
    <div className="space-y-2 border-t border-line pt-4">
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-semibold">{t('settings.notifications')}</h3>
        <InfoTip topic={t('settings.notifications')}>{t('settings.notificationsHint')}</InfoTip>
      </div>
      <p className="text-sm" role="status">
        {t(
          state === 'granted'
            ? 'settings.notificationsGranted'
            : state === 'denied'
              ? 'settings.notificationsDenied'
              : state === 'default'
                ? 'settings.notificationsDefault'
                : 'settings.notificationsUnsupported',
        )}
      </p>
      {state === 'default' && (
        <Button variant="primary" onClick={() => void ask()}>
          {t('settings.notificationsEnable')}
        </Button>
      )}
      {state === 'denied' && (
        <>
          <p className="text-sm">{t('settings.notificationsUnblock')}</p>
          <Button onClick={() => void ask().then(() => setStillBlocked(true))}>
            {t('settings.notificationsAskAgain')}
          </Button>
          {stillBlocked && (
            <p className="text-xs text-ink-2">{t('settings.notificationsStillDenied')}</p>
          )}
        </>
      )}
      {state === 'granted' && (
        <Button
          onClick={() =>
            notify(t('notify.testTitle'), { body: t('notify.testBody'), tag: 'druid-test' })
          }
        >
          {t('settings.notificationsTest')}
        </Button>
      )}
    </div>
  );
}
