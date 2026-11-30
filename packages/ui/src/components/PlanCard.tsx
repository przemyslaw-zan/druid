import {
  GROUPS,
  type Translator,
  type FarmPlan,
  type GamePlan,
  type PlannedAttack,
  type RankedVillage,
  type OutOfRange,
  type RelicPlan,
  type UnitGroup,
  type World,
} from '@druid/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, errorText } from '../api';
import { useI18n } from '../i18n';
import { durationText, unitList, unitOrder, villageText, worldsOf } from '../lib/game';
import { FarmingPanel } from './FarmingPanel';
import { Button, Card, TextField } from './ui';
import { Units } from './UnitIcon';
import { InfoTip } from './InfoTip';
import { ResourceTotal } from './ResourceIcon';
import { WorldTabs } from './WorldTabs';

/**
 * Where Druid would send the account's units now: the next attacks from the units at home,
 * and the best villages for each unit group. Nothing is sent from it yet.
 */
export function PlanCard() {
  const i18n = useI18n();
  const { t } = i18n;
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.getAccounts });
  const [chosen, setChosen] = useState<string | null>(null);

  let content;
  if (accounts.isPending) {
    content = <p className="text-sm text-ink-2">{t('plan.loading')}</p>;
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
        <WorldPlan key={world.id} world={world} />
      </div>
    ) : (
      <p className="text-sm text-ink-2">{t('plan.noAccounts')}</p>
    );
  }

  return (
    <Card title={t('plan.title')} description={t('plan.description')}>
      {content}
    </Card>
  );
}

function WorldPlan({ world }: { world: World }) {
  const i18n = useI18n();
  const { t } = i18n;
  // Estimates change with time, so the plan is fetched again every minute; the loop's
  // status more often, as it waits for its next cycle.
  const plan = useQuery({
    queryKey: ['game', world.id, 'plan'],
    queryFn: () => api.getPlan(world.id),
    refetchInterval: 60_000,
  });
  const farming = useQuery({
    queryKey: ['game', world.id, 'farming'],
    queryFn: () => api.getFarming(world.id),
    refetchInterval: 15_000,
  });

  if (plan.isPending) return <p className="text-sm text-ink-2">{t('plan.loading')}</p>;
  if (plan.isError) {
    return (
      <p role="alert" className="text-sm text-critical-ink">
        {errorText(plan.error, i18n)}
      </p>
    );
  }
  const several = plan.data.accounts.length > 1;
  return (
    <div className="space-y-6">
      {plan.data.accounts.map(({ username, plan: farm }) => {
        const loop = farming.data?.accounts.find((account) => account.username === username);
        return (
          <section key={username} className="space-y-5">
            {several && <h3 className="font-medium break-all">{username}</h3>}
            {loop && <FarmingPanel world={world} farming={loop} />}
            {farming.isError && (
              <p role="alert" className="text-sm text-critical-ink">
                {errorText(farming.error, i18n)}
              </p>
            )}
            {farm ? (
              <AccountPlan plan={farm} />
            ) : (
              <p className="text-sm text-ink-2">{t('plan.notRead')}</p>
            )}
          </section>
        );
      })}
      <Whitelist
        world={world.id}
        whitelist={plan.data.whitelist}
        outOfRange={plan.data.accounts.flatMap((account) => account.plan?.outOfRange ?? [])}
      />
    </div>
  );
}

function AccountPlan({ plan }: { plan: FarmPlan }) {
  const i18n = useI18n();
  const { t } = i18n;
  const order = unitOrder(null);
  const [group, setGroup] = useState<UnitGroup>('fast');
  const home = unitList(plan.home, order, t);

  return (
    <>
      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <h4 className="text-sm font-semibold">{t('plan.attacks')}</h4>
          <InfoTip topic={t('plan.attacks')}>{t('plan.safety')}</InfoTip>
        </div>
        <p className="text-xs text-ink-2">
          {home
            ? t('plan.fromHome', { village: villageText(plan.village, t), units: home })
            : t('plan.nothingHome', { village: villageText(plan.village, t) })}{' '}
          {t(plan.faith ? 'plan.faith' : 'plan.noFaith')}
        </p>
        {plan.attacks.length > 0 ? (
          <Attacks attacks={plan.attacks} />
        ) : (
          home && <p className="text-sm text-ink-2">{t('plan.noAttacks')}</p>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <h4 className="text-sm font-semibold">{t('plan.ranking')}</h4>
            <InfoTip topic={t('plan.ranking')}>
              <span className="block">{t('plan.scoreHint', { hours: plan.model.extraHours })}</span>
              <span className="block">
                {plan.model.comparisons > 0
                  ? t('plan.halfLife', {
                      hours: plan.model.halfLifeHours,
                      count: plan.model.comparisons,
                    })
                  : t('plan.halfLifeDefault', { hours: plan.model.halfLifeHours })}{' '}
                {plan.model.firstVisits > 0
                  ? t('plan.firstVisits', {
                      haul: plan.model.firstVisitHaul,
                      count: plan.model.firstVisits,
                    })
                  : t('plan.firstVisitsDefault', { haul: plan.model.firstVisitHaul })}
              </span>
              <span className="block">
                {t(plan.frontier.farmed > 0 ? 'plan.frontier' : 'plan.frontierStart', {
                  reach: t('map.squares', { count: plan.frontier.reach }),
                  farmed: t('map.squares', { count: plan.frontier.farmed }),
                  villages: plan.frontier.villages,
                  due: plan.frontier.due,
                  out: plan.frontier.scoutsOut,
                })}{' '}
                {t('plan.unscoutedWall', {
                  barbarian: plan.model.unscoutedWall.barbarian,
                  players: plan.model.unscoutedWall.players,
                })}
              </span>
            </InfoTip>
          </div>
          <div role="group" aria-label={t('plan.groups')} className="flex gap-1">
            {GROUPS.map((candidate) => (
              <Button
                key={candidate}
                size="small"
                aria-pressed={candidate === group}
                variant={candidate === group ? 'primary' : 'secondary'}
                onClick={() => setGroup(candidate)}
              >
                {t(`plan.${candidate}`)}
              </Button>
            ))}
          </div>
        </div>
        <Ranking villages={plan.ranking[group]} group={group} />
      </div>

      <div className="space-y-1 text-xs text-ink-2 empty:hidden">
        {plan.relics && <p>{relicsText(plan.relics, plan.attacks, i18n)}</p>}
        {plan.dry > 0 && <p>{t('plan.dry', { count: plan.dry })}</p>}
      </div>

      {plan.excluded.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-ink-2">
            {t('plan.excluded', { count: plan.excluded.length })}
          </summary>
          <ul className="mt-2 space-y-1">
            {plan.excluded.map((excluded) => (
              <li key={excluded.village.id}>
                {villageText(excluded.village, t)}:{' '}
                {t(`plan.reason.${excluded.reason}`, {
                  date: i18n.formatDateTime(excluded.reportAt),
                })}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function Attacks({ attacks }: { attacks: PlannedAttack[] }) {
  const i18n = useI18n();
  const { t } = i18n;
  const order = unitOrder(null);
  return (
    <div className="overflow-x-auto rounded-md border border-line">
      <table className="w-full min-w-[34rem] text-left text-sm">
        <caption className="sr-only">{t('plan.attacksLabel')}</caption>
        <thead className="text-xs text-ink-2">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {t('plan.village')}
            </th>
            <th scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
              {t('plan.arrives')}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t('plan.units')}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t('plan.expected')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {attacks.map((attack) => (
            <tr key={attack.village.id} className="align-top">
              <td className="px-3 py-1.5">
                {villageText(attack.village, t)}
                <span className="block text-xs text-ink-2">
                  {attack.kind === 'scout' ? (
                    <>
                      {t('plan.scouting')}
                      {attack.firstVisit && <> · {t('plan.neverSeen')}</>}
                    </>
                  ) : (
                    <>
                      {t(`plan.${attack.group}`)}
                      {attack.firstVisit && <> · {t('plan.firstVisit')}</>}
                      {attack.wall > 0 && <> · {wallText(attack.wall, attack.buildingsKnown, t)}</>}
                      {attack.relic && <> · {t('plan.relic')}</>}
                    </>
                  )}
                </span>
              </td>
              <td className="px-3 py-1.5 whitespace-nowrap tabular-nums">
                {i18n.formatTime(attack.arrivesAt)}
              </td>
              <td className="px-3 py-1.5">
                <Units units={attack.units} order={order} />
              </td>
              <td className="px-3 py-1.5 text-right whitespace-nowrap tabular-nums">
                {attack.kind === 'scout' ? (
                  t('plan.noLoot')
                ) : (
                  <ResourceTotal>
                    {t('village.lootCarried', {
                      carried: attack.expected,
                      capacity: attack.capacity,
                    })}
                  </ResourceTotal>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Ranking({ villages, group }: { villages: RankedVillage[]; group: UnitGroup }) {
  const i18n = useI18n();
  const { t } = i18n;
  if (villages.length === 0) return <p className="text-sm text-ink-2">{t('plan.noVillages')}</p>;
  return (
    <div className="max-h-96 overflow-auto rounded-md border border-line">
      <table className="w-full min-w-[34rem] text-left text-sm">
        <caption className="sr-only">
          {t('plan.rankingLabel', { group: t(`plan.${group}`) })}
        </caption>
        <thead className="sticky top-0 bg-surface text-xs text-ink-2">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {t('plan.village')}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t('plan.expected')}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t('plan.away')}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t('plan.score')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {villages.map((ranked) => (
            <tr key={ranked.village.id} className="align-top">
              <td className="px-3 py-1.5">
                {villageText(ranked.village, t)}
                <span className="block text-xs text-ink-2">
                  {t('map.squares', { count: ranked.distance })}
                  {ranked.playerId > 0 && <> · {t('plan.player')}</>}
                  {ranked.wall > 0 && <> · {wallText(ranked.wall, ranked.buildingsKnown, t)}</>}
                </span>
              </td>
              <td className="px-3 py-1.5 text-right tabular-nums">
                <ResourceTotal>{i18n.formatNumber(ranked.expected)}</ResourceTotal>
                <span className="block text-xs whitespace-nowrap text-ink-2">
                  {ranked.estimate === null || ranked.confidence === null
                    ? t(ranked.firstVisit ? 'plan.firstVisit' : 'plan.noEstimate')
                    : t('plan.discounted', {
                        estimate: ranked.estimate,
                        percent: Math.round(ranked.confidence * 100),
                      })}
                  {ranked.claimed > 0 && <> · {t('plan.claimed', { claimed: ranked.claimed })}</>}
                </span>
              </td>
              <td className="px-3 py-1.5 text-right whitespace-nowrap tabular-nums">
                {durationText(ranked.hoursAway, t)}
              </td>
              <td className="px-3 py-1.5 text-right tabular-nums">
                <ResourceTotal>{i18n.formatNumber(Math.round(ranked.score))}</ResourceTotal>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Where relic hunting stands today. */
function relicsText(relics: RelicPlan, attacks: PlannedAttack[], i18n: Translator): string {
  const { t } = i18n;
  const { found, limit, needed, population, gathering } = relics;
  const params = { found, limit, needed, population };
  if (found >= limit) return t('plan.relicsDone', params);
  if (relics.onTheWay) return t('plan.relicsOnTheWay', params);
  if (attacks.some((attack) => attack.relic)) return t('plan.relics', params);
  if (!gathering) return t('plan.relicsOutOfReach', params);
  return t('plan.relicsGathering', {
    ...params,
    units: unitList(gathering.units, unitOrder(null), t),
    time: i18n.formatTime(gathering.at),
  });
}

/** "mur 1", or "mur 1 (zakładany)" where no scout has seen the buildings. */
function wallText(wall: number, seen: boolean, t: Translator['t']): string {
  return t(seen ? 'plan.wall' : 'plan.wallAssumed', { wall });
}

/** Players whose villages Druid may attack; only the user adds them. */
function Whitelist({
  world,
  whitelist,
  outOfRange,
}: {
  world: string;
  whitelist: GamePlan['whitelist'];
  outOfRange: OutOfRange[];
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['game', world] });
  const add = useMutation({
    mutationFn: (player: string) => api.addToWhitelist(world, player),
    onSuccess: () => {
      setName('');
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (playerId: number) => api.removeFromWhitelist(world, playerId),
    onSuccess: () => void refresh(),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) add.mutate(name.trim());
  };

  return (
    <div className="space-y-2 border-t border-line pt-4">
      <div className="flex items-center gap-1">
        <h4 className="text-sm font-semibold">{t('plan.whitelist')}</h4>
        <InfoTip topic={t('plan.whitelist')}>{t('plan.whitelistHint')}</InfoTip>
      </div>
      {whitelist.length > 0 ? (
        <ul className="divide-y divide-line text-sm">
          {whitelist.map((player) => (
            <li key={player.id} className="flex items-center justify-between gap-2 py-1.5">
              <span className="break-all">
                {player.name}
                {player.points !== null && (
                  <span className="text-ink-2">
                    {' '}
                    · {t('plan.playerPoints', { points: player.points })}
                  </span>
                )}
                {(() => {
                  const barred = outOfRange.find((entry) => entry.playerId === player.id);
                  return (
                    barred && (
                      <span className="block text-xs text-ink-2">
                        {barred.until
                          ? t('plan.outOfRange', {
                              ratio: barred.ratio,
                              date: i18n.formatDateTime(barred.until),
                            })
                          : t('plan.outOfRangeNoDate', { ratio: barred.ratio })}
                      </span>
                    )
                  );
                })()}
              </span>
              <Button
                size="small"
                onClick={() => remove.mutate(player.id)}
                disabled={remove.isPending}
                aria-label={t('plan.removePlayer', { player: player.name })}
              >
                {t('plan.remove')}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-2">{t('plan.whitelistEmpty')}</p>
      )}
      <form onSubmit={submit} noValidate className="flex items-end gap-2">
        <div className="w-56">
          <TextField
            label={t('plan.playerName')}
            value={name}
            onChange={(event) => setName(event.target.value)}
            error={add.isError ? errorText(add.error, i18n) : undefined}
          />
        </div>
        <Button type="submit" disabled={add.isPending} className={add.isError ? 'mb-5' : undefined}>
          {t('plan.add')}
        </Button>
      </form>
      {remove.isError && (
        <p role="alert" className="text-sm text-critical-ink">
          {errorText(remove.error, i18n)}
        </p>
      )}
    </div>
  );
}
