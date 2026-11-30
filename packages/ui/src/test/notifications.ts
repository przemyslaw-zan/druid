import { vi } from 'vitest';

/**
 * Stands in for the browser's notifications, which jsdom lacks: the permission it holds,
 * what the user would answer when asked, and the notifications shown.
 */
export function fakeNotifications(permission: NotificationPermission, answer = permission) {
  const shown: { title: string; options: NotificationOptions }[] = [];
  const asked = vi.fn();
  class FakeNotification {
    static permission: NotificationPermission = permission;
    static requestPermission() {
      asked();
      // A browser asks only while it has no answer.
      if (FakeNotification.permission === 'default') FakeNotification.permission = answer;
      return Promise.resolve(FakeNotification.permission);
    }
    constructor(title: string, options: NotificationOptions = {}) {
      shown.push({ title, options });
    }
  }
  vi.stubGlobal('Notification', FakeNotification);
  return {
    shown,
    asked,
    /** As when the user changes it in the browser's site settings. */
    set(next: NotificationPermission) {
      FakeNotification.permission = next;
    },
  };
}
