import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { mapMemory } from '../lib/map-memory';

// jsdom cannot draw on a canvas and complains when asked to. Components skip drawing
// without a context; what they draw is tested separately with a recording context.
HTMLCanvasElement.prototype.getContext = (() =>
  null) as typeof HTMLCanvasElement.prototype.getContext;

// Testing Library only cleans up automatically when test globals are enabled.
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // Each test starts with a map that remembers nothing, and no tab in the address.
  mapMemory.forget();
  window.location.hash = '';
});
