import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { InfoTip } from './InfoTip';

function showTip() {
  render(
    <div>
      <InfoTip topic="Mapa">Przeciągnij, aby przesunąć mapę.</InfoTip>
      <button type="button">Gdzie indziej</button>
    </div>,
  );
  const icon = screen.getByRole('button', { name: 'Więcej informacji: Mapa' });
  const tip = screen.getByRole('tooltip', { hidden: true });
  const shown = () => !tip.classList.contains('hidden');
  return { icon, tip, shown };
}

describe('InfoTip', () => {
  it('names what it explains, and screen readers hear the explanation with it', () => {
    const { icon } = showTip();

    expect(icon).toHaveAccessibleDescription('Przeciągnij, aby przesunąć mapę.');
  });

  it('shows the explanation while the pointer is on it, and hides it on Escape', () => {
    const { icon, shown } = showTip();
    expect(shown()).toBe(false);

    fireEvent.pointerEnter(icon);
    expect(shown()).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(shown()).toBe(false);

    fireEvent.pointerLeave(icon);
    fireEvent.pointerEnter(icon);
    expect(shown()).toBe(true);
    fireEvent.pointerLeave(icon);
    expect(shown()).toBe(false);
  });

  it('shows it while focused, and keeps it after a tap until a tap elsewhere', async () => {
    const { icon, shown } = showTip();

    await userEvent.tab();
    expect(icon).toHaveFocus();
    expect(shown()).toBe(true);
    await userEvent.tab();
    expect(shown()).toBe(false);

    fireEvent.click(icon);
    expect(shown()).toBe(true);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Gdzie indziej' }));
    expect(shown()).toBe(false);
  });
});
