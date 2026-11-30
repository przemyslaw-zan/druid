import { DEFAULT_LANGUAGE } from '@druid/shared';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { api } from './api';
import { AccountsCard } from './components/AccountsCard';
import { ActivityCard } from './components/ActivityCard';
import { FarmStatsCard } from './components/FarmStatsCard';
import { GameCard } from './components/GameCard';
import { MapCard } from './components/MapCard';
import { PlanCard } from './components/PlanCard';
import { SettingsCard } from './components/SettingsCard';
import { StatusBadge } from './components/StatusBadge';
import { StopButton } from './components/StopButton';
import { panelId, tabId, Tabs, useTab, type Tab } from './components/Tabs';
import { useLiveRun } from './hooks/useLiveRun';
import { useTabTitle } from './hooks/useTabTitle';
import { useSettings } from './hooks/useSettings';
import { I18nProvider, useI18n } from './i18n';

export function App() {
  const settings = useSettings();
  return (
    <I18nProvider language={settings.data?.language ?? DEFAULT_LANGUAGE}>
      <Layout />
    </I18nProvider>
  );
}

function Layout() {
  const { t } = useI18n();
  const live = useLiveRun();
  useTabTitle(live);
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: api.getAccounts });
  // Farming is what Druid is for; before there is an account to farm with, adding one.
  const [tab, choose] = useTab(accounts.data?.length === 0 ? 'accounts' : 'farming');

  // Only the open tab's card is there, so the others fetch nothing meanwhile.
  const panels: Record<Tab, ReactNode> = {
    farming: <PlanCard />,
    stats: <FarmStatsCard />,
    troops: <GameCard status={live.status} />,
    map: <MapCard />,
    activity: <ActivityCard live={live} />,
    accounts: (
      <div className="max-w-2xl">
        <AccountsCard status={live.status} />
      </div>
    ),
    settings: (
      <div className="max-w-2xl">
        <SettingsCard />
      </div>
    ),
  };

  return (
    <div className="min-h-dvh">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 pb-2">
            <div>
              <h1 className="text-base font-semibold">{t('app.name')}</h1>
              <p className="text-xs text-ink-2">{t('app.tagline')}</p>
            </div>
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
              <StatusBadge status={live.status} connected={live.connected} />
              <StopButton status={live.status} />
            </div>
          </div>
          <Tabs current={tab} onChoose={choose} />
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div role="tabpanel" id={panelId(tab)} aria-labelledby={tabId(tab)}>
          {panels[tab]}
        </div>
      </main>
    </div>
  );
}
