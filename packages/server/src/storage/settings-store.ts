import {
  defaultSettings,
  message,
  SettingsSchema,
  type Language,
  type Settings,
} from '@druid/shared';
import { UserFacingError } from '../errors';
import { readJsonFile, toJson, writeFileAtomic } from './fs-utils';

/** Reads and writes config/settings.json. A missing file means "all defaults". */
export class SettingsStore {
  constructor(readonly file: string) {}

  async load(): Promise<Settings> {
    const saved = await readJsonFile(
      this.file,
      SettingsSchema,
      () => new UserFacingError(message('errors.settingsFileInvalid', { path: this.file })),
    );
    return saved ?? defaultSettings();
  }

  async save(settings: Settings): Promise<Settings> {
    const valid = SettingsSchema.parse(settings);
    await writeFileAtomic(this.file, toJson(valid));
    return valid;
  }

  /** The language for console messages: the default one if the settings can't be read. */
  async language(): Promise<Language> {
    return (await this.load().catch(defaultSettings)).language;
  }
}
