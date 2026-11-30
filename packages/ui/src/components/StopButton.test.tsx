import { IDLE_STATUS, message, type RunStatus } from '@druid/shared';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mockApi, renderWithProviders } from '../test/render';
import { StopButton } from './StopButton';

const running: RunStatus = {
  ...IDLE_STATUS,
  state: 'running',
  runId: '20261126-100000-abcd',
  title: message('runs.addAccount'),
  startedAt: '2026-11-26T10:00:00.000Z',
  currentStep: message('steps.waitForLogin'),
};

describe('StopButton', () => {
  it('is only there while a task runs', () => {
    renderWithProviders(<StopButton status={IDLE_STATUS} />);

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('stops the running task', async () => {
    const calls = mockApi({ 'POST /api/run/stop': { body: IDLE_STATUS } });
    renderWithProviders(<StopButton status={running} />);

    await userEvent.click(screen.getByRole('button', { name: 'Zatrzymaj' }));

    expect(calls).toEqual([{ method: 'POST', path: '/api/run/stop', body: undefined }]);
  });

  it('shows that it is stopping', () => {
    renderWithProviders(<StopButton status={{ ...running, state: 'stopping' }} />);

    expect(screen.getByRole('button', { name: 'Zatrzymywanie…' })).toBeDisabled();
  });

  it('says when stopping failed', async () => {
    mockApi({ 'POST /api/run/stop': { status: 500, body: { error: { key: 'api.serverError' } } } });
    renderWithProviders(<StopButton status={running} />);

    await userEvent.click(screen.getByRole('button', { name: 'Zatrzymaj' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Nie udało się zatrzymać zadania.');
  });
});
