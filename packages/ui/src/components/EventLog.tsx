import type { RunEvent } from '@druid/shared';
import { useEffect, useRef } from 'react';
import { useI18n } from '../i18n';
import { describeEvent, logEvents } from '../lib/describe-event';
import { ToneIcon } from './icons';

/** The live list of what Druid is doing; follows the newest line unless scrolled up. */
export function EventLog({ events }: { events: RunEvent[] }) {
  const i18n = useI18n();
  const container = useRef<HTMLDivElement>(null);
  const followNewest = useRef(true);
  const lines = logEvents(events);

  useEffect(() => {
    const element = container.current;
    if (element && followNewest.current) element.scrollTop = element.scrollHeight;
  }, [events]);

  if (lines.length === 0) {
    return <p className="text-sm text-ink-2">{i18n.t('activity.empty')}</p>;
  }

  return (
    <div
      ref={container}
      role="log"
      aria-label={i18n.t('activity.logLabel')}
      tabIndex={0}
      onScroll={(event) => {
        const element = event.currentTarget;
        followNewest.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
      }}
      className="h-80 overflow-y-auto rounded-lg border border-line px-3 py-2 focus-visible:outline-2 focus-visible:outline-focus"
    >
      <ol>
        {lines.map((event) => {
          const line = describeEvent(event, i18n);
          return (
            <li key={event.seq} className="flex items-start gap-3 py-1 text-sm">
              <time
                dateTime={event.ts}
                className="shrink-0 text-xs leading-5 text-ink-2 tabular-nums"
              >
                {i18n.formatTime(event.ts)}
              </time>
              <ToneIcon tone={line.tone} className="mt-0.5" />
              <span className="min-w-0 break-words">
                {line.text}
                {line.detail && <span className="block text-ink-2">{line.detail}</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
