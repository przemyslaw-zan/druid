import { Fragment, type ReactNode } from 'react';

const OPEN = '';
const CLOSE = '';
const MARK = /(\d+)/;

/**
 * A translated text with some of its values as elements rather than text, e.g. an amount
 * with the game's resources icon. \`translate\` gets a mark for each such value, to pass to
 * the translation in its place. Each is used once in the text, and not one its plural
 * forms depend on.
 */
export function rich(
  translate: (marks: Record<string, string>) => string,
  nodes: Record<string, ReactNode>,
): ReactNode {
  const names = Object.keys(nodes);
  const text = translate(
    Object.fromEntries(names.map((name, index) => [name, `${OPEN}${index}${CLOSE}`])),
  );
  return text
    .split(MARK)
    .map((part, index) =>
      index % 2 === 1 ? <Fragment key={index}>{nodes[names[Number(part)] ?? '']}</Fragment> : part,
    );
}
