import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeNotifications } from '../test/notifications';
import { renderWithProviders } from '../test/render';
import { NotificationSettings } from './NotificationSettings';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('NotificationSettings', () => {
  it('asks the browser to allow notifications, then offers a test one', async () => {
    const notifications = fakeNotifications('default', 'granted');
    renderWithProviders(<NotificationSettings />);
    expect(screen.getByRole('status')).toHaveTextContent(/^Powiadomienia są wyłączone/);

    await userEvent.click(screen.getByRole('button', { name: 'Włącz powiadomienia' }));

    expect(notifications.asked).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('Powiadomienia są włączone.');
    await userEvent.click(screen.getByRole('button', { name: 'Wyślij próbne powiadomienie' }));
    expect(notifications.shown).toEqual([
      {
        title: 'Druid: powiadomienia działają',
        options: expect.objectContaining({ icon: '/druid-192.png' }) as unknown,
      },
    ]);
  });

  it('can be asked again after the question was closed without an answer', async () => {
    const notifications = fakeNotifications('default', 'default');
    renderWithProviders(<NotificationSettings />);

    await userEvent.click(screen.getByRole('button', { name: 'Włącz powiadomienia' }));
    await userEvent.click(screen.getByRole('button', { name: 'Włącz powiadomienia' }));

    expect(notifications.asked).toHaveBeenCalledTimes(2);
  });

  it('says how to unblock them, asks again, and notices when they are allowed', async () => {
    const notifications = fakeNotifications('denied');
    renderWithProviders(<NotificationSettings />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Powiadomienia są zablokowane w przeglądarce.',
    );
    expect(screen.getByText(/przy „Powiadomienia” wybierz „Zezwalaj”/)).toBeInTheDocument();

    // The browser answers without asking while they are blocked.
    await userEvent.click(screen.getByRole('button', { name: 'Zapytaj ponownie' }));
    expect(notifications.asked).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/^Przeglądarka odpowiedziała bez pytania/)).toBeInTheDocument();

    // Allowed in the browser's site settings; coming back to the tab shows it.
    notifications.set('granted');
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(screen.getByRole('status')).toHaveTextContent('Powiadomienia są włączone.');
  });

  it('says so where the browser shows no notifications', () => {
    vi.stubGlobal('Notification', undefined);
    renderWithProviders(<NotificationSettings />);

    expect(screen.getByRole('status')).toHaveTextContent(
      'Ta przeglądarka nie pokazuje powiadomień.',
    );
    expect(screen.queryByRole('button', { name: /Włącz|Zapytaj|Wyślij/ })).not.toBeInTheDocument();
  });
});
