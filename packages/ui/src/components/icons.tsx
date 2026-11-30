import { cx } from '../lib/cx';
import type { Tone } from '../lib/tone';

/** The icon for a tone. Always rendered next to a text label, never alone. */
export function ToneIcon({ tone, className }: { tone: Tone; className?: string }) {
  const svgClass = cx('size-4 shrink-0', className);
  switch (tone) {
    case 'good':
      return (
        <svg viewBox="0 0 16 16" className={cx(svgClass, 'text-good')} aria-hidden="true">
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path
            d="m4.75 8.25 2.25 2.25 4.25-4.75"
            fill="none"
            stroke="#fff"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'critical':
      return (
        <svg viewBox="0 0 16 16" className={cx(svgClass, 'text-critical')} aria-hidden="true">
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path
            d="m5.5 5.5 5 5m0-5-5 5"
            fill="none"
            stroke="#fff"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'warning':
      return (
        <svg viewBox="0 0 16 16" className={cx(svgClass, 'text-warning')} aria-hidden="true">
          <path d="M8 1.5 15 14H1Z" fill="currentColor" strokeLinejoin="round" />
          <path d="M8 6v3.5" stroke="#0b0b0b" strokeWidth="1.75" strokeLinecap="round" />
          <circle cx="8" cy="11.75" r="0.9" fill="#0b0b0b" />
        </svg>
      );
    case 'running':
      return (
        <span
          className={cx('relative flex size-4 shrink-0 items-center justify-center', className)}
          aria-hidden="true"
        >
          <span className="absolute size-3 animate-ping rounded-full bg-accent opacity-50 motion-reduce:animate-none" />
          <span className="size-2 rounded-full bg-accent" />
        </span>
      );
    case 'neutral':
      return (
        <span
          className={cx('flex size-4 shrink-0 items-center justify-center', className)}
          aria-hidden="true"
        >
          <span className="size-2 rounded-full bg-ink-2" />
        </span>
      );
  }
}
