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

export interface AppRouter {
  init: () => MazeDescriptor;
  navigate: (targetPath: string, fromPath?: string) => void;
  subscribe: (listener: (descriptor: MazeDescriptor) => void) => () => void;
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

  return {
    init(): MazeDescriptor {
      expectedProgrammaticBack = null;
      const descriptor = mazeFromPath(adapter.getPathname());
      stack = [descriptor.path];
      index = 0;
      adapter.replaceState(makeState(0), descriptor.path);
      return descriptor;
    },

    navigate(targetPath: string, fromPath?: string): void {
      const nextPath = normalizePathname(targetPath);
      const currentPath = fromPath ? normalizePathname(fromPath) : (stack[index] ?? '/');
      expectedProgrammaticBack = null;

      if (nextPath.endsWith('/retry')) {
        setStackEntry(index, nextPath);
        adapter.replaceState(makeState(index), nextPath);
        return;
      }

      if (currentPath.endsWith('/retry')) {
        if (index > 0 && stack[index - 1] === nextPath) {
          const fallbackForward = stripRetrySuffix(currentPath) ?? nextPath;
          setStackEntry(index, fallbackForward);
          adapter.replaceState(makeState(index), fallbackForward);
          index -= 1;
          expectedProgrammaticBack = { idx: index, path: nextPath };
          adapter.back();
          return;
        }

        setStackEntry(index, nextPath);
        adapter.replaceState(makeState(index), nextPath);
        return;
      }

      if (nextPath === stack[index]) return;

      stack.length = index + 1;
      stack.push(nextPath);
      index += 1;
      adapter.pushState(makeState(index), nextPath);
    },

    subscribe(listener: (descriptor: MazeDescriptor) => void): () => void {
      return adapter.addPopStateListener(() => {
        const rawPath = adapter.getPathname();
        const parsed = parseHistoryState(adapter.getState());
        const hasSameSessionState = parsed !== null && parsed.__mazeSessionId === sessionId;
        const nextIdx = hasSameSessionState ? parsed.__mazeNavIdx : index;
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
            return;
          }
        }

        index = nextIdx;
        setStackEntry(index, descriptor.path);
        if (rawPath !== descriptor.path) {
          adapter.replaceState(makeState(index), descriptor.path);
        }
        listener(descriptor);
      });
    },

    syncFromLocation(): MazeDescriptor {
      expectedProgrammaticBack = null;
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
      return descriptor;
    },
  };
}
