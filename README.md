# Druid

<img src="assets/druid-256.png" alt="Druid's picture: a druid in a leafy green hood, with antlers, smoking a pipe" width="128" align="right">

Druid automates the browser game Plemiona (https://www.plemiona.pl/). It works in a real
browser and is controlled from a local web UI, which shows what it is doing as it happens.
For now it does one thing: **adding an account**. Druid opens plemiona.pl in a browser
window, the player logs in there themselves, and Druid saves the account with the worlds it
plays. The login is kept in a browser profile for the account, so later tasks start logged
in. Druid never handles passwords.

Windows only. It ships as `Druid.exe`, and users need nothing else installed. The UI is in
Polish; every text lives in translation files, so more languages can be added later.

## Getting started

You need Node.js 24, pnpm 12 (`npm install -g pnpm@12`) and Microsoft Edge, which comes with
Windows.

```sh
pnpm install
pnpm dev
```

`pnpm dev` starts the UI at http://127.0.0.1:5173 and the API at http://127.0.0.1:4000, with
hot reload, and opens the UI in the default browser (Vite's `server.open`). Development data
goes to `.data/`, which git ignores. Adding an account in
development opens the real plemiona.pl, so you log in with a real account.

In VS Code, install the recommended extensions (Prettier, ESLint, Vitest) to format on save
and run tests from the editor.

## Commands

| Command                 | What it does                                                                    |
| ----------------------- | ------------------------------------------------------------------------------- |
| `pnpm dev`              | Runs the UI and the API                                                         |
| `pnpm test`             | Unit and UI tests. Fast, no browser                                             |
| `pnpm test:integration` | Real Edge against a fake copy of plemiona.pl, with the test playing the player  |
| `pnpm test:all`         | All of the above                                                                |
| `pnpm test:watch`       | Unit and UI tests on every change                                               |
| `pnpm test:coverage`    | All tests with a coverage report in `coverage/`                                 |
| `pnpm lint`             | ESLint with type-aware rules (`pnpm lint:fix` to fix what it can)               |
| `pnpm format`           | Prettier (`pnpm format:check` only reports)                                     |
| `pnpm typecheck`        | TypeScript for every package                                                    |
| `pnpm check`            | Everything CI checks: formatting, lint, types and all tests                     |
| `pnpm package`          | Builds `dist/Druid/` and `dist/Druid-<version>-win-x64.zip`                     |
| `pnpm package:smoke`    | Starts the packaged `Druid.exe` with Node.js off the PATH and checks UI and API |
| `pnpm icons`            | Makes the icons (exe, browser tabs, UI, README) from `assets/druid.png`         |

CI (`.github/workflows/ci.yml`) runs `pnpm check`, then builds and smoke-tests the package on
a Windows runner and keeps the zip as a build artifact. No test touches the real site. Each
push to master that passes is also published as a GitHub release with that zip
(`v0.1.0-build.42`, the run's number after package.json's version), marked the latest, so
the newest build can be downloaded from
[Releases](https://github.com/przemyslaw-zan/druid/releases/latest).

## Layout

```
packages/
  server/       Hono API, run controller, Playwright automation, storage
    src/automation/plemiona.ts     the start page: logging in and the account's worlds
    src/automation/game-pages.ts   the game's pages: rally point, troop movements, reports
    src/map/    the map mirror: the world's public map files, kept in SQLite with history
    src/game/   what Druid read in the game, kept in SQLite; the estimates, the farming plan
                and how well it farms
    test/       integration tests against fake-plemiona.ts and fake-game.ts, the fake copy
                of the site; fixtures/game holds copies of real game pages
  shared/       Zod schemas and the translations, shared by the server and the UI
    src/i18n/locales/pl.json       every text a user can see
  ui/           React UI: accounts, settings, troops, farming and its stats, the map, live
                activity
scripts/        packaging and the packaged-app smoke test
```

## How it works

- **The UI** has a tab per section: Farmienie, Skuteczność, Wojska, Mapa, Wioska,
  Aktywność, Konta and Ustawienia. Only the open tab's card is loaded, and the address
  keeps which one it is (`#map`, or `#village/pl236/1971` for a village), so reloading and
  the Back button keep it. Farmienie opens first, or Konta while there is no account.
- **Above the tabs** (`SelectionBar`): the account, then the world, that every tab shows,
  and the switch that turns farming on or off for them. Another account stays in the same
  world if it plays it too. The choice is kept between launches (`state/selection.json`,
  `GET`/`PUT /api/selection`); without one, the first account and its first world.
  Explanations of sections, buttons and settings sit behind (i) icons. Each shows its
  explanation while the pointer is on it or it has the keyboard's focus, and keeps it after
  a click or tap until a click elsewhere or Escape. Screen readers hear it with the icon,
  and a setting's field has it as its description. The header shows what Druid is doing and, while a task
  runs, the Stop button. So does the browser tab's title, to be seen from another tab (the
  game, say): the current step, or a countdown to the next farming cycle ("Cykl za
  0:12:34 · Druid"). A background tab's own timers slow to once a minute, so a small worker
  ticks the countdown every second.
- **The game's icons**: units and resources show as the game shows them, with its own
  icons. Each unit's icon goes with its number. Wood, clay and iron get theirs, and amounts
  in all (loot, carry capacity, estimates) get the game's pile of all three. Screen readers
  get the names. The icons aren't shipped with Druid. Reading the rally point finds where
  the game serves the units' icons (`graphic/unit/unit_<unit>.webp` under the game's
  `…innogamescdn.com/asset/<hash>/`). Next to them is the sprite its stylesheet draws the
  header bar's icons from, the resources among them (`graphic/icons/header.webp`, 18 px
  apart). Each is downloaded once into the data folder (`GET /api/icons/<name>`); until
  then the names show.
- **Adding an account** is a run. `POST /api/accounts` starts it, and the UI follows it over
  the live event stream. Druid opens a visible Edge window on a new browser profile, shows
  plemiona.pl and waits up to 15 minutes. It only watches: the login form, the hCaptcha
  puzzle the site often shows, and the sign-in method are all up to the player. Once the start
  page greets the player ("Witamy, <name>"), Druid reads the name and the active worlds of
  the first `.worlds-container` ("Aktualne światy"), closes the window and saves the
  account. Closing the window or pressing Stop gives up and deletes the new profile. Logging
  in to an account that is already saved (same player name, any letter case) replaces it
  and its old profile, once Druid's window on the old profile is closed.
- **Staying logged in.** The site keeps a login in the `pl_auth` cookie for 30 days. Each
  account's profile (`data/profiles/<uuid>`) keeps it, so a later task can open the profile
  and start logged in. When the login has expired, the player
  logs in again by adding the account again. Edge encrypts the profile's cookies for the
  Windows user; no password is stored anywhere.
- **The map mirror** keeps a copy of the map of every world the saved accounts play, from
  the files each world publishes for tools (`https://<world>.plemiona.pl/map/village.txt`,
  `player.txt`, `ally.txt`; no login). Every 10 minutes it sends a HEAD request for their
  dates, and downloads a file only when the world has republished it, about once an hour.
  Each world has a SQLite file (Node's built-in `node:sqlite`, no extra package) with the
  current villages, players and tribes. A history row is added whenever a village appears
  or changes owner or points, which is what a village's points graph will draw on. It runs
  beside the tasks, never blocks them, and its state is shown in the Mapa tab.
- **The map view** in the Mapa tab loads the whole world once
  (`GET /api/map/<world>/villages`, compact arrays) and draws it on a canvas, coloured by
  whose each village is. It looks as the game's map does, in light and dark mode alike:
  green ground, barbarian villages gray, other players' brown (the game's colours, the
  user's choice), the user's own yellow. The account's troop movements are arrows on it:
  scouts alone in the blue of a scouting report's dot, other attacks in the red of the
  game's red dot (both measured from the game's images). [d3-zoom](https://d3js.org/d3-zoom) moves it: drag with the
  mouse or a finger, zoom with the wheel or a pinch, or use the arrow and +/− keys. It
  stays over the continents that have villages plus one empty continent around them;
  anything further out is shaded as the end of the map. The
  same villages can be shown as a list sorted by distance, which also serves keyboard and
  screen reader users. Clicking a village (or an arrow of troops going to one) opens it in
  the Wioska tab: its owner, distance and points over time (`/accounts` and
  `/villages/<id>`), and the reports of the account's attacks on it. "Pokaż na mapie" goes
  back with it in the middle. The map is where it was left whenever its tab opens again:
  the world, the middle square, the zoom and list or map are kept while the page is open
  (`lib/map-memory.ts`).
- **Druid's browser window** (`automation/browser-windows.ts`): each account's window opens,
  visible, the first time Druid needs its game, and stays open until Druid stops or the
  player closes it. Druid works in a tab of its own, the window's first; the player plays
  in another tab of the same window, which shares the login and the game session, so
  Druid doesn't log them out the way it would another browser. A new tab would come to the
  front, so Druid keeps its tab rather than opening one for each task, and opens it again
  only if the player closed it. Stop closes Druid's tab, never the window. Each task ends
  with the tab on a page of Druid's own (`automation/resting-page.ts`), written into
  `about:blank`, so the game sees nothing of it and its own scripts stop running in the
  tab. The page is titled "Druid – nie używaj tej karty" and has Druid's icon, so the
  tab strip shows the player which tab to keep out of.
  - **Countdown:** it counts down to Druid's next task in the page itself (not its title):
    the farming cycle's next one, or after "Odśwież", the farming loop's.
  - **Links:** buttons open the game (the world's `game.php`, in the window's session, so
    logged in) and Druid's UI in a new tab. In development the UI's address is Vite's
    (`AppOptions.uiUrl`).
  - **Notes:** it says to play in another tab, and to turn farming off before looking at
    the game in this one.

  The next task enters the game from there. Two cases leave the tab as it is instead: a
  cycle the player turned off, for them to look at it, and the game's bot check, for them
  to solve it.

- **Reading the game** is a run, started by "Odśwież" in the Wojska tab
  (`POST /api/game/<world>/read`). It only opens pages; nothing is sent. In Druid's tab it
  enters the world through the game session the window has already (`game.php`), or else
  through the start page's link, `/page/play/<world>`, which starts one, and checks that
  the game greets the account's player. For each of the account's villages it reads the
  rally point (`screen=place`): the
  units at home, and the village's troop movements with their arrival times. A movement it
  hasn't seen before gets its own page read once (`screen=info_command`) for its units,
  departure and expected return. An attack on its way back keeps its command id, due home
  when the attack said it would be, so its page isn't opened again: that saves a page for
  every attack. Then it reads the attack reports of the "Nowe Raporty"
  folder only; others, such as Asystent Farmera's, are left alone. The folder lists reports
  newest first, so it pages through until it reaches a report it has read, and opens the
  new ones oldest first, so a read that stops halfway leaves no gaps. A report keeps the
  battle time (the game shows Polish time), the units
  and losses on both sides, the loot against what the army could carry, and whatever the
  scouts saw: the resources left, the building levels and the units away. An attack
  without a scout, or whose scouts died, has no spying; its report keeps that as unknown
  (`spy: null`), which is different from "Wyszpiegowane surowce: nie ma" (all zeros). A
  report another player forwarded ("Przesłane od"), on their own attack, is news about
  the village like any other: its buildings and what it held, as of its battle time. Only
  the statistics and Druid's own attacks leave it out, since the loot was theirs. The
  world's public settings (`interface.php`: speeds, and each unit's speed and carry) are
  fetched once. Druid pauses briefly before each page.
- **The game's bot check** ("Ochrona botowa"): every page is checked for it before it is
  read, as the game's own script (`BotProtect` in its `game.js`) shows it, from the
  page body's `data-bot-protect`. "pending" asks for it as a quest: "Ochrona botowa",
  marked "Nowe", in the quest list on the left, whose dialog has the check. Any other value
  ("forced", "throttled") blocks the game behind a box over the page. The script draws
  either only after the page loads, so the body's mark is what Druid looks for. Either way
  Druid stops, brings its tab to the front and waits, however long it takes, for the player
  to solve it there; for a quest the log says where it is. A quest solved in its dialog
  goes away without the page reloading, which Druid takes as solved. Druid never solves a
  check. To call the player:
  - the window's taskbar button flashes until they open it (`FlashWindowEx`, through
    PowerShell);
  - the activity log says what to do;
  - the header shows "Czeka na Ciebie";
  - the UI's tab title blinks "⚠ Ochrona botowa!";
  - a Windows notification, shown by the UI's tab (open, perhaps in the background) once
    the user has allowed it in Ustawienia → Powiadomienia. That section says whether the
    browser allows them, can send a test one, and asks again. After a block the browser
    answers without asking, so the section explains how to allow them in the site's
    settings and notices when that is done.

  The run then ends: the next "Odśwież" reads the game again, and the farming loop carries
  on 5 seconds after a solved check. If the player closes Druid's tab or window instead,
  the loop turns itself off. A login that has expired ends the run with a request to add
  the account again.

- **The farming plan** (the Farmienie tab, `GET /api/game/<world>/plan`) shows where Druid
  would send the units now, which is what the farming loop sends. There is no list of
  targets: every barbarian village on the map may be farmed, and so may the villages of
  players the user adds to the whitelist. A village is left out while its newest report
  shows defenders, a wall higher than level 5, or losses it can't explain. It is also
  left out for an hour after the game showed something unexpected when Druid tried to
  attack it (a new owner, a refusal). One kind of loss doesn't count: losses to a wall the
  report's scouts saw for the first time, or higher than before, in a village with no
  troops. The attack can't have been sized for that wall, so the village stays, and later
  attacks are sized to it.
  - **Players' villages** (`game/players.ts`): while the world is young, the game lets a
    player attack only players with at least a tenth of their points. The world's public
    settings page (`/page/settings`) says "Max stosunek ataku (atakujący:obrońca) 10:1 przez
    pierwsze 60 dni", and when the world started; on pl236 it holds until 24 January 2027,
    12:00, as the game said refusing an attack on a player of 36 points. Druid leaves out the
    villages of whitelisted players below that, by the points the map shows, and the
    whitelist shows them as out of range until then.
  - **Morale**: an attack on a player keeps only the morale's share of its strength (on
    pl236 "oparte na punktach i czasie"). Druid sizes attacks on a player's villages to the
    morale the game last showed against them on a confirmation page, from the last 3 days.
    Before that it uses the classic estimate from the points, 3 × theirs ÷ ours + 30% (at most
    100%), which gave 67% where the game showed 63%. An attack the game shows too weak for
    its morale doesn't hold its village back for an hour, so the next cycle plans it
    stronger: at 63%, 4 pikinierzy and 15 miecznicy instead of 2 and 3.
  - **The smallest attack on a player**: "Ograniczenie straszaków 1% punktów wioski" (the
    world's `fake_limit`). An attack on a player must take at least that share of the
    attacking village's points in population: from 539 points, one lekki (4) was refused,
    "Grupa atakująca musi się składać z co najmniej 5 mieszkańców". So the game doesn't round
    up, and Druid rounds to the nearest, which never asks less than the game. Raids on a
    player's village are padded up to it, like a relic attack (see Relic hunting), and a scout
    sent to one takes as many zwiadowcy as it needs (2 of population each: three for 5).
    Barbarian villages need none. The village's points come from the game's own data on the
    page Druid reads anyway.
  - **The estimate** of what a village holds starts from the last amount known: what a scout
    saw was left, or nothing after an army came back below capacity (it took everything,
    scout or not). To that it adds production since, from the tartak, cegielnia and huta
    żelaza levels (30 an hour at level 1, about 16% more a level, 5 without the building),
    up to what the spichlerz holds less what the schowek hides. Hauls since (full ones
    without a scout) are taken off. Raids only go where a scout has seen the buildings
    as they are now (see Scouting).
  - **News ages**: other players farm the same villages. The estimate is trusted as much as
    the chance nobody else has raided the village by the time the attack arrives, which
    halves every so many hours. Druid measures that from the reports. Whenever a report
    shows exactly what a village held, it is compared with what the earlier reports
    predicted (the village panel shows both). A village that held less than a third of
    the prediction had been raided. The half-life is the one that best explains which
    villages had been raided at which age. On pl236 it is about 1.6 hours: half the
    villages had been raided after two or three hours, and four in five after six.
    (Fitting the share of the prediction found, as before, gave 4.4 hours, far too slow.)
    Until there are three comparisons, it halves every 6 hours. What isn't trusted is made
    up with what a first attack typically brings: expected = estimate × trust + first-visit
    haul × (1 − trust). So stale news, and a long trip, which makes the news old by the
    time the attack arrives, tend towards a village never visited, not towards nothing.
  - **Attacks on their way** count as news once they get there: each takes what the
    village is expected to hold then (after the discount), up to what it carries, and the
    village starts again from what is left, its news as old as that moment. So another
    attack goes to the same village only where the first can't carry everything expected,
    or once enough has grown back (`expectationAt` in `game/estimate.ts`). An attack that
    would get there before one on its way counts only on what that one would leave, since
    it would carry the rest anyway. Before, the cavalry overtook the infantry on 59 of 436
    raids, and the overtaken raids brought back 1 231 of the 6 077 expected. Replaying the
    73 cycles that planned such raids, their real worth (what they added, not what they
    would find) went from 6 808 to 11 420 with about the same carry sent: the cavalry went
    to other villages instead. The ranking shows how much attacks on their way will take.
  - **Ranking**: units farm in two groups that never mix, slow (pikinierzy, topornicy,
    miecznicy) and fast (konnica and the rycerz). For each group, a village scores its
    expected loot ÷ (hours there and back + an extra hour, a setting), so a very close
    village doesn't win by distance alone. Villages below the minimum haul are left for
    later; once the close ones are dry, farther ones come out on top.
  - **Attacks** are made from the units at home, group by group: the slow group takes the
    best-scoring villages it can, one after another, and then the fast group takes the
    best of the rest. On score alone the fast group would win the close villages, since
    the same trip takes it half the time, and leave the slow one the far ones. Picking first,
    the infantry takes the close villages and the cavalry goes farther, where distance
    costs it least. Both groups get used up either way, so about the same villages are
    farmed. The infantry, the village's defence, is back sooner, though: replaying a real
    cycle, its longest trip went from 4 h 24 min to 3 h 17 min, and the cavalry's from
    1 h 53 min to 2 h.
  - **Sizing**: an attack gets units for exactly what the village is expected to hold,
    filled pikinierzy and konnica first (slower units last, since an attack moves at its
    slowest unit's pace).
  - **Scouting** (the user's design, 2026-12-02): scouts never go with raids. Each goes
    alone, and their only job is to keep the targets' buildings up to date. A village's
    points come from its buildings alone (the game's points table, checked on 83 scouted
    villages, gives the map's points exactly), so the same points mean the same buildings.
    A target gets a scout when its points on the map differ from its points when a scout
    last saw its buildings (a building added, or knocked down by rams), or when no scout
    has seen it. Until that scout's report is read, no raid goes there: any change could be
    a wall, and how many points it was isn't used to guess (the user's choice). Raids follow
    the scouts, never the other way round: scouts go to the nearest targets first,
    whatever raids would do. Every scout at home within the user's limit goes, one to a
    barbarian village, and to a player's as many as an attack on a player needs; a target
    a scout is on its way to gets no second one.
    - **Where**: as far as the farthest village farmed regularly (raided at least twice in
      the last day), or the nearest target before any is, and 1 square beyond (a setting).
      The farmed villages themselves are included. As raids reach farther, so does
      scouting.
    - **What it costs**: on 1 Dec, the 66 barbarian villages within that area changed
      points 90 times, about 89 scout trips and 181 scout-hours a day; scouts riding with
      raids took about 140 that day. Only 3% of raids came back full, the only case where a
      riding scout told anything about resources (a median of 93 left).
    - **What it can't catch**: the game publishes the map hourly, and a scout then takes an
      hour or so to get there. A raid already on its way when a wall is finished still
      meets it, as at 491|535 on 1 Dec, where the +8 points showed in the map an hour
      after the raid left.
    - It replaced frontier duty (lone scouts to villages without news for a day, up to a
      set number at a time), scouts riding with raids, first raids on villages never seen,
      and the walls assumed where no scout had looked.
  - **Units that can't go alone**: a group's units left at home that couldn't attack by
    themselves go along with that group's attacks, wherever those still win without
    losses. Pikinierzy without miecznicy are the usual case: alone, it would take 76 of
    them to beat even an empty village. So the mix in an attack follows what is home, and
    back home together, those units can go out again. More units aren't always safer: each
    kind loses its share, so 28 pikinierzy with 15 miecznicy lose one at the worst luck,
    where 15 with 15 lose none. Once the other miecznicy go along, all 28 can, so units keep
    joining, round after round, until none more can.
  - **No losses**: every attack is then made strong enough to win without losses at the
    worst luck, −25%, adding the group's strongest units and dropping carriers it no
    longer needs. The rules come from the game itself (`game/battle.ts`), measured in its
    battle simulator and checked against its pages: a village without troops defends with
    20, 97, 194, 272, 340 and 402 for walls 0 to 5 (the wall page shows 97 and 194); an
    attack's strength is its units' attack × (1 + luck), halved for troops from a village
    outside every church's range (the church page lists the villages in range, and Druid
    reads it each time); the winner loses round(count × (defence ÷ strength)^1.5) of each
    unit; scouts don't fight; the night bonus doubles troops, not the wall's defence. So
    one lekki is safe against no wall, wall 1 takes four, wall 2 thirty-two. Villages with
    a wall above 5, whose defence isn't known, are left out.
  - **Units that may farm**: in the Wojska tab's "Na farmienie" column the user sets, for
    each unit of each village, how many may be out farming at once. Every unit farming can
    use has a row, owned yet or not; szlachcic and the siege engines aren't used. Each has
    a slider, switched between a percent of all the village has, at home and out (so it
    grows with the army; 100% is all of them, the default), and a number of units. The
    rycerz, one of a kind, has a checkbox. The plan uses what is at home within the limit,
    counting the units still out on attacks Druid sent
    (`PUT /api/game/<world>/villages/<id>/limits`, e.g. `{"spear": {"percent": 50},
"light": 10, "knight": 0}`; a percent rounds to the nearest unit).
  - **Relic hunting** ("Szukaj reliktów", a setting for worlds with relics, `game/relics.ts`):
    only a battle in which at least 5% of the village's population fought can find a relic.
    The chance grows through the day and starts over after the first find and at midnight,
    and a player finds at most 2 a day (the game's rules, `screen=relic_system&mode=help`).
    Druid's raids are far smaller: a lekki is 4 of population, the village about 750. While
    fewer than 2 are found today and no attack that big is on its way, one attack is made big
    enough: units are added until it holds 5% of the village's population as the game counts
    it now (buildings and troops, `pop` in every page's data), pikinierzy first, or the
    rycerz (10) and then lekkich.
    - **Where it goes**: it is tried on each group's five best villages and five richest,
      planned before the other raids, which go with the units it leaves. The plan whose
      raids bring the most for the time they are away wins (the sum of their scores). So the
      big attack goes where there is much to carry, close by, and the group it costs least.
    - **Gathering**: in steady farming units come home a few at a time, and none could be
      made in 6 replayed cycles. So while no group can make one with the units at home,
      Druid keeps that many of one group home as they come back, the group (and mix) that
      will have them all soonest. Only units the user lets farm count, at home or out: with
      the infantry's limits at nothing, only the cavalry gathers, and if no group can ever
      reach the population, the plan says so and farming goes on as usual. Gathering 10
      lekkich, or the rycerz and 7, took 8 to 16 minutes in the replayed cycles; the rycerz
      alone could keep them waiting for hours.
    - **Counting**: each cycle reads the treasury (`screen=relic_system`), which lists every
      relic with when it was got and who found it. Relics the player found that day count;
      those taken with a conquered village, which wait there for a day, don't. Once 2 are
      found it isn't read again until midnight. The world's settings say whether it has
      relics (`relics` or `relics_new`), and each unit's population.
    - **Tries**: the treasury gives a relic's time to the second, and one found in a battle
      has the battle's time (its report has the milliseconds too), which ties it to the
      report on one of the account's attacks. Its tries are the account's battles with a
      chance from midnight, or from the day's first find, up to it, itself included:
      Druid's attacks and the player's own whose army was at least 5% of the village's
      population as Druid last read it before the battle (the `populations` table keeps
      each village's population whenever it changes). The player's relics are kept for good
      (`relic_finds`), as making one of three uses others up. A relic none of the attacks
      found (made of three, found in defence, whose reports Druid doesn't read, or taken
      with a village) is left out and doesn't start the count over. Battles from before
      Druid first read the village's population can't be told, and leave the count
      unknown. The plan says today's tries so far; the Skuteczność tab lists the finds.
  - Only the first of an account's villages is planned from for now.
- **The farming loop** (`automation/farm-loop.ts`, switched above the tabs through
  `PUT /api/game/<world>/farming`) is off until the user turns it on, and off again every
  time Druid starts (the user's choice, 2026-12-01). On means for real; the API also takes a
  dry run (`"mode": "dry"`), which the tests use. Each cycle is a run
  (`automation/farm-cycle.ts`): it reads the game as "Odśwież" does, plans, and takes each
  planned attack to the game's confirmation page the way a player would: the rally point
  opened with the target (`screen=place&target=<id>`), the units typed in, "Napad". There
  it checks what the game shows: the right target, still barbarian or a whitelisted
  player's, the same units, and still strong enough at the game's own "Siła w walce" and
  morale. A dry run leaves the page there; a real one presses "Wyślij atak" and finds the
  attack among the rally point's movements. Every attack, whatever became of it, is
  recorded, and gets the report of its battle once that is read.
  - **When**: the next cycle is when troops come back (with any that follow within two
    minutes), or sooner if a village the plan knows will hold enough for the units left at
    home; an hour later at the latest, and never sooner than a minute. A scout doesn't wake
    the loop when it leaves (it goes with the cycle); its homecoming does. A dry run counts the
    units it tried as out until they would have been back. A cycle waits for any other
    task, and the user's mode change applies from the next attack on.
  - **Turning off**: the loop starts no cycle, and one in progress stops before its next
    attack, never in the middle of one, and leaves Druid's tab on the game. Meanwhile the
    player can look at the game there; turned on again, a cycle starts at once and reads
    the game first.
  - **Stopping**: Stop during a cycle also turns farming off. A cycle that needs the user
    (a closed tab instead of a solved bot check, an expired login) turns it off at once,
    three failed cycles in a row too; the switch says why. Druid starting turns off every
    loop that was on. The one exception is development: when tsx watch restarts the server
    after a change to the code (the same watcher started it, `state/dev-session.json`), a
    loop that was on picks up again 30 seconds later.
- **Looking back at decisions.** Each farming cycle leaves these in its run folder
  (`data/runs/<run-id>/`). They are logs for debugging and improving the algorithm, so the
  UI doesn't show them:
  - `farm.json`: everything its decisions rested on and how they went. That is the
    settings and the world's unit data; the units at home, the limits, the units out
    farming and what the plan could use; the village's movements, the whitelist and the
    villages left out. For attacks on players, it holds the morale against each, those out
    of range, and the smallest attack. Then the model: the half-life with every report it
    was measured on, the first-visit haul, the usual buildings. For every village with
    reports it holds the last known amount, buildings (and whether they are up to date),
    production, attacks on their way, and the estimate and its discount at that moment. It also holds the planned
    attacks with why they are that size (the defence beaten, the share of strength kept
    with the morale, the strength at the worst luck, the losses that gives), the rankings,
    the excluded villages and scouting. Each attempt has the game's own figures: owner,
    trip time (to compare with Druid's), morale and strength.
    Last come the next cycle and why, and any error.
  - `events.jsonl`, the lines of the Aktywność tab; and `pages/*.html`, the game's page
    wherever an attempt failed or the cycle broke off.

  The `attempts` table of `data/game/<world>.sqlite` keeps every attempt for good, with
  what its report brought back next to what was expected, for checking the estimates over
  time.

- **How well it farms** (the Skuteczność tab, `GET /api/game/<world>/stats`,
  `game/farm-stats.ts`): a column per day, by Polish days as the game counts them, for the
  last 30 days. All three charts have a table view.
  - **Looted resources**: the loot in each day's reports, Druid's attacks apart from the
    player's own.
  - **Army use**: how much of the time the units the loop may use were out on its
    attacks rather than at home. Each unit counts by what it carries, from when an attack
    left until it came back. This counts only while the loop was sending. At the end of
    each sending cycle the loop records what it could farm with, at home or out (the
    `farm_samples` table). Turning it off, a cycle that turns it off and closing Druid each
    record that it stopped. Two records more than 75 minutes apart mean it
    wasn't running in between.
  - **Loot fill**: how much Druid's attacks brought back, against what they could carry.
  - **Relics found**: each relic the account's attacks found over those days, and on which
    try (see Relic hunting).

- **Runs.** `RunController` runs one task at a time. A task has a title and a job. The job
  reports named steps and log lines, and throws a `UserFacingError` to tell the user in
  their terms what went wrong. Stop closes the task's browser tab (the login window, or
  Druid's tab of the game's window), which ends the run at once. Runs keep no Playwright
  trace, because a trace would record session cookies and anything typed while logging in.
- **Live view.** Every step is an event. Events stream to the UI over Server-Sent Events
  (`/api/events`) and are written to the run's `events.jsonl`.
- **Translations.** The server never sends finished sentences. Events, errors and API
  responses carry messages (`{ key, params }`), which the UI translates. Zod error messages
  are translation keys too. The console window uses the same files. To add a text, add it to
  `pl.json`; `t()` only accepts keys that exist, and a text that depends on a number uses
  plural forms (`one`, `few`, `many`, `other`). To add a language, add `locales/<code>.json`
  with the same keys and list it in `packages/shared/src/i18n/index.ts`. A test checks that
  it has every text with the same placeholders, and the language picker appears in the
  settings once there are two languages.
- **Data** lives in `%LOCALAPPDATA%\Druid` for the packaged app (`DRUID_HOME` overrides it):

  ```
  config/settings.json        settings from the UI
  data/accounts.json          accounts, their worlds and the name of their profile
  data/profiles/<uuid>/       each account's browser profile, with its login: treat it
                              like a password
  data/worlds/<world>.sqlite  the world's map and the history of its villages
  data/icons/<name>.webp      the game's icons (units, and the sprite with the
                              resources), downloaded once
  data/game/<world>.sqlite    what Druid read in the game (troops, troop movements, reports),
                              the players whitelisted for farming, the farming limits, the
                              loops' modes, every attack of the farming loop and what it
                              could farm with over time
  data/runs/<run-id>/         events.jsonl, screenshots/final.png, and for a farming cycle
                              farm.json and pages/
  ```

  The map is public; the game file holds the accounts' own data, which is why the two are
  kept apart.

## Automating more of the site

1. Put selectors and page logic in `packages/server/src/automation/plemiona.ts` (the start
   page) or `game-pages.ts` (the game's pages). Save a copy of each real game page you rely
   on in `packages/server/test/fixtures/game`, with the player's name and the page tokens
   replaced, and test the reader on it. Mirror the pages in `test/fake-plemiona.ts` and
   `test/fake-game.ts` for the integration tests to drive.
2. Write the task next to `add-account.ts`, `read-game.ts` and `farm-cycle.ts`: a title,
   plus a job made of steps. A task in the game runs inside `withGame`
   (`game-session.ts`), which works in Druid's tab of the account's window and stops at the
   game's bot check; its `GamePages` opens pages (`open`) and presses buttons that lead to
   another page (`submit`).
3. Add the route that starts it in `packages/server/src/api/routes.ts` and the UI that
   calls it. Add the texts to `pl.json`.

## Packaging

`pnpm package` produces:

```
dist/Druid/
  Druid.exe    Node.js runtime with the launcher embedded (a single executable application)
  app/         the bundled server, the built UI and Playwright
  README.txt   instructions for users, in Polish
```

The version is package.json's, or `DRUID_VERSION` where set, as CI does for each build
(`0.1.0-build.42`). It names the zip, and the app and the exe's file details report it;
Windows' four-number version gets the build's number last (`0.1.0.42`).

Users unzip the folder and start `Druid.exe`. It opens the UI in their default browser, and
closing its console window stops it. Starting it again just reopens the UI of the copy that
is already running.

`Druid.exe` is not signed, so Windows SmartScreen warns the first time it starts; sign it
before distributing it beyond the team. Its icon is `assets/druid.ico`.

Druid's picture is `assets/druid.png`. `pnpm icons` makes the icons from it, with Edge
doing the resizing: the exe's (`assets/druid.ico`, 16 to 256 px), the browser tab's
(`packages/ui/public/favicon.ico`), the UI header's (`druid-192.png` beside it), the
README's (`assets/druid-256.png`) and the resting page's, as data URLs in
`packages/server/src/automation/resting-icons.ts`. They are committed, so run it again only
when the picture changes.
