import { mazeFromPath, normalizePathname, stripRetrySuffix } from '../maze/routing';
import type { MazeDescriptor } from '../maze/types';

export interface RouterHistoryState {
  __mazeNavIdx: number;
  __mazeSessionId: string;
}

export interface HistoryAdapter {
  getPathname: () => string;
  getState: () => unknown;
  pushState: (state: RouterHistoryState, path: string) => void;
  replaceState: (state: RouterHistoryState, path: string) => void;
  back: () => void;
  addPopStateListener: (listener: () => void) => () => void;
}

export type HistoryDirection = 'back' | 'forward';

export interface AppRouter {
  init: () => MazeDescriptor;
  navigate: (targetPath: string, fromPath?: string) => void;
  goBack: () => boolean;
  canGoBack: () => boolean;
  onHistoryChange: (listener: (canGoBack: boolean) => void) => () => void;
  subscribe: (listener: (descriptor: MazeDescriptor, direction: HistoryDirection) => void) => () => void;
  syncFromLocation: () => MazeDescriptor;
}

function createSessionId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function parseHistoryState(state: unknown): RouterHistoryState | null {
  if (!state || typeof state !== 'object') return null;
  const candidate = state as Record<string, unknown>;
  if (
    typeof candidate.__mazeNavIdx === 'number' &&
    Number.isInteger(candidate.__mazeNavIdx) &&
    candidate.__mazeNavIdx >= 0 &&
    typeof candidate.__mazeSessionId === 'string'
  ) {
    return {
      __mazeNavIdx: candidate.__mazeNavIdx,
      __mazeSessionId: candidate.__mazeSessionId,
    };
  }
  return null;
}

function createBrowserHistoryAdapter(): HistoryAdapter {
  return {
    getPathname: () => window.location.pathname,
    getState: () => window.history.state,
    pushState: (state, path) => {
      window.history.pushState(state, '', path);
    },
    replaceState: (state, path) => {
      window.history.replaceState(state, '', path);
    },
    back: () => {
      window.history.back();
    },
    addPopStateListener: (listener) => {
      window.addEventListener('popstate', listener);
      return () => {
        window.removeEventListener('popstate', listener);
      };
    },
  };
}

export function createRouter(adapter: HistoryAdapter = createBrowserHistoryAdapter()): AppRouter {
  const sessionId = createSessionId();
  let stack: string[] = ['/'];
  let index = 0;
  let expectedProgrammaticBack: { idx: number; path: string } | null = null;
  let pendingUserBacks = 0;
  let lastCanGoBack = false;
  const historyListeners = new Set<(canGoBack: boolean) => void>();

  const makeState = (idx: number): RouterHistoryState => ({
    __mazeNavIdx: idx,
    __mazeSessionId: sessionId,
  });

  const setStackEntry = (idx: number, path: string): void => {
    while (stack.length <= idx) {
      stack.push('/');
    }
    stack[idx] = path;
  };

  const computeCanGoBack = (): boolean => index - pendingUserBacks > 0;

  const notifyHistoryChange = (): void => {
    const next = computeCanGoBack();
    if (next === lastCanGoBack) return;
    lastCanGoBack = next;
    for (const listener of historyListeners) {
      listener(next);
    }
  };

  return {
    init(): MazeDescriptor {
      expectedProgrammaticBack = null;
      pendingUserBacks = 0;
      const rawPathname = adapter.getPathname();
      const descriptor = mazeFromPath(rawPathname);
      stack = [descriptor.path];
      index = 0;
      adapter.replaceState(makeState(0), descriptor.path);
      notifyHistoryChange();
      return descriptor;
    },

    navigate(targetPath: string, fromPath?: string): void {
      const nextPath = normalizePathname(targetPath);
      const currentPath = fromPath ? normalizePathname(fromPath) : (stack[index] ?? '/');
      expectedProgrammaticBack = null;
      pendingUserBacks = 0;

      if (currentPath.endsWith('/retry')) {
        if (index > 0 && stack[index - 1] === nextPath) {
          const fallbackForward = stripRetrySuffix(currentPath);
          if (fallbackForward && fallbackForward !== nextPath) {
            setStackEntry(index, fallbackForward);
            adapter.replaceState(makeState(index), fallbackForward);
          }
          index -= 1;
          expectedProgrammaticBack = { idx: index, path: nextPath };
          notifyHistoryChange();
          adapter.back();
          return;
        }

        setStackEntry(index, nextPath);
        adapter.replaceState(makeState(index), nextPath);
        notifyHistoryChange();
        return;
      }

      if (nextPath === stack[index]) {
        notifyHistoryChange();
        return;
      }

      stack.length = index + 1;
      stack.push(nextPath);
      index += 1;
      adapter.pushState(makeState(index), nextPath);
      notifyHistoryChange();
    },

    goBack(): boolean {
      if (!computeCanGoBack()) return false;
      pendingUserBacks += 1;
      notifyHistoryChange();
      adapter.back();
      return true;
    },

    canGoBack(): boolean {
      return computeCanGoBack();
    },

    onHistoryChange(listener: (canGoBack: boolean) => void): () => void {
      historyListeners.add(listener);
      return () => {
        historyListeners.delete(listener);
      };
    },

    subscribe(listener: (descriptor: MazeDescriptor, direction: HistoryDirection) => void): () => void {
      return adapter.addPopStateListener(() => {
        const rawPath = adapter.getPathname();
        const rawState = adapter.getState();
        const parsed = parseHistoryState(rawState);
        const hasSameSessionState = parsed !== null && parsed.__mazeSessionId === sessionId;
        const nextIdx = hasSameSessionState ? parsed.__mazeNavIdx : index;
        const direction: HistoryDirection = nextIdx > index ? 'forward' : 'back';
        const descriptor = mazeFromPath(rawPath);

        if (expectedProgrammaticBack) {
          const matchesExpected =
            hasSameSessionState &&
            nextIdx === expectedProgrammaticBack.idx &&
            descriptor.path === expectedProgrammaticBack.path;
          expectedProgrammaticBack = null;

          if (matchesExpected) {
            index = nextIdx;
            setStackEntry(index, descriptor.path);
            if (rawPath !== descriptor.path) {
              adapter.replaceState(makeState(index), descriptor.path);
            }
            notifyHistoryChange();
            return;
          }
        }

        pendingUserBacks =
          direction === 'back' ? Math.min(Math.max(0, pendingUserBacks - 1), nextIdx) : 0;
        index = nextIdx;
        setStackEntry(index, descriptor.path);
        if (rawPath !== descriptor.path) {
          adapter.replaceState(makeState(index), descriptor.path);
        }
        notifyHistoryChange();
        listener(descriptor, direction);
      });
    },

    syncFromLocation(): MazeDescriptor {
      expectedProgrammaticBack = null;
      pendingUserBacks = 0;
      const rawPath = adapter.getPathname();
      const parsed = parseHistoryState(adapter.getState());
      if (parsed !== null && parsed.__mazeSessionId === sessionId) {
        index = parsed.__mazeNavIdx;
      }
      const descriptor = mazeFromPath(rawPath);
      setStackEntry(index, descriptor.path);
      if (rawPath !== descriptor.path) {
        adapter.replaceState(makeState(index), descriptor.path);
      }
      notifyHistoryChange();
      return descriptor;
    },
  };
}
