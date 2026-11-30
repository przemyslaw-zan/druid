import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { z } from 'zod';

export function isNodeError(error: unknown, code?: string): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error && (code === undefined || error.code === code);
}

export async function pathExists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch (error) {
    if (isNodeError(error, 'ENOENT')) return false;
    throw error;
  }
}

let temporaryCounter = 0;

/** Writes through a temporary file and a rename, so nobody ever reads a half-written file. */
export async function writeFileAtomic(file: string, contents: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}-${++temporaryCounter}.tmp`;
  await writeFile(temporary, contents, 'utf8');
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(temporary, file);
      return;
    } catch (error) {
      // Windows refuses the rename while another process (antivirus, search indexer)
      // has the target open; that clears up within milliseconds.
      const retryable = ['EPERM', 'EBUSY', 'EACCES'].some((code) => isNodeError(error, code));
      if (!retryable || attempt === 5) {
        await rm(temporary, { force: true });
        throw error;
      }
      await sleep(25 * attempt);
    }
  }
}

/**
 * The contents of a JSON file checked against `schema`, or `undefined` if there is no file.
 * Throws `invalid()` when the file is not JSON or does not match.
 */
export async function readJsonFile<T>(
  file: string,
  schema: z.ZodType<T>,
  invalid: () => Error,
): Promise<T | undefined> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (isNodeError(error, 'ENOENT')) return undefined;
    throw error;
  }
  let json: unknown;
  try {
    // Notepad may have saved it with a byte order mark.
    json = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw invalid();
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw invalid();
  return parsed.data;
}

/** Readable JSON for files people may open: two-space indents and a final newline. */
export function toJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
