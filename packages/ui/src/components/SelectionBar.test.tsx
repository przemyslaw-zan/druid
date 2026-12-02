import type { Account, Farming, FarmStatus, Selection } from '@druid/shared';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { infoAbout, mockApi, renderWithProviders } from '../test/render';
import { SelectionBar } from './SelectionBar';

const account = (username: string, worlds: string[]): Account => ({
  username,
  addedAt: '2026-11-26T10:00:00.000Z',
  worlds: worlds.map((id) => ({ id, name: `Świat ${id.slice(2)}` })),
  profile: '0b7c5a1e-2f4d-4c1a-9e3b-6d8f0a2b4c6e',
});
const FIRST = account('Gracz_1', ['pl236', 'pl240']);
const SECOND = account('Gracz_2', ['pl236']);
const THIRD = account('Gracz_3', ['pl250']);
const ACCOUNTS = [FIRST, SECOND, THIRD];

const OFF: FarmStatus = {
  mode: 'off',
  state: 'off',
  nextAt: null,
  nextReason: null,
  error: null,
  lastCycle: null,
};
const farmingOf = (status: FarmStatus): Farming => ({
  world: 'pl236',
  accounts: [{ username: 'Gracz_1', status, recent: [] }],
});

function show(status: FarmStatus = OFF, routes = {}) {
  const calls = mockApi({ 'GET /api/game/pl236/farming': { body: farmingOf(status) }, ...routes });
  const onSelect = vi.fn<(selection: Selection) => void>();
  renderWithProviders(
    <SelectionBar
      accounts={ACCOUNTS}
      current={{ account: FIRST, world: FIRST.worlds[0]! }}
      onSelect={onSelect}
      saveFailed={false}
    />,
  );
  return { calls, onSelect };
}

const farmSwitch = () => screen.findByRole('switch', { name: 'Farmienie' });

describe('SelectionBar', () => {
  it('shows the chosen account and world, with farming off until turned on', async () => {
    show();

    expect(await farmSwitch()).toHaveAttribute('aria-checked', 'false');
    expect(await farmSwitch()).toHaveTextContent('Wyłączone');
    expect(screen.getByRole('combobox', { name: 'Konto' })).toHaveValue('Gracz_1');
    expect(screen.getByRole('combobox', { name: 'Świat' })).toHaveValue('pl236');
    expect(infoAbout('Farmienie')).toHaveTextContent(
      'Po każdym uruchomieniu Druida farmienie jest wyłączone.',
    );
  });

  it('turns farming on for real, and off again', async () => {
    const waiting: FarmStatus = {
      ...OFF,
      mode: 'live',
      state: 'waiting',
      nextAt: '2026-11-27T15:00:01.000Z',
      nextReason: { key: 'farm.nextReason.start' },
    };
    const { calls } = show(OFF, {
      'PUT /api/game/pl236/farming': (body: unknown) => ({
        body: farmingOf((body as { mode: string }).mode === 'live' ? waiting : OFF),
      }),
    });

    await userEvent.click(await farmSwitch());

    expect(calls).toContainEqual({
      method: 'PUT',
      path: '/api/game/pl236/farming',
      body: { username: 'Gracz_1', mode: 'live' },
    });
    await waitFor(async () => expect(await farmSwitch()).toHaveAttribute('aria-checked', 'true'));
    expect(await farmSwitch()).toHaveTextContent('Włączone');
    expect(
      screen.getByText(/^Następne sprawdzenie o \d{2}:00:01: pierwsze sprawdzenie\.$/),
    ).toBeInTheDocument();

    await userEvent.click(await farmSwitch());
    expect(calls).toContainEqual({
      method: 'PUT',
      path: '/api/game/pl236/farming',
      body: { username: 'Gracz_1', mode: 'off' },
    });
    await waitFor(async () => expect(await farmSwitch()).toHaveAttribute('aria-checked', 'false'));
  });

  it('says what the loop is doing', async () => {
    show({ ...OFF, mode: 'live', state: 'running' });

    expect(await screen.findByText('Druid właśnie sprawdza grę…')).toBeInTheDocument();
    expect(await farmSwitch()).toHaveAttribute('aria-checked', 'true');
  });

  it('says why the loop turned itself off', async () => {
    show({ ...OFF, error: { key: 'errors.farmBotCheck' } });

    expect(await screen.findByText(/^Farmienie wyłączyło się: Gra poprosiła/)).toHaveAttribute(
      'role',
      'alert',
    );
  });

  it('says when farming couldn’t be switched', async () => {
    show(OFF, { 'PUT /api/game/pl236/farming': { status: 500, body: null } });

    await userEvent.click(await farmSwitch());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^Nie udało się przełączyć farmienia\./,
    );
  });

  it('switches accounts, keeping the world where the other account plays it too', async () => {
    const { onSelect } = show();
    const accounts = screen.getByRole('combobox', { name: 'Konto' });

    await userEvent.selectOptions(accounts, 'Gracz_2');
    expect(onSelect).toHaveBeenLastCalledWith({ username: 'Gracz_2', world: 'pl236' });
    await userEvent.selectOptions(accounts, 'Gracz_3');
    expect(onSelect).toHaveBeenLastCalledWith({ username: 'Gracz_3', world: 'pl250' });
  });

  it('switches to another of the account’s worlds', async () => {
    const { onSelect } = show();

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Świat' }), 'pl240');

    expect(onSelect).toHaveBeenCalledWith({ username: 'Gracz_1', world: 'pl240' });
  });
});
