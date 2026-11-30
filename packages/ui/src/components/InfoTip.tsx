import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n';
import { cx } from '../lib/cx';

/** How wide the explanation is, for opening it towards the side with room for it. */
const TIP_WIDTH = 320;

/**
 * An (i) icon with an explanation that shows while the pointer is on it or it has the
 * keyboard's focus, and stays after a click or tap until a click elsewhere or Escape.
 * Escape also hides it while hovered. The explanation stays in the page, hidden, so
 * screen readers hear it with the icon, and a field can take it as its description (`id`).
 */
export function InfoTip({
  topic,
  id,
  children,
}: {
  /** What it explains, for the icon's name: "Więcej informacji: <topic>". */
  topic?: string;
  id?: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const ownId = useId();
  const tipId = id ?? ownId;
  const anchor = useRef<HTMLSpanElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [towardsLeft, setTowardsLeft] = useState(false);
  const open = (hovered || focused || pinned) && !dismissed;

  const place = () => {
    const rect = anchor.current?.getBoundingClientRect();
    if (rect) setTowardsLeft(rect.left + TIP_WIDTH > window.innerWidth - 16);
  };

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!anchor.current?.contains(event.target as Node)) setPinned(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setPinned(false);
      setDismissed(true);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <span
      ref={anchor}
      className="relative inline-flex shrink-0 align-middle"
      onPointerEnter={() => {
        place();
        setHovered(true);
      }}
      onPointerLeave={() => {
        setHovered(false);
        setDismissed(false);
      }}
      onFocus={() => {
        place();
        setFocused(true);
      }}
      onBlur={() => {
        setFocused(false);
        setDismissed(false);
      }}
    >
      <button
        type="button"
        aria-label={topic ? t('info.about', { topic }) : t('info.more')}
        aria-describedby={tipId}
        onClick={() => {
          place();
          setDismissed(false);
          setPinned(!pinned);
        }}
        className={cx(
          'inline-flex size-5 items-center justify-center rounded-full text-ink-2 hover:text-ink',
          'focus-visible:outline-2 focus-visible:outline-focus',
        )}
      >
        <InfoIcon />
      </button>
      <span
        role="tooltip"
        id={tipId}
        className={cx(
          'absolute top-full z-30 pt-1',
          towardsLeft ? 'right-0' : 'left-0',
          open ? 'block' : 'hidden',
        )}
      >
        <span className="block w-80 max-w-[calc(100vw-2rem)] space-y-1 rounded-md border border-line bg-surface px-3 py-2 text-left text-xs leading-relaxed font-normal text-ink shadow-md">
          {children}
        </span>
      </span>
    </span>
  );
}

/** A letter i in a circle: there is more to read. */
function InfoIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-4" aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.25" />
      <path d="M8 7.25v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8" cy="5" r="0.9" fill="currentColor" />
    </svg>
  );
}
