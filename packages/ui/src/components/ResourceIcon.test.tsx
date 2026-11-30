import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ResourceAmounts, ResourceTotal } from './ResourceIcon';

describe('ResourceAmounts', () => {
  it('shows each resource with the game’s icon, and reads out the names', () => {
    const { container } = render(
      <ResourceAmounts resources={{ wood: 74, stone: 190, iron: 61 }} />,
    );

    expect(screen.getByText('Drewno 74 · Glina 190 · Żelazo 61')).toBeInTheDocument();
    // Drawn from the game's sprite, where its stylesheet draws each from.
    const icons = [...container.querySelectorAll('img')];
    expect(icons.map((icon) => icon.getAttribute('src'))).toEqual([
      '/api/icons/header',
      '/api/icons/header',
      '/api/icons/header',
    ]);
    expect(icons.map((icon) => icon.style.objectPosition)).toEqual([
      '-18px 0px',
      '-36px 0px',
      '-55px 1px',
    ]);
    expect(icons.map((icon) => icon.title)).toEqual(['Drewno', 'Glina', 'Żelazo']);
  });

  it('shows the names where there are no icons yet', () => {
    const { container } = render(
      <ResourceAmounts resources={{ wood: 74, stone: 190, iron: 61 }} />,
    );

    for (const icon of container.querySelectorAll('img')) fireEvent.error(icon);

    expect(container.querySelector('img')).toBeNull();
    expect(screen.getAllByText('Glina')).toHaveLength(1);
  });
});

describe('ResourceTotal', () => {
  it('puts the game’s pile of resources before an amount, or just the amount without it', () => {
    const { container } = render(<ResourceTotal>114 z 160</ResourceTotal>);
    const icon = container.querySelector('img')!;

    expect(icon.style.objectPosition).toBe('0px 0px');
    expect(icon.title).toBe('Surowce');
    expect(container).toHaveTextContent(/^114 z 160$/);

    fireEvent.error(icon);
    expect(container.querySelector('img')).toBeNull();
    expect(container).toHaveTextContent(/^114 z 160$/);
  });
});
