import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRunId, defaultDataDir, RUN_ID_PATTERN } from './paths';

describe('createRunId', () => {
  it('starts with the local date and time, so ids sort chronologically', () => {
    const id = createRunId(new Date(2026, 10, 26, 9, 5, 7), () => 0.123456);

    expect(id).toMatch(/^20261126-090507-[a-z0-9]{4}$/);
    expect(id).toMatch(RUN_ID_PATTERN);
  });

  it('always has a four-character suffix', () => {
    expect(createRunId(new Date(2026, 0, 1), () => 0)).toMatch(RUN_ID_PATTERN);
  });
});

describe('defaultDataDir', () => {
  it('uses DRUID_HOME when it is set', () => {
    expect(defaultDataDir({ DRUID_HOME: 'C:\\custom', LOCALAPPDATA: 'C:\\L' })).toBe(
      path.resolve('C:\\custom'),
    );
  });

  it('defaults to %LOCALAPPDATA%\\Druid', () => {
    expect(defaultDataDir({ LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' })).toBe(
      path.join('C:\\Users\\me\\AppData\\Local', 'Druid'),
    );
  });
});
