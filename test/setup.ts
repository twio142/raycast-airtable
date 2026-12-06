import { afterEach, beforeEach, vi } from 'vitest';
import { resetRaycastMock } from './mocks/raycast-api';

beforeEach(() => {
  resetRaycastMock();
  // No test may reach the network: any un-stubbed fetch fails loudly.
  vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
    throw new Error(`unexpected fetch: ${String(url)}`);
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
