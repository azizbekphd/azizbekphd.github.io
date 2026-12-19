import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDynamicCache } from '../maze/routing';
import { createRouter, type HistoryAdapter } from './router';

interface MockEntry {
  path: string;
  state: unknown;
}

function createMockHistory(initialPath: string) {
  const entries: MockEntry[] = [{ path: initialPath, state: null }];
  let cursor = 0;
  const listeners = new Set<() => void>();
  const pendingDeltas: number[] = [];

  const dispatchPopState = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const traverseBy = (delta: number): boolean => {
    const target = cursor + delta;
    if (target < 0 || target >= entries.length) return false;
    cursor = target;
    dispatchPopState();
    return true;
  };

  const adapter: HistoryAdapter = {
    getPathname: () => entries[cursor].path,
    getState: () => entries[cursor].state,
    pushState: (state, path) => {
      entries.length = cursor + 1;
      entries.push({ path, state });
      cursor += 1;
    },
    replaceState: (state, path) => {
      entries[cursor] = { path, state };
    },
    back: () => {
      pendingDeltas.push(-1);
    },
    addPopStateListener: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    adapter,
    get entries() {
      return entries.map((e) => e.path);
    },
    get cursor() {
      return cursor;
    },
    get pendingCount() {
      return pendingDeltas.length;
    },
    flushPending(): boolean {
      let flushed = false;
      while (pendingDeltas.length > 0) {
        const delta = pendingDeltas.shift()!;
        if (traverseBy(delta)) {
          flushed = true;
        }
      }
      return flushed;
    },
    clearPending(): void {
      pendingDeltas.length = 0;
    },
    userBack(): boolean {
      return traverseBy(-1);
    },
    userForward(): boolean {
      return traverseBy(1);
    },
    userGo(delta: number): boolean {
      return traverseBy(delta);
    },
  };
}

describe('AppRouter', () => {
  beforeEach(() => {
    clearDynamicCache();
  });

  it('canonicalizes initial trailing slashes, endless entry, and unknown paths', () => {
    const projectsMock = createMockHistory('/projects/');
    const projectsRouter = createRouter(projectsMock.adapter);
    const projectsDesc = projectsRouter.init();
    expect(projectsDesc.path).toBe('/projects');
    expect(projectsMock.entries).toEqual(['/projects']);

    const endlessMock = createMockHistory('/endless');
    const endlessRouter = createRouter(endlessMock.adapter);
    const endlessDesc = endlessRouter.init();
    expect(endlessDesc.path).toMatch(/^\/endless\/[^/]+$/);
    expect(endlessMock.entries).toEqual([endlessDesc.path]);

    const unknownMock = createMockHistory('/missing/page');
    const unknownRouter = createRouter(unknownMock.adapter);
    const unknownDesc = unknownRouter.init();
    expect(unknownDesc.path).toBe('/');
    expect(unknownMock.entries).toEqual(['/']);
  });

  it('supports basic forward and Back navigation', () => {
    const mock = createMockHistory('/');
    const router = createRouter(mock.adapter);
    router.init();

    const onPop = vi.fn();
    router.subscribe((d) => onPop(d.path));

    router.navigate('/projects', '/');
    expect(mock.entries).toEqual(['/', '/projects']);
    expect(mock.cursor).toBe(1);

    expect(mock.userBack()).toBe(true);
    expect(onPop).toHaveBeenLastCalledWith('/');
    expect(mock.cursor).toBe(0);

    expect(mock.userForward()).toBe(true);
    expect(onPop).toHaveBeenLastCalledWith('/projects');
    expect(mock.cursor).toBe(1);
  });

  it('keeps history clean across repeated trap -> retry loops so Back exits straight to Home', () => {
    const mock = createMockHistory('/');
    const router = createRouter(mock.adapter);
    router.init();

    const onPop = vi.fn();
    router.subscribe((d) => onPop(d.path));

    router.navigate('/endless/seed1', '/');
    for (let i = 0; i < 3; i++) {
      router.navigate('/endless/seed1/retry', '/endless/seed1');
      router.navigate('/endless/seed1', '/endless/seed1/retry');
    }

    expect(mock.entries).toEqual(['/', '/endless/seed1']);
    expect(mock.cursor).toBe(1);
    expect(mock.pendingCount).toBe(0);

    expect(mock.userBack()).toBe(true);
    expect(onPop).toHaveBeenCalledTimes(1);
    expect(onPop).toHaveBeenLastCalledWith('/');
    expect(mock.cursor).toBe(0);
  });

  it('pops cleanly back to Home when leaving /retry to HOME, swallows programmatic popstate, and heals Forward', () => {
    const mock = createMockHistory('/');
    const router = createRouter(mock.adapter);
    router.init();

    const onPop = vi.fn();
    router.subscribe((d) => onPop(d.path));

    router.navigate('/endless/seed1', '/');
    router.navigate('/endless/seed1/retry', '/endless/seed1');
    router.navigate('/', '/endless/seed1/retry');

    // Programmatic back queued; Forward slot rewritten to playable /endless/seed1 instead of /retry
    expect(mock.pendingCount).toBe(1);
    expect(mock.entries).toEqual(['/', '/endless/seed1']);

    mock.flushPending();
    expect(onPop).not.toHaveBeenCalled();
    expect(mock.cursor).toBe(0);

    // Next Back would leave the site cleanly (no duplicate ['/', '/'] at index 0)
    expect(mock.userBack()).toBe(false);

    // Forward goes to playable /endless/seed1 rather than /retry
    expect(mock.userForward()).toBe(true);
    expect(onPop).toHaveBeenLastCalledWith('/endless/seed1');
    expect(mock.cursor).toBe(1);
  });

  it('handles deep endless chains ending in trap -> HOME without corrupting Back to previous seed', () => {
    const mock = createMockHistory('/');
    const router = createRouter(mock.adapter);
    router.init();

    const onPop = vi.fn();
    router.subscribe((d) => onPop(d.path));

    router.navigate('/endless/s1', '/');
    router.navigate('/endless/s2', '/endless/s1');
    router.navigate('/endless/s2/retry', '/endless/s2');
    router.navigate('/', '/endless/s2/retry');

    expect(mock.pendingCount).toBe(0);
    expect(mock.entries).toEqual(['/', '/endless/s1', '/']);
    expect(mock.cursor).toBe(2);

    expect(mock.userBack()).toBe(true);
    expect(onPop).toHaveBeenLastCalledWith('/endless/s1');
    expect(mock.cursor).toBe(1);
  });

  it('replaces in-place when starting directly on /retry and navigating HOME', () => {
    const mock = createMockHistory('/endless/direct/retry');
    const router = createRouter(mock.adapter);
    const initial = router.init();
    expect(initial.path).toBe('/endless/direct/retry');

    const onPop = vi.fn();
    router.subscribe((d) => onPop(d.path));

    router.navigate('/', '/endless/direct/retry');
    expect(mock.pendingCount).toBe(0);
    expect(mock.entries).toEqual(['/']);
    expect(mock.cursor).toBe(0);
    expect(onPop).not.toHaveBeenCalled();
  });

  it('does not swallow an unexpected manual jump racing with programmatic back', () => {
    const mock = createMockHistory('/');
    const router = createRouter(mock.adapter);
    router.init();

    const onPop = vi.fn();
    router.subscribe((d) => onPop(d.path));

    router.navigate('/projects', '/');
    router.navigate('/', '/projects');
    router.navigate('/endless/s1', '/');
    router.navigate('/endless/s1/retry', '/endless/s1');

    // Leaving retry sets expectedProgrammaticBack to (idx: 2, path: '/')
    router.navigate('/', '/endless/s1/retry');
    expect(mock.pendingCount).toBe(1);

    // User jumps manually 2 steps back to /projects (idx: 1) before programmatic back fires
    mock.clearPending();
    expect(mock.userGo(-2)).toBe(true);
    expect(onPop).toHaveBeenCalledTimes(1);
    expect(onPop).toHaveBeenLastCalledWith('/projects');
    expect(mock.cursor).toBe(1);
  });

  it('tracks index accurately across multi-step history.go(-2) jumps and bfcache sync', () => {
    const mock = createMockHistory('/');
    const router = createRouter(mock.adapter);
    router.init();

    const onPop = vi.fn();
    router.subscribe((d) => onPop(d.path));

    router.navigate('/projects', '/');
    router.navigate('/skills', '/projects');
    router.navigate('/contact', '/skills');
    expect(mock.entries).toEqual(['/', '/projects', '/skills', '/contact']);

    // Multi-step back to /projects (index 1)
    expect(mock.userGo(-2)).toBe(true);
    expect(onPop).toHaveBeenLastCalledWith('/projects');
    expect(mock.cursor).toBe(1);

    // Forward entries truncated on next navigation
    router.navigate('/endless/s9', '/projects');
    expect(mock.entries).toEqual(['/', '/projects', '/endless/s9']);
    expect(mock.cursor).toBe(2);

    // Simulate bfcache restoration after external back
    const synced = router.syncFromLocation();
    expect(synced.path).toBe('/endless/s9');
  });
});
