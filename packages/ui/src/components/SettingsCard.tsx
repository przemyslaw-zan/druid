import {
  LANGUAGES,
  languageName,
  type FarmingSettings,
  type Language,
  type Settings,
} from '@druid/shared';
import { errorText } from '../api';
import { useSaveSettings, useSettings } from '../hooks/useSettings';
import { useI18n } from '../i18n';
import { NotificationSettings } from './NotificationSettings';
import { Card, Checkbox, NumberField, Select } from './ui';

/** Settings take effect as soon as they change; there is no Save button. */
export function SettingsCard() {
  const i18n = useI18n();
  const { t } = i18n;
  const settings = useSettings();
  const save = useSaveSettings();

  let content;
  if (settings.isPending) {
    content = <p className="text-sm text-ink-2">{t('settings.loading')}</p>;
  } else if (settings.isError) {
    content = (
      <p role="alert" className="text-sm text-critical-ink">
        {errorText(settings.error, i18n)}
      </p>
    );
  } else {
    const current = settings.data;
    const change = (next: Partial<Settings>) => save.mutate({ ...current, ...next });
    content = (
      <div className="space-y-4">
        {LANGUAGES.length > 1 && (
          <LanguageSelect value={current.language} onChange={(language) => change({ language })} />
        )}
        <FarmingFields farming={current.farming} onChange={(farming) => change({ farming })} />
      </div>
    );
  }

  return (
    <Card title={t('settings.title')}>
      {content}
      <div className="mt-4">
        <NotificationSettings />
      </div>
      <p role="status" className="mt-3 text-xs text-ink-2 empty:hidden">
        {save.isPending ? t('settings.saving') : save.isSuccess ? t('settings.saved') : ''}
      </p>
      {save.isError && (
        <p role="alert" className="mt-3 text-sm text-critical-ink">
          {t('settings.saveFailed')} {errorText(save.error, i18n)}
        </p>
      )}
    </Card>
  );
}

/** Frontier duty, the extra hour of the ranking and the smallest haul. */
function FarmingFields({
  farming,
  onChange,
}: {
  farming: FarmingSettings;
  onChange: (farming: FarmingSettings) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-4 border-t border-line pt-4">
      <h3 className="text-sm font-semibold">{t('settings.farming')}</h3>
      <NumberField
        label={t('settings.frontierWidth')}
        hint={t('settings.frontierWidthHint')}
        value={farming.frontierWidth}
        min={0}
        max={30}
        step={0.5}
        onCommit={(frontierWidth) => onChange({ ...farming, frontierWidth })}
      />
      <NumberField
        label={t('settings.frontierScouts')}
        hint={t('settings.frontierScoutsHint')}
        value={farming.frontierScouts}
        min={0}
        max={1_000}
        onCommit={(scouts) => onChange({ ...farming, frontierScouts: Math.round(scouts) })}
      />
      <NumberField
        label={t('settings.rescoutHours')}
        hint={t('settings.rescoutHoursHint')}
        value={farming.rescoutHours}
        min={1}
        max={24 * 14}
        onCommit={(rescoutHours) => onChange({ ...farming, rescoutHours })}
      />
      <NumberField
        label={t('settings.extraHours')}
        hint={t('settings.extraHoursHint')}
        value={farming.extraHours}
        min={0}
        max={24}
        step={0.5}
        onCommit={(extraHours) => onChange({ ...farming, extraHours })}
      />
      <NumberField
        label={t('settings.minimumHaul')}
        value={farming.minimumHaul}
        min={1}
        max={100_000}
        onCommit={(minimumHaul) => onChange({ ...farming, minimumHaul: Math.round(minimumHaul) })}
      />
      <Checkbox
        label={t('settings.relicHunting')}
        hint={t('settings.relicHuntingHint')}
        checked={farming.relicHunting}
        onChange={(relicHunting) => onChange({ ...farming, relicHunting })}
      />
    </div>
  );
}

/** Shown once there is more than one language; each is named in its own language. */
export function LanguageSelect({
  value,
  onChange,
}: {
  value: Language;
  onChange: (language: Language) => void;
}) {
  const { t } = useI18n();
  return (
    <Select
      label={t('settings.language')}
      value={value}
      onChange={(event) => {
        const language = LANGUAGES.find((code) => code === event.target.value);
        if (language) onChange(language);
      }}
    >
      {LANGUAGES.map((code) => (
        <option key={code} value={code} lang={code}>
          {languageName(code)}
        </option>
      ))}
    </Select>
  );
}
