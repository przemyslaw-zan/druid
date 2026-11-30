import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { UnitIcon, Units } from './UnitIcon';

describe('Units', () => {
  it('shows the game’s icons with the numbers, and reads out the names', () => {
    const { container } = render(
      <Units units={{ sword: 5, spear: 10, light: 0 }} order={['spear', 'sword', 'light']} />,
    );

    expect(screen.getByText('Pikinier 10, Miecznik 5')).toBeInTheDocument();
    const icons = [...container.querySelectorAll('img')];
    expect(icons.map((icon) => icon.getAttribute('src'))).toEqual([
      '/api/icons/spear',
      '/api/icons/sword',
    ]);
  });

  it('shows a unit’s name where there is no icon yet', () => {
    const { container } = render(<Units units={{ spear: 10 }} order={['spear']} />);

    fireEvent.error(container.querySelector('img')!);

    expect(container.querySelector('img')).toBeNull();
    expect(screen.getAllByText(/Pikinier/)).toHaveLength(2);
  });
});

describe('UnitIcon', () => {
  it('is named after its unit, or its name without an icon', () => {
    render(<UnitIcon unit="light" />);
    const icon = screen.getByRole('img', { name: 'Lekki kawalerzysta' });

    fireEvent.error(icon);

    expect(screen.getByText('Lekki kawalerzysta')).toBeInTheDocument();
  });
});
