/**
 * A small stand-in for `@raycast/api`, which the host provides at runtime. Aliased in
 * `vitest.config.ts`, so every `import ... from '@raycast/api'` in src/ resolves here.
 *
 * State lives on `globalThis`, so a module re-evaluated after `vi.resetModules()` shares the same
 * mocks and stores as the test file that imported this one.
 */
import { vi } from 'vitest';

export enum Color {
  Blue = 'raycast-blue',
  Green = 'raycast-green',
  Magenta = 'raycast-magenta',
  Orange = 'raycast-orange',
  Purple = 'raycast-purple',
  Red = 'raycast-red',
  Yellow = 'raycast-yellow',
  PrimaryText = 'raycast-primary-text',
  SecondaryText = 'raycast-secondary-text',
}

export enum ToastStyle {
  Success = 'SUCCESS',
  Failure = 'FAILURE',
  Animated = 'ANIMATED',
}

export const Toast = { Style: ToastStyle };

export interface MockToast {
  style?: ToastStyle
  title?: string
  message?: string
  primaryAction?: { title: string, onAction: () => unknown }
  hide: ReturnType<typeof vi.fn>
  show: ReturnType<typeof vi.fn>
}

const defaultPrefs = () => ({ token: 'patTEST.xxx', baseId: 'appTEST00000000000' });
const defaultApp = () => ({ name: 'Finder', bundleId: 'com.apple.finder' as string | undefined, path: '/System/Library/CoreServices/Finder.app' });

function createState() {
  const toasts: MockToast[] = [];
  return {
    cacheStore: new Map<string, string>(),
    environment: { supportPath: '', extensionName: 'airtable', commandName: 'test' },
    toasts,
    getPreferenceValues: vi.fn((): { token?: string, baseId?: string } => defaultPrefs()),
    showToast: vi.fn(async (options: Omit<MockToast, 'hide' | 'show'>) => {
      const toast: MockToast = {
        ...options,
        hide: vi.fn(async () => undefined),
        show: vi.fn(async () => undefined),
      };
      toasts.push(toast);
      return toast;
    }),
    openExtensionPreferences: vi.fn(async () => undefined),
    getFrontmostApplication: vi.fn(async () => defaultApp()),
  };
}

const g = globalThis as typeof globalThis & { __raycastMock?: ReturnType<typeof createState> };
const state = (g.__raycastMock ??= createState());

/** Backing store shared by every `Cache` instance (like Raycast's default namespace). */
export const cacheStore = state.cacheStore;

export class Cache {
  get(key: string): string | undefined {
    return cacheStore.get(key);
  }

  has(key: string): boolean {
    return cacheStore.has(key);
  }

  set(key: string, value: string): void {
    cacheStore.set(key, value);
  }

  remove(key: string): boolean {
    return cacheStore.delete(key);
  }

  clear(): void {
    cacheStore.clear();
  }
}

/** Mutable so tests can point `supportPath` at a temp dir. */
export const environment = state.environment;
export const getPreferenceValues = state.getPreferenceValues;
/** Every toast shown, in order; each is the live object the code may mutate afterwards. */
export const toasts = state.toasts;
export const showToast = state.showToast;
export const openExtensionPreferences = state.openExtensionPreferences;
export const getFrontmostApplication = state.getFrontmostApplication;

/** Reset all shared mock state; called from `test/setup.ts` before each test. */
export function resetRaycastMock(): void {
  cacheStore.clear();
  toasts.length = 0;
  environment.supportPath = '';
  getPreferenceValues.mockReset();
  getPreferenceValues.mockImplementation(defaultPrefs);
  showToast.mockClear();
  openExtensionPreferences.mockClear();
  getFrontmostApplication.mockReset();
  getFrontmostApplication.mockImplementation(async () => defaultApp());
}
