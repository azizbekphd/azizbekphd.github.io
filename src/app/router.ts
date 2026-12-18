import { randomSeed } from '../maze/routing';

export function getInitialPath(): string {
  const pathname = window.location.pathname;
  if (pathname === '/endless') {
    const seed = randomSeed();
    const target = `/endless/${seed}`;
    window.history.replaceState(null, '', target);
    return target;
  }
  return pathname;
}

export function navigate(path: string, replace = false): void {
  if (window.location.pathname === path) return;
  if (replace) {
    window.history.replaceState(null, '', path);
  } else {
    window.history.pushState(null, '', path);
  }
}

export function onPopState(listener: (path: string) => void): () => void {
  const handler = () => {
    listener(window.location.pathname);
  };
  window.addEventListener('popstate', handler);
  return () => {
    window.removeEventListener('popstate', handler);
  };
}
