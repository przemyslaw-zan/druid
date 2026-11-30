import { defaultSettings } from '@druid/shared';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mockApi, renderWithProviders } from '../test/render';
import { LanguageSelect, SettingsCard } from './SettingsCard';

const DEFAULTS = defaultSettings();

describe('SettingsCard', () => {
  it('saves the minimum haul once it is typed, and says so', async () => {
    const calls = mockApi({
      'GET /api/settings': { body: DEFAULTS },
      'PUT /api/settings': (body) => ({ body }),
    });
    renderWithProviders(<SettingsCard />);
    const minimum = await screen.findByRole('spinbutton', { name: 'Najmniejszy łup wart ataku' });

    await userEvent.clear(minimum);
    await userEvent.type(minimum, '40{Enter}');

    expect(await screen.findByText('Zapisano.')).toBeInTheDocument();
    expect(calls.at(-1)).toEqual({
      method: 'PUT',
      path: '/api/settings',
      body: { ...DEFAULTS, farming: { ...DEFAULTS.farming, minimumHaul: 40 } },
    });
  });

  it('saves frontier duty and the extra hour once they are typed', async () => {
    const calls = mockApi({
      'GET /api/settings': { body: DEFAULTS },
      'PUT /api/settings': (body) => ({ body }),
    });
    renderWithProviders(<SettingsCard />);
    const width = await screen.findByRole('spinbutton', {
      name: 'Szerokość pasa zwiadu, w polach',
    });
    const scouts = screen.getByRole('spinbutton', { name: 'Zwiadowcy naraz na zwiadzie' });
    const rescout = screen.getByRole('spinbutton', { name: 'Ponowny zwiad po tylu godzinach' });
    expect([width, scouts, rescout].map((field) => (field as HTMLInputElement).value)).toEqual([
      '3',
      '4',
      '24',
    ]);
    expect(width).toHaveAccessibleDescription(/^Zwiadowcy oglądają wioski, o których Druid/);

    await userEvent.clear(width);
    await userEvent.type(width, '4.5');
    // Nothing is saved while typing.
    expect(calls.filter((call) => call.method === 'PUT')).toEqual([]);
    await userEvent.tab();

    await waitFor(() =>
      expect(calls.at(-1)?.body).toEqual({
        ...DEFAULTS,
        farming: { ...DEFAULTS.farming, frontierWidth: 4.5 },
      }),
    );
    await userEvent.clear(scouts);
    await userEvent.type(scouts, '6{Enter}');
    await waitFor(() =>
      expect(calls.at(-1)?.body).toMatchObject({ farming: { frontierScouts: 6 } }),
    );
    await userEvent.clear(rescout);
    await userEvent.type(rescout, '12{Enter}');
    await waitFor(() =>
      expect(calls.at(-1)?.body).toMatchObject({ farming: { rescoutHours: 12 } }),
    );
    const extra = screen.getByRole('spinbutton', { name: 'Dodatkowe godziny do każdego wyjazdu' });
    await userEvent.clear(extra);
    await userEvent.type(extra, '0.5{Enter}');
    await waitFor(() => expect(calls.at(-1)?.body).toMatchObject({ farming: { extraHours: 0.5 } }));
  });

  it('turns relic hunting on', async () => {
    const calls = mockApi({
      'GET /api/settings': { body: DEFAULTS },
      'PUT /api/settings': (body) => ({ body }),
    });
    renderWithProviders(<SettingsCard />);
    const hunting = await screen.findByRole('checkbox', { name: 'Szukaj reliktów' });
    expect(hunting).not.toBeChecked();
    expect(hunting).toHaveAccessibleDescription(/co najmniej 5% ludności wioski/);

    await userEvent.click(hunting);

    await waitFor(() =>
      expect(calls.at(-1)?.body).toMatchObject({ farming: { relicHunting: true } }),
    );
  });

  it('puts back a value outside the limits', async () => {
    const calls = mockApi({ 'GET /api/settings': { body: DEFAULTS } });
    renderWithProviders(<SettingsCard />);
    const minimum = await screen.findByRole('spinbutton', { name: 'Najmniejszy łup wart ataku' });

    await userEvent.clear(minimum);
    await userEvent.type(minimum, '0');
    await userEvent.tab();

    expect(minimum).toHaveValue(25);
    expect(calls.filter((call) => call.method === 'PUT')).toEqual([]);
  });

  it('says so when saving fails', async () => {
    mockApi({
      'GET /api/settings': { body: DEFAULTS },
      'PUT /api/settings': { status: 500, body: { error: { key: 'api.serverError' } } },
    });
    renderWithProviders(<SettingsCard />);
    const minimum = await screen.findByRole('spinbutton', { name: 'Najmniejszy łup wart ataku' });

    await userEvent.clear(minimum);
    await userEvent.type(minimum, '40{Enter}');

    expect(await screen.findByRole('alert')).toHaveTextContent('Nie udało się zapisać ustawień.');
  });

  it('explains a settings file that cannot be read', async () => {
    mockApi({
      'GET /api/settings': {
        status: 500,
        body: { error: { key: 'errors.settingsFileInvalid', params: { path: 'C:\\s.json' } } },
      },
    });
    renderWithProviders(<SettingsCard />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Plik ustawień C:\\s.json jest uszkodzony.',
    );
  });

  it('has no language picker while Polish is the only language', async () => {
    mockApi({ 'GET /api/settings': { body: DEFAULTS } });
    renderWithProviders(<SettingsCard />);

    await screen.findByRole('spinbutton', { name: 'Najmniejszy łup wart ataku' });
    expect(screen.queryByRole('combobox', { name: 'Język' })).not.toBeInTheDocument();
  });
});

describe('LanguageSelect', () => {
  it('names each language in that language', async () => {
    const onChange = vi.fn();
    renderWithProviders(<LanguageSelect value="pl" onChange={onChange} />);
    const select = screen.getByRole('combobox', { name: 'Język' });

    expect(screen.getByRole('option', { name: 'Polski' })).toHaveAttribute('lang', 'pl');
    await userEvent.selectOptions(select, 'pl');
    expect(onChange).toHaveBeenCalledWith('pl');
  });
});
