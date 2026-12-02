// The page Druid's game tab rests on between tasks: Druid's own, written into about:blank,
// so nothing of it reaches the game, and the game's own scripts stop running in the tab.
// Its title and icon mark the tab for the player, to keep out of it. It counts down to
// Druid's next task, and opens the game, or Druid, in a new tab.
import type { Language, Translator } from '@druid/shared';
import { FAVICON, PICTURE } from './resting-icons';

export interface RestingPage {
  /** What the tab strip shows: "Druid – nie używaj tej karty". */
  title: string;
  html: string;
}

export interface RestingPlaces {
  /** The game, as the player opens it: the world's game.php. */
  gameUrl: string;
  /** Druid's UI; none where unknown. */
  appUrl: string | undefined;
  /** When Druid's next task starts; none when there isn't one. */
  nextAt: Date | null;
}

/** Counts down to the next task every second, in the page's own script. */
const COUNTDOWN = `(() => {
  const next = document.getElementById('next');
  if (!next) return;
  const at = Number(next.dataset.at);
  const show = () => {
    const left = Math.floor((at - Date.now()) / 1000);
    if (left <= 0) {
      next.textContent = next.dataset.soon;
      return;
    }
    const hours = Math.floor(left / 3600);
    const minutes = String(Math.floor((left % 3600) / 60)).padStart(2, '0');
    const seconds = String(left % 60).padStart(2, '0');
    next.textContent = next.dataset.left.replace('{left}', hours + ':' + minutes + ':' + seconds);
  };
  show();
  setInterval(show, 1000);
})();`;

export function restingPage(
  i18n: Pick<Translator, 't' | 'formatTime'>,
  language: Language,
  { gameUrl, appUrl, nextAt }: RestingPlaces,
): RestingPage {
  const { t } = i18n;
  const title = t('resting.title');
  const next = nextAt
    ? `<p id="next" class="next" data-at="${nextAt.getTime()}" data-left="${attribute(
        t('resting.next', { time: i18n.formatTime(nextAt.toISOString()), left: '{left}' }),
      )}" data-soon="${attribute(t('resting.soon'))}">${escape(
        t('resting.next', {
          time: i18n.formatTime(nextAt.toISOString()),
          left: countdown(nextAt.getTime() - Date.now()),
        }),
      )}</p>`
    : '';
  const app = appUrl
    ? `<a href="${attribute(appUrl)}" target="_blank" rel="noopener">${escape(t('resting.openApp'))}</a>`
    : '';
  const html = `<!doctype html>
<html lang="${language}">
  <head>
    <meta charset="utf-8" />
    <meta name="color-scheme" content="light dark" />
    <title>${escape(title)}</title>
    <link rel="icon" href="${FAVICON}" />
    <style>
      :root {
        color-scheme: light dark;
        --page: #f9f9f9; --surface: #ffffff; --ink: #191919; --ink-2: #666666;
        --line: #c2c2c2; --accent: #1b64be;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --page: #0b0b0b; --surface: #191919; --ink: #efefef; --ink-2: #9c9c9c;
          --line: #474747; --accent: #338ced;
        }
      }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        background: var(--page);
        color: var(--ink);
        font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
      }
      main { max-width: 32rem; padding: 2rem 1.5rem; text-align: center; }
      img { width: 96px; height: 96px; border-radius: 12px; }
      h1 { font-size: 1.25rem; margin: 1rem 0 0.75rem; }
      p { margin: 0.5rem 0; line-height: 1.5; color: var(--ink-2); }
      .next { margin: 1rem 0; font-size: 1.05rem; color: var(--ink); font-variant-numeric: tabular-nums; }
      nav { display: flex; flex-wrap: wrap; justify-content: center; gap: 0.75rem; margin-top: 1.25rem; }
      a {
        padding: 0.5rem 0.9rem;
        border: 1px solid var(--line);
        border-radius: 0.5rem;
        background: var(--surface);
        color: var(--ink);
        font-size: 0.9rem;
        font-weight: 500;
        text-decoration: none;
      }
      a:first-child { background: var(--accent); border-color: var(--accent); color: #ffffff; }
      a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    </style>
  </head>
  <body>
    <main>
      <img src="${PICTURE}" alt="" width="96" height="96" />
      <h1>${escape(t('resting.heading'))}</h1>
      ${next}
      <p>${escape(t('resting.play'))}</p>
      <p>${escape(t('resting.turnOff'))}</p>
      <nav>
        <a href="${attribute(gameUrl)}" target="_blank" rel="noopener">${escape(t('resting.openGame'))}</a>
        ${app}
      </nav>
    </main>
    <script>${COUNTDOWN}</script>
  </body>
</html>`;
  return { title, html };
}

/** "1:02:03", as the UI counts down; nothing left is "0:00:00". */
function countdown(ms: number): string {
  const left = Math.max(0, Math.floor(ms / 1000));
  const minutes = String(Math.floor((left % 3600) / 60)).padStart(2, '0');
  const seconds = String(left % 60).padStart(2, '0');
  return `${Math.floor(left / 3600)}:${minutes}:${seconds}`;
}

function escape(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function attribute(text: string): string {
  return escape(text).replaceAll('"', '&quot;');
}
