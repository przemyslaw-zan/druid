import {
  carryCapacity,
  SCOUT,
  UNIT_GROUPS,
  type Command,
  type GameAccount,
  type OwnVillage,
  type RunStatus,
  type UnitCounts,
  type UnitLimit,
  type UnitLimits,
  type World,
  type WorldConfig,
} from '@druid/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { api, errorText } from '../api';
import { useNow } from '../hooks/useNow';
import { useRun } from '../hooks/useRun';
import { useI18n } from '../i18n';
import { commandText, countdown, unitName, unitOrder, unitsAway, worldsOf } from '../lib/game';
import { ToneIcon } from './icons';
import { InfoTip } from './InfoTip';
import { RunResult } from './RunResult';
import { Button, Card } from './ui';
import { UnitIcon, Units } from './UnitIcon';
import { ResourceTotal } from './ResourceIcon';
import { UnitLimitControl } from './UnitLimitControl';
import { WorldTabs } from './WorldTabs';

/** What Druid read in the game: the units in the accounts' villages and their movements. */
export function GameCard({ status }: { status: RunStatus | null }) {
  const i18n = useI18n();
  const { t } = i18n;
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.getAccounts });
  const [chosen, setChosen] = useState<string | null>(null);

  let content;
  if (accounts.isPending) {
    content = <p className="text-sm text-ink-2">{t('game.loading')}</p>;
  } else if (accounts.isError) {
    content = (
      <p role="alert" className="text-sm text-critical-ink">
        {errorText(accounts.error, i18n)}
      </p>
    );
  } else {
    const worlds = worldsOf(accounts.data);
    const world = worlds.find((candidate) => candidate.id === chosen) ?? worlds[0];
    content = world ? (
      <div className="space-y-4">
        <WorldTabs worlds={worlds} current={world.id} onChoose={setChosen} />
        <WorldGame key={world.id} world={world} status={status} />
      </div>
    ) : (
      <p className="text-sm text-ink-2">{t('game.noAccounts')}</p>
    );
  }

  return (
    <Card title={t('game.title')} description={t('game.description')}>
      {content}
    </Card>
  );
}

function WorldGame({ world, status }: { world: World; status: RunStatus | null }) {
  const i18n = useI18n();
  const game = useQuery({ queryKey: ['game', world.id], queryFn: () => api.getGame(world.id) });

  if (game.isPending) return <p className="text-sm text-ink-2">{i18n.t('game.loading')}</p>;
  if (game.isError) {
    return (
      <p role="alert" className="text-sm text-critical-ink">
        {errorText(game.error, i18n)}
      </p>
    );
  }
  return (
    <div className="space-y-6">
      {game.data.accounts.map((account) => (
        <AccountGame
          key={account.username}
          account={account}
          world={world}
          config={game.data.config}
          status={status}
        />
      ))}
    </div>
  );
}

function AccountGame({
  account,
  world,
  config,
  status,
}: {
  account: GameAccount;
  world: World;
  config: WorldConfig | null;
  status: RunStatus | null;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const headingId = useId();
  const read = useRun(() => api.readGame(world.id, account.username), status);
  const order = unitOrder(config);

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id={headingId} className="font-medium break-all">
            {account.username} · {world.name}
          </h3>
          <p className="text-xs text-ink-2">
            {account.readAt
              ? t('game.readAt', { time: i18n.formatDateTime(account.readAt) })
              : t('game.neverRead')}
          </p>
        </div>
        <Button
          variant="primary"
          disabled={read.waiting || read.busy}
          onClick={read.start}
          aria-label={t('game.refreshLabel', { username: account.username, world: world.name })}
        >
          {t('game.refresh')}
        </Button>
      </div>
      {read.waiting && (
        <p role="status" className="flex items-center gap-2 text-sm">
          <ToneIcon tone="running" />
          {t('game.reading')}
        </p>
      )}
      {read.busy && <p className="text-xs text-ink-2">{t('game.busy')}</p>}
      <RunResult
        finished={read.finished}
        completed={t('game.readDone')}
        stopped={t('game.readStopped')}
        failed={t('game.readFailed')}
      />
      {read.error && (
        <p role="alert" className="text-sm text-critical-ink">
          {errorText(read.error, i18n)}
        </p>
      )}

      {account.villages.map((own) => (
        <VillageUnits
          key={own.village.id}
          world={world.id}
          own={own}
          away={unitsAway(account.commands, own.village.id)}
          limits={account.limits[String(own.village.id)] ?? {}}
          order={order}
          everyUnit={config !== null}
        />
      ))}
      {account.readAt && <Commands commands={account.commands} config={config} order={order} />}
    </section>
  );
}

/** The units that farming may use: both groups and the scouts. */
const FARMING_UNITS = new Set([...UNIT_GROUPS.slow, ...UNIT_GROUPS.fast, SCOUT]);

/**
 * The units of a village farming may use, owned or not yet: at home, out on its troop
 * movements, and how many of each may be out farming at once. Szlachcic and the siege
 * engines aren't used.
 */
function VillageUnits({
  world,
  own,
  away,
  limits,
  order,
  everyUnit,
}: {
  world: string;
  own: OwnVillage;
  away: UnitCounts;
  limits: UnitLimits;
  order: string[];
  /** The world's units are known: show all of them, not only those the village has. */
  everyUnit: boolean;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (changed: UnitLimits) => api.setUnitLimits(world, own.village.id, changed),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['game', world] }),
    // One at a time, in order: each sends all the village's limits.
    scope: { id: `limits-${world}-${own.village.id}` },
  });
  // The limits as last changed here: a second change right after a first builds on it, not
  // on the saved limits from before the first.
  const latest = useRef(limits);
  useEffect(() => {
    if (!save.isPending) latest.current = limits;
  }, [limits, save.isPending]);
  const { name, x, y } = own.village;
  const label = `${name} (${t('map.coordinatesText', { x: String(x), y: String(y) })})`;
  const owned = (id: string) => (own.home[id] ?? 0) + (away[id] ?? 0);
  const units = order.filter((id) => FARMING_UNITS.has(id) && (everyUnit || owned(id) > 0));
  const setLimit = (unit: string, limit: UnitLimit | undefined) => {
    const others = Object.fromEntries(Object.entries(latest.current).filter(([id]) => id !== unit));
    latest.current = limit === undefined ? others : { ...others, [unit]: limit };
    save.mutate(latest.current);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1">
        <h4 className="text-sm font-semibold">{label}</h4>
        <InfoTip topic={t('game.farming')}>{t('game.limitsHint')}</InfoTip>
      </div>
      {units.length === 0 ? (
        <p className="text-sm text-ink-2">{t('game.noUnits')}</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] max-w-3xl text-left text-sm">
              <caption className="sr-only">{t('game.unitsLabel', { village: label })}</caption>
              <thead className="text-xs text-ink-2">
                <tr>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    {t('game.unit')}
                  </th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">
                    {t('game.atHome')}
                  </th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">
                    {t('game.away')}
                  </th>
                  <th scope="col" className="py-1 pl-3 text-right font-medium">
                    {t('game.farming')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {units.map((id) => (
                  <tr key={id}>
                    <th scope="row" className="py-1 pr-3 font-normal">
                      <span className="inline-flex items-center gap-2">
                        <UnitIcon unit={id} decorative />
                        {unitName(id, t)}
                      </span>
                    </th>
                    <td className="py-1 pr-3 text-right tabular-nums">
                      {i18n.formatNumber(own.home[id] ?? 0)}
                    </td>
                    <td className="py-1 pr-3 text-right tabular-nums">
                      {i18n.formatNumber(away[id] ?? 0)}
                    </td>
                    <td className="py-1 pl-3">
                      <div className="flex justify-end">
                        <UnitLimitControl
                          unit={id}
                          owned={owned(id)}
                          limit={limits[id]}
                          onChange={(limit) => setLimit(id, limit)}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {save.isError && (
            <p role="alert" className="text-sm text-critical-ink">
              {t('game.limitSaveFailed')} {errorText(save.error, i18n)}
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** The troop movements, soonest first, counting down to when each gets there. */
function Commands({
  commands,
  config,
  order,
}: {
  commands: Command[];
  config: WorldConfig | null;
  order: string[];
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const now = useNow();

  return (
    <div className="space-y-2">
      <h4 className="text-sm font-semibold">{t('game.commands')}</h4>
      {commands.length === 0 ? (
        <p className="text-sm text-ink-2">{t('game.noCommands')}</p>
      ) : (
        // On a narrow screen the table scrolls sideways rather than squeezing its columns;
        // when the troops get there comes first, so it stays in view.
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <caption className="sr-only">{t('game.commandsLabel')}</caption>
            <thead className="text-xs text-ink-2">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t('game.command')}
                </th>
                <th scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
                  {t('game.arrives')}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t('game.units')}
                </th>
                {config && (
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t('game.carry')}
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {commands.map((command) => {
                const left = Date.parse(command.arrivesAt) - now;
                return (
                  <tr key={command.id} className="align-top">
                    <td className="px-3 py-1.5">{commandText(command, t)}</td>
                    <td className="px-3 py-1.5 whitespace-nowrap tabular-nums">
                      {i18n.formatTime(command.arrivesAt)}
                      <span className="block text-xs text-ink-2">
                        {left > 0
                          ? t('game.countdown', { time: countdown(left) })
                          : t('game.passed')}
                      </span>
                    </td>
                    <td className="px-3 py-1.5">
                      <Units units={command.units} order={order} />
                    </td>
                    {config && (
                      <td className="px-3 py-1.5 text-right tabular-nums">
                        <ResourceTotal>
                          {i18n.formatNumber(carryCapacity(command.units, config))}
                        </ResourceTotal>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
