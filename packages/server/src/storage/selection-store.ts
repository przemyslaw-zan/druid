import { SelectionSchema, type Selection } from '@druid/shared';
import { readJsonFile, toJson, writeFileAtomic } from './fs-utils';

/**
 * Reads and writes state/selection.json: the account and world the UI showed last, so it
 * opens on them after a restart. Only a convenience: a file that can't be read is no
 * selection, and the UI picks the first account.
 */
export class SelectionStore {
  constructor(readonly file: string) {}

  async load(): Promise<Selection | null> {
    const saved = await readJsonFile(this.file, SelectionSchema, () => new Error('invalid')).catch(
      () => undefined,
    );
    return saved ?? null;
  }

  async save(selection: Selection): Promise<Selection> {
    const valid = SelectionSchema.parse(selection);
    await writeFileAtomic(this.file, toJson(valid));
    return valid;
  }
}
