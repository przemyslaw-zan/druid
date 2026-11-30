import { useI18n } from '../i18n';
import { cx } from '../lib/cx';

/** Switches between the worlds the accounts play; nothing to show for a single world. */
export function WorldTabs({
  worlds,
  current,
  onChoose,
}: {
  worlds: { id: string; name: string }[];
  current: string;
  onChoose: (world: string) => void;
}) {
  const { t } = useI18n();
  if (worlds.length < 2) return null;
  return (
    <div role="group" aria-label={t('map.worlds')} className="flex flex-wrap gap-1">
      {worlds.map((world) => (
        <button
          key={world.id}
          type="button"
          aria-pressed={world.id === current}
          onClick={() => onChoose(world.id)}
          className={cx(
            'h-8 rounded-md px-3 text-sm font-medium',
            'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
            world.id === current
              ? 'bg-ink text-surface'
              : 'border border-line-strong text-ink hover:bg-ink/5',
          )}
        >
          {world.name}
        </button>
      ))}
    </div>
  );
}
