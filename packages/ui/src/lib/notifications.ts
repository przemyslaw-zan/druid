// System notifications (on Windows, its own notifications) shown by the browser for this
// tab, once the user has allowed them. The tab has to be open, but may be in the background.

/** Whether notifications may be shown: the browser's answer, or that it has none. */
export type NotificationState = NotificationPermission | 'unsupported';

export function notificationState(): NotificationState {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

/**
 * Asks the user to allow notifications. A browser asks only while it has no answer: once
 * the user has blocked them, it answers "denied" at once, without asking, until they are
 * allowed again in its site settings.
 */
export async function askForNotifications(): Promise<NotificationState> {
  if (typeof Notification === 'undefined') return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return notificationState();
  }
}

/** Shows a notification with Druid's picture, if allowed; whether it was shown. */
export function notify(title: string, options: NotificationOptions = {}): boolean {
  if (notificationState() !== 'granted') return false;
  try {
    new Notification(title, { icon: '/druid-192.png', ...options });
    return true;
  } catch {
    return false;
  }
}
