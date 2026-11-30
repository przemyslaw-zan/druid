// A stand-in for plemiona.pl's start page, built from the real page's markup and login
// script (November 2026): the login form with the same ids and classes, login through
// POST /page/auth, and once logged in the "Witamy, <name>" greeting with the worlds lists.
// Like the real `pl_auth` cookie, the login lasts 30 days, so it survives a browser
// restart. A world's link enters the account's game (see fake-game.ts), served here too.
// Tests drive this instead of the real site; when the real site changes, update it
// together with src/automation/plemiona.ts.
import { randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { html, raw } from 'hono/html';
import type { Page } from 'playwright-core';
import { closeServer, listen } from '../src/http/server';
import { gameAction, gamePage, interfacePage, worldSettingsPage, type FakeGame } from './fake-game';

export interface FakeWorld {
  id: string;
  name: string;
  /** Listed without the "active" button, as some worlds are. */
  inactive?: boolean;
}

export interface FakeAccount {
  username: string;
  password: string;
  /** The account's own worlds: the "Aktualne światy" list. */
  worlds?: FakeWorld[];
  /** The account's game, the same in each of its worlds. Tests may change it at any time. */
  game?: FakeGame;
}

export interface FakePlemiona {
  url: string;
  /** The game pages served, as their query strings, e.g. "screen=report&view=12". */
  readonly gameRequests: string[];
  /** Ends every login, as when the `pl_auth` cookie expires. */
  logOutEveryone(): void;
  close(): Promise<void>;
}

/**
 * Worlds open to everyone, in the second list ("Dostępne światy"), some folded away
 * behind "show all". Druid must not take them for the account's worlds.
 */
const AVAILABLE_WORLDS = [
  { id: 'pl237', name: 'Świat 237', inactive: true },
  { id: 'pl235', name: 'Świat 235' },
  { id: 'pl233', name: 'Świat 233', inactive: true, hidden: true },
];
const LOGIN_DAYS = 30;

/**
 * A tiny map for every world, in the format of the real /map/*.txt files: one village
 * of the first player and one barbarian village next to it.
 */
export const FAKE_MAP = {
  published: new Date(Date.UTC(2026, 10, 27, 0, 17)),
  village: [
    '377,Warschau,484,542,7,328,0',
    '4168,Wioska+barbarzy%C5%84ska,483,542,0,33,0',
    '',
  ].join('\n'),
  player: ['7,Gracz_1,0,1,328,172', ''].join('\n'),
  ally: '',
};

export async function startFakePlemiona(accounts: FakeAccount[]): Promise<FakePlemiona> {
  const logins = new Map<string, FakeAccount>();
  const gameRequests: string[] = [];
  const loggedIn = (c: Context) => logins.get(getCookie(c, 'pl_auth') ?? '');
  const app = new Hono()
    .get('/', (c) => {
      const account = loggedIn(c);
      return c.html(account ? startPageLoggedIn(account) : startPage());
    })
    // A world's link: logged in, it enters the game; otherwise it leads to the start page.
    .get('/page/play/:world', (c) => {
      const account = loggedIn(c);
      const plays = account?.worlds?.some((world) => world.id === c.req.param('world'));
      return c.redirect(account?.game && plays ? '/game.php?screen=overview' : '/');
    })
    .get('/game.php', (c) => {
      const account = loggedIn(c);
      if (!account?.game) return c.redirect('/');
      const query = new URL(c.req.url).searchParams;
      gameRequests.push(query.toString());
      const page = gamePage(account.game, account.username, query);
      return page === undefined ? c.notFound() : c.html(page);
    })
    // The rally point's forms: "Napad", then "Wyślij atak".
    .post('/game.php', async (c) => {
      const account = loggedIn(c);
      if (!account?.game) return c.redirect('/');
      const query = new URL(c.req.url).searchParams;
      gameRequests.push(`POST ${query.toString()}`);
      // The rally point's forms hold text fields only.
      const form = Object.fromEntries(
        Object.entries(await c.req.parseBody()).flatMap(([name, value]) =>
          typeof value === 'string' ? [[name, value]] : [],
        ),
      );
      const answer = gameAction(account.game, account.username, query, form);
      if (answer === undefined) return c.notFound();
      return 'redirect' in answer ? c.redirect(answer.redirect) : c.html(answer.page);
    })
    .get('/interface.php', (c) => {
      const xml = interfacePage(c.req.query('func'));
      return xml === undefined ? c.notFound() : c.body(xml, 200, { 'content-type': 'text/xml' });
    })
    .get('/page/settings', (c) => c.html(worldSettingsPage()))
    .post('/page/auth', async (c) => {
      const form = await c.req.parseBody();
      const account = accounts.find(
        (candidate) => candidate.username === form.username && candidate.password === form.password,
      );
      if (!account) return c.json({ error: 'Nieprawidłowa nazwa gracza lub hasło.' });
      const token = randomUUID();
      logins.set(token, account);
      setCookie(c, 'pl_auth', token, {
        path: '/',
        httpOnly: true,
        maxAge: LOGIN_DAYS * 24 * 60 * 60,
      });
      return c.json({ redirect: '/' });
    })
    .on(['GET', 'HEAD'], '/map/:file', (c) => {
      const file = /^(village|player|ally)\.txt$/.exec(c.req.param('file'))?.[1];
      if (file !== 'village' && file !== 'player' && file !== 'ally') return c.notFound();
      c.header('last-modified', FAKE_MAP.published.toUTCString());
      return c.text(file === 'village' ? villageFile(accounts) : FAKE_MAP[file]);
    });

  const { server, port } = await listen(app, '127.0.0.1', 0);
  return {
    url: `http://127.0.0.1:${port}/`,
    gameRequests,
    logOutEveryone: () => logins.clear(),
    close: () => closeServer(server),
  };
}

/**
 * The fake map's villages, and any other village an account's game lets it attack (a
 * test's extra targets). A target already on the map keeps the map's owner there.
 */
function villageFile(accounts: FakeAccount[]): string {
  const onMap = new Set(FAKE_MAP.village.split('\n').map((line) => line.split(',')[0]));
  const extra = accounts
    .flatMap((account) => account.game?.targets ?? [])
    .filter((target) => !onMap.has(String(target.id)));
  return (
    FAKE_MAP.village +
    extra
      .map(
        (target) =>
          `${target.id},${encodeURIComponent(target.name)},${target.x},${target.y},${target.playerId},30,0\n`,
      )
      .join('')
  );
}

/** What a player does in the login window: fill in the form and press "Logowanie". */
export async function logInAs(page: Page, { username, password }: FakeAccount): Promise<void> {
  await page.locator('#user').fill(username);
  await page.locator('#password').fill(password);
  await page.locator('.btn-login').click();
}

function startPage() {
  return html`<!doctype html>
    <html lang="pl">
      <head>
        <meta charset="utf-8" />
        <title>Plemiona (testowa kopia)</title>
      </head>
      <body>
        <div class="right login">
          <div class="wrap">
            <h2 id="login">Logowanie</h2>
            <form id="login_form" action="#" method="post">
              <label for="user">
                <span>Nazwa gracza:</span> <input id="user" name="username" />
              </label>
              <label for="password">
                <span>Hasło:</span> <input id="password" name="password" type="password" />
              </label>
              <label for="remember-me">
                <span>Zapamiętaj mnie</span>
                <input id="remember-me" type="checkbox" name="remember-me" checked />
              </label>
              <div class="button small"><a class="btn-login" href="#">Logowanie</a></div>
            </form>
          </div>
        </div>
        <script>
          ${raw(LOGIN_SCRIPT)};
        </script>
      </body>
    </html>`;
}

/** Mirrors StartPage.auth.submitLogin on the real page, without the captcha. */
const LOGIN_SCRIPT = `
  async function submitLogin(event) {
    event.preventDefault();
    const response = await fetch('/page/auth', {
      method: 'POST',
      body: new URLSearchParams({
        username: document.querySelector('#user').value,
        password: document.querySelector('#password').value,
      }),
    });
    const answer = await response.json();
    if (answer.error) {
      const box = document.createElement('div');
      box.className = 'auto-hide-box error-box';
      box.textContent = answer.error;
      document.body.append(box);
    } else {
      location.replace(answer.redirect);
    }
  }
  document.querySelector('.btn-login').addEventListener('click', submitLogin);
  document.querySelector('#login_form').addEventListener('submit', submitLogin);
`;

function startPageLoggedIn(account: FakeAccount) {
  return html`<!doctype html>
    <html lang="pl">
      <head>
        <meta charset="utf-8" />
        <title>Plemiona (testowa kopia)</title>
        <style>
          .hidden {
            display: none;
          }
        </style>
      </head>
      <body>
        <div class="right login">
          <div class="divider"></div>
          <div class="wrap">
            <hr />
            <h2>Witamy, ${account.username}</h2>
            <p class="small">Nie ${account.username}? <a href="/page/logout">Wylogowanie</a></p>
            <div class="worlds-container">
              <h4>Aktualne światy</h4>
              ${(account.worlds ?? []).map((world) => worldLink(world))}
            </div>
            <div class="worlds-container">
              <h4>Dostępne światy</h4>
              ${AVAILABLE_WORLDS.map((world) => worldLink(world, world.hidden))}
            </div>
            <a href="#" class="world-select-show-all small">Pokaż wszystkie dostępne światy</a>
          </div>
        </div>
      </body>
    </html>`;
}

function worldLink(world: FakeWorld, hidden = false) {
  const linkClass = hidden ? 'world-select hidden' : 'world-select ';
  const buttonClass = world.inactive ? 'world_button_inactive' : 'world_button_active';
  return html`<a class="${linkClass}" href="/page/play/${world.id}">
    <span class="${buttonClass}">${world.name}</span>
  </a>`;
}
