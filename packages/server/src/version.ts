declare const __DRUID_VERSION__: string | undefined;

/** Filled in by the packaging script. Development builds report 0.0.0-dev. */
export const APP_VERSION: string =
  typeof __DRUID_VERSION__ === 'string' ? __DRUID_VERSION__ : '0.0.0-dev';
