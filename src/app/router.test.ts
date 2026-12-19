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
    router.subscribe((d, dir) => onPop(d.path, dir));

    router.navigate('/projects', '/');
    expect(mock.entries).toEqual(['/', '/projects']);
    expect(mock.cursor).toBe(1);

    expect(mock.userBack()).toBe(true);
    expect(onPop).toHaveBeenLastCalledWith('/', 'back');
    expect(mock.cursor).toBe(0);

    expect(mock.userForward()).toBe(true);
    expect(onPop).toHaveBeenLastCalledWith('/projects', 'forward');
    expect(mock.cursor).toBe(1);
  });

  it('returns to the endless level when pressing Back from /retry, then to Home', () => {
    const mock = createMockHistory('/');
    const router = createRouter(mock.adapter);
    router.init();

    const onPop = vi.fn();
    router.subscribe((d, dir) => onPop(d.path, dir));

    router.navigate('/endless/seed1', '/');
    router.navigate('/endless/seed1/retry', '/endless/seed1');
    expect(mock.entries).toEqual(['/', '/endless/seed1', '/endless/seed1/retry']);
    expect(mock.cursor).toBe(2);

    expect(mock.userBack()).toBe(true);
    expect(onPop).toHaveBeenLastCalledWith('/endless/seed1', 'back');
    expect(mock.cursor).toBe(1);

    expect(mock.userBack()).toBe(true);
    expect(onPop).toHaveBeenLastCalledWith('/', 'back');
    expect(mock.cursor).toBe(0);
  });

  it('pops cleanly across repeated trap -> RETRY portal loops and truncates /retry on NEXT', () => {
    const mock = createMockHistory('/');
    const router = createRouter(mock.adapter);
    router.init();

    const onPop = vi.fn();
    router.subscribe((d, dir) => onPop(d.path, dir));

    router.navigate('/endless/seed1', '/');
    for (let i = 0; i < 3; i++) {
      router.navigate('/endless/seed1/retry', '/endless/seed1');
      expect(mock.entries).toEqual(['/', '/endless/seed1', '/endless/seed1/retry']);
      router.navigate('/endless/seed1', '/endless/seed1/retry');
      expect(mock.pendingCount).toBe(1);
      mock.flushPending();
      expect(onPop).not.toHaveBeenCalled();
      expect(mock.cursor).toBe(1);
    }

    // Back from the playable level goes straight to Home (never hits /retry)
    expect(mock.userBack()).toBe(true);
    expect(onPop).toHaveBeenCalledTimes(1);
    expect(onPop).toHaveBeenLastCalledWith('/', 'back');
    expect(mock.cursor).toBe(0);

    // Winning the level via NEXT truncates the old /retry forward slot
    expect(mock.userForward()).toBe(true);
    expect(onPop).toHaveBeenLastCalledWith('/endless/seed1', 'forward');
    router.navigate('/endless/seed2', '/endless/seed1');
    expect(mock.entries).toEqual(['/', '/endless/seed1', '/endless/seed2']);
    expect(mock.cursor).toBe(2);
  });

  it('replaces /retry in-place when leaving /retry to HOME so Back returns to the playable level', () => {
    const mock = createMockHistory('/');
    const router = createRouter(mock.adapter);
    router.init();

    const onPop = vi.fn();
    router.subscribe((d, dir) => onPop(d.path, dir));

    router.navigate('/endless/seed1', '/');
    router.navigate('/endless/seed1/retry', '/endless/seed1');
    router.navigate('/', '/endless/seed1/retry');

    expect(mock.pendingCount).toBe(0);
    expect(mock.entries).toEqual(['/', '/endless/seed1', '/']);
    expect(mock.cursor).toBe(2);

    expect(mock.userBack()).toBe(true);
    expect(onPop).toHaveBeenLastCalledWith('/endless/seed1', 'back');
    expect(mock.cursor).toBe(1);
  });

  it('handles deep endless chains ending in trap -> Back and trap -> HOME cleanly', () => {
    const mock = createMockHistory('/');
    const router = createRouter(mock.adapter);
    router.init();

    const onPop = vi.fn();
    router.subscribe((d, dir) => onPop(d.path, dir));

    router.navigate('/endless/s1', '/');
    router.navigate('/endless/s2', '/endless/s1');
    router.navigate('/endless/s2/retry', '/endless/s2');
    expect(mock.entries).toEqual(['/', '/endless/s1', '/endless/s2', '/endless/s2/retry']);

    // Back from retry enters s2 directly
    expect(mock.userBack()).toBe(true);
    expect(onPop).toHaveBeenLastCalledWith('/endless/s2', 'back');
    expect(mock.userForward()).toBe(true);
    expect(onPop).toHaveBeenLastCalledWith('/endless/s2/retry', 'forward');

    // Leaving retry to HOME replaces /s2/retry in-place
    router.navigate('/', '/endless/s2/retry');
    expect(mock.pendingCount).toBe(0);
    expect(mock.entries).toEqual(['/', '/endless/s1', '/endless/s2', '/']);
    expect(mock.cursor).toBe(3);

    expect(mock.userBack()).toBe(true);
    expect(onPop).toHaveBeenLastCalledWith('/endless/s2', 'back');
    expect(mock.cursor).toBe(2);
  });

  it('replaces in-place when starting directly on /retry and navigating HOME or RETRY', () => {
    const homeMock = createMockHistory('/endless/direct/retry');
    const homeRouter = createRouter(homeMock.adapter);
    expect(homeRouter.init().path).toBe('/endless/direct/retry');

    const onHomePop = vi.fn();
    homeRouter.subscribe((d) => onHomePop(d.path));

    homeRouter.navigate('/', '/endless/direct/retry');
    expect(homeMock.pendingCount).toBe(0);
    expect(homeMock.entries).toEqual(['/']);
    expect(homeMock.cursor).toBe(0);
    expect(onHomePop).not.toHaveBeenCalled();

    const retryMock = createMockHistory('/endless/direct/retry');
    const retryRouter = createRouter(retryMock.adapter);
    retryRouter.init();
    retryRouter.navigate('/endless/direct', '/endless/direct/retry');
    expect(retryMock.pendingCount).toBe(0);
    expect(retryMock.entries).toEqual(['/endless/direct']);
    expect(retryMock.cursor).toBe(0);
  });

  it('does not swallow an unexpected manual jump racing with programmatic back from /retry', () => {
    const mock = createMockHistory('/');
    const router = createRouter(mock.adapter);
    router.init();

    const onPop = vi.fn();
    router.subscribe((d, dir) => onPop(d.path, dir));

    router.navigate('/endless/s1', '/');
    router.navigate('/endless/s1/retry', '/endless/s1');

    // Leaving retry via RETRY sets expectedProgrammaticBack to (idx: 1, path: '/endless/s1')
    router.navigate('/endless/s1', '/endless/s1/retry');
    expect(mock.pendingCount).toBe(1);

    // User jumps manually 2 steps back to '/' (idx: 0) before programmatic back fires
    mock.clearPending();
    expect(mock.userGo(-2)).toBe(true);
    expect(onPop).toHaveBeenCalledTimes(1);
    expect(onPop).toHaveBeenLastCalledWith('/', 'back');
    expect(mock.cursor).toBe(0);
  });

  it('tracks index accurately across multi-step history.go(-2) jumps and bfcache sync', () => {
    const mock = createMockHistory('/');
    const router = createRouter(mock.adapter);
    router.init();

    const onPop = vi.fn();
    router.subscribe((d, dir) => onPop(d.path, dir));

    router.navigate('/projects', '/');
    router.navigate('/skills', '/projects');
    router.navigate('/contact', '/skills');
    expect(mock.entries).toEqual(['/', '/projects', '/skills', '/contact']);

    // Multi-step back to /projects (index 1)
    expect(mock.userGo(-2)).toBe(true);
    expect(onPop).toHaveBeenLastCalledWith('/projects', 'back');
    expect(mock.cursor).toBe(1);

    // Forward entries truncated on next navigation
    router.navigate('/endless/s9', '/projects');
    expect(mock.entries).toEqual(['/', '/projects', '/endless/s9']);
    expect(mock.cursor).toBe(2);

    // Simulate bfcache restoration after external back
    const synced = router.syncFromLocation();
    expect(synced.path).toBe('/endless/s9');
  });

  it('tracks canGoBack and notifies onHistoryChange across init, navigate, popstate, retry, and sync', () => {
    const mock = createMockHistory('/');
    const router = createRouter(mock.adapter);
    const changes: boolean[] = [];
    const unsubscribe = router.onHistoryChange((canGoBack) => changes.push(canGoBack));
    router.subscribe(() => {});

    router.init();
    expect(router.canGoBack()).toBe(false);
    expect(changes).toEqual([]);

    router.navigate('/endless/s1', '/');
    expect(router.canGoBack()).toBe(true);
    expect(changes).toEqual([true]);

    // Trap pushes /retry (still canGoBack = true, no duplicate notification)
    router.navigate('/endless/s1/retry', '/endless/s1');
    expect(router.canGoBack()).toBe(true);
    expect(changes).toEqual([true]);

    // Leaving /retry via RETRY pops to /endless/s1 (index 1, still canGoBack = true)
    router.navigate('/endless/s1', '/endless/s1/retry');
    mock.flushPending();
    expect(router.canGoBack()).toBe(true);
    expect(changes).toEqual([true]);

    // Popstate back to root notifies false
    expect(mock.userBack()).toBe(true);
    expect(router.canGoBack()).toBe(false);
    expect(changes).toEqual([true, false]);

    // Forward restores true; syncFromLocation keeps true
    expect(mock.userForward()).toBe(true);
    expect(router.canGoBack()).toBe(true);
    expect(router.syncFromLocation().path).toBe('/endless/s1');
    expect(router.canGoBack()).toBe(true);
    expect(changes).toEqual([true, false, true]);

    // Unsubscribe stops further notifications
    unsubscribe();
    expect(mock.userBack()).toBe(true);
    expect(router.canGoBack()).toBe(false);
    expect(changes).toEqual([true, false, true]);

    // Re-subscribe and verify RETRY portal returning directly to root notifies false
    const retryRootMock = createMockHistory('/');
    const retryRootRouter = createRouter(retryRootMock.adapter);
    const retryRootChanges: boolean[] = [];
    retryRootRouter.onHistoryChange((canGoBack) => retryRootChanges.push(canGoBack));
    retryRootRouter.subscribe(() => {});
    retryRootRouter.init();
    retryRootRouter.navigate('/endless/s2/retry', '/');
    expect(retryRootRouter.canGoBack()).toBe(true);
    retryRootRouter.navigate('/', '/endless/s2/retry');
    expect(retryRootRouter.canGoBack()).toBe(false);
    expect(retryRootMock.flushPending()).toBe(true);
    expect(retryRootRouter.canGoBack()).toBe(false);
    expect(retryRootChanges).toEqual([true, false]);
  });

  it('queues programmatic goBack safely and prevents overshooting root on rapid clicks', () => {
    const mock = createMockHistory('/');
    const router = createRouter(mock.adapter);
    const onPop = vi.fn();
    router.subscribe((d, dir) => onPop(d.path, dir));
    router.init();

    // At root, goBack is a no-op
    expect(router.goBack()).toBe(false);
    expect(mock.pendingCount).toBe(0);

    // At index 1, rapid double-click only queues one back
    router.navigate('/projects', '/');
    expect(router.goBack()).toBe(true);
    expect(router.canGoBack()).toBe(false);
    expect(router.goBack()).toBe(false);
    expect(mock.pendingCount).toBe(1);

    mock.flushPending();
    expect(onPop).toHaveBeenCalledTimes(1);
    expect(onPop).toHaveBeenLastCalledWith('/', 'back');
    expect(mock.cursor).toBe(0);
    expect(router.canGoBack()).toBe(false);

    // At index 2, two rapid backs are queued and a third is rejected
    router.navigate('/skills', '/');
    router.navigate('/contact', '/skills');
    expect(router.goBack()).toBe(true);
    expect(router.canGoBack()).toBe(true);
    expect(router.goBack()).toBe(true);
    expect(router.canGoBack()).toBe(false);
    expect(router.goBack()).toBe(false);
    expect(mock.pendingCount).toBe(2);

    mock.flushPending();
    expect(onPop).toHaveBeenNthCalledWith(2, '/skills', 'back');
    expect(onPop).toHaveBeenNthCalledWith(3, '/', 'back');
    expect(mock.cursor).toBe(0);
    expect(router.canGoBack()).toBe(false);
  });
});
