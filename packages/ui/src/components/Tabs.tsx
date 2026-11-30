import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useI18n } from '../i18n';
import { cx } from '../lib/cx';

/** The app's sections, one card each, in the order of the tab bar. */
export const TABS = [
  'farming',
  'stats',
  'troops',
  'map',
  'village',
  'activity',
  'accounts',
  'settings',
] as const;
export type Tab = (typeof TABS)[number];

export const tabId = (tab: Tab) => `tab-${tab}`;
export const panelId = (tab: Tab) => `panel-${tab}`;

/**
 * The open tab, kept in the address (#map) so that reloading, a link and the Back button
 * keep it; `fallback` without one. What it shows may follow it: #village/pl236/1971.
 */
export function useTab(fallback: Tab): [Tab, (tab: Tab, ...path: string[]) => void] {
  const [chosen, setChosen] = useState(tabInAddress);
  useEffect(() => {
    const changed = () => setChosen(tabInAddress());
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  const choose = useCallback((tab: Tab, ...path: string[]) => {
    window.location.hash = [tab, ...path].join('/');
    setChosen(tab);
  }, []);
  return [chosen ?? fallback, choose];
}

function addressParts(): string[] {
  return window.location.hash.slice(1).split('/');
}

function tabInAddress(): Tab | null {
  const [id] = addressParts();
  return TABS.find((tab) => tab === id) ?? null;
}

/** The village the address names, #village/<world>/<id>, if it names one. */
export function villageInAddress(): { world: string; id: number } | null {
  const [tab, world, id] = addressParts();
  if (tab !== 'village' || !world || !id || !/^\d{1,15}$/.test(id)) return null;
  return { world, id: Number(id) };
}

/**
 * The tab bar: a tab per section. The arrow keys, Home and End move between tabs, as the
 * ARIA tabs pattern has it; only the open tab is in the Tab order.
 */
export function Tabs({ current, onChoose }: { current: Tab; onChoose: (tab: Tab) => void }) {
  const { t } = useI18n();
  const buttons = useRef(new Map<Tab, HTMLButtonElement>());

  // On a narrow screen the bar scrolls sideways: the open tab is brought into view in it,
  // without scrolling the page.
  useEffect(() => {
    const button = buttons.current.get(current);
    const list = button?.parentElement;
    if (!button || !list) return;
    const left = button.offsetLeft;
    const right = left + button.offsetWidth;
    if (left < list.scrollLeft) list.scrollLeft = left;
    else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth;
  }, [current]);

  const move = (event: KeyboardEvent, index: number) => {
    const steps: Record<string, number> = {
      ArrowRight: index + 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: TABS.length - 1,
    };
    const to = steps[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const tab = TABS[(to + TABS.length) % TABS.length]!;
    onChoose(tab);
    buttons.current.get(tab)?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={t('tabs.label')}
      className="relative -mb-px flex gap-1 overflow-x-auto"
    >
      {TABS.map((tab, index) => {
        const open = tab === current;
        return (
          <button
            key={tab}
            ref={(button) => {
              if (button) buttons.current.set(tab, button);
              else buttons.current.delete(tab);
            }}
            type="button"
            role="tab"
            id={tabId(tab)}
            aria-selected={open}
            aria-controls={open ? panelId(tab) : undefined}
            tabIndex={open ? 0 : -1}
            onClick={() => onChoose(tab)}
            onKeyDown={(event) => move(event, index)}
            className={cx(
              'shrink-0 border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap',
              'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
              open
                ? 'border-accent text-ink'
                : 'border-transparent text-ink-2 hover:border-line-strong hover:text-ink',
            )}
          >
            {t(`tabs.${tab}`)}
          </button>
        );
      })}
    </div>
  );
}
