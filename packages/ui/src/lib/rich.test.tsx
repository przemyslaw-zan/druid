import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { rich } from './rich';

describe('rich', () => {
  it('puts elements where the text has their values, and keeps the rest of the text', () => {
    const { container } = render(
      <p>
        {rich((marks) => `przyniósł ${marks.carried} z 80 (spodziewano się ${marks.expected})`, {
          carried: <b>74</b>,
          expected: <i>160</i>,
        })}
      </p>,
    );

    expect(container.innerHTML).toBe(
      '<p>przyniósł <b>74</b> z 80 (spodziewano się <i>160</i>)</p>',
    );
  });

  it('leaves a text without its values as it is', () => {
    const { container } = render(<p>{rich(() => 'nie ma', { expected: <b>1</b> })}</p>);

    expect(container.innerHTML).toBe('<p>nie ma</p>');
  });
});
