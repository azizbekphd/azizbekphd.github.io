import './index.css';
import { EndlessProgressTracker } from './app/endlessProgress';
import { createRouter } from './app/router';
import { MazeEngine } from './engine/MazeEngine';
import { parseEndlessSeedTier } from './maze/generator';
import { createOverlays } from './ui/overlays';

function parseEndlessSeedTierFromPath(path: string): number {
  const match = path.match(/^\/endless\/([^/]+)$/);
  return match ? parseEndlessSeedTier(match[1]) : 0;
}

function bootstrap(): void {
  const root = document.getElementById('root');
  if (!root) return;

  const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  const initialReady = !isMobile;
  let isReady = initialReady;
  let isOrientationBlocked = false;

  const router = createRouter();
  const initialDescriptor = router.init();
  const endlessProgress = new EndlessProgressTracker();
  const overlays = createOverlays(root, isMobile, () => {
    router.goBack();
  });
  overlays.setCanGoBack(router.canGoBack());
  overlays.setEndlessRun(
    endlessProgress.syncFromPath(
      initialDescriptor.path,
      'init',
      parseEndlessSeedTierFromPath(initialDescriptor.path),
    ),
  );

  const engine = new MazeEngine({
    canvas: overlays.canvas,
    initialDescriptor,
    isMobile,
    initialReady,
    onNavigate: (path, fromPath, reason) => {
      router.navigate(path, fromPath);
      overlays.setEndlessRun(
        endlessProgress.syncFromPath(
          path,
          reason ?? 'portal',
          parseEndlessSeedTierFromPath(path),
        ),
      );
    },
    onKeyProgress: (collected, total, justCollected) => {
      overlays.setKeyProgress(collected, total, justCollected);
    },
    getNextEndlessTier: () => endlessProgress.getNextEndlessTier(),
    onRunTimerTick: (elapsedMs) => {
      endlessProgress.setElapsedMs(elapsedMs);
      overlays.setEndlessTimer(elapsedMs);
    },
  });

  const syncOrientation = () => {
    if (!isMobile) return;
    isOrientationBlocked = window.innerWidth > window.innerHeight;
    overlays.setOrientationBlocked(isOrientationBlocked);
  };
  syncOrientation();
  window.addEventListener('resize', syncOrientation, { passive: true });
  window.addEventListener('orientationchange', syncOrientation, { passive: true });

  const handleFirstTap = () => {
    if (!isMobile || window.innerWidth > window.innerHeight) return;
    window.removeEventListener('click', handleFirstTap);
    void engine.setReady().then(() => {
      isReady = true;
      overlays.setReady(true);
    });
  };
  if (isMobile) {
    window.addEventListener('click', handleFirstTap);
  }

  const stopPopState = router.subscribe((descriptor, direction) => {
    overlays.setEndlessRun(
      endlessProgress.syncFromPath(
        descriptor.path,
        'history',
        parseEndlessSeedTierFromPath(descriptor.path),
      ),
    );
    engine.navigateFromHistory(descriptor, direction);
  });

  const stopHistoryChange = router.onHistoryChange((canGoBack) => {
    overlays.setCanGoBack(canGoBack);
  });

  const onKeyDown = (event: KeyboardEvent) => {
    if (
      !isReady ||
      isOrientationBlocked ||
      event.defaultPrevented ||
      event.repeat ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey
    ) {
      return;
    }

    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }

    if ((event.key === 'Backspace' || event.key === 'Escape') && router.canGoBack()) {
      event.preventDefault();
      router.goBack();
    }
  };

  const cleanup = () => {
    stopPopState();
    stopHistoryChange();
    window.removeEventListener('resize', syncOrientation);
    window.removeEventListener('orientationchange', syncOrientation);
    window.removeEventListener('click', handleFirstTap);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
    engine.dispose();
    overlays.dispose();
  };

  const onPageHide = (event: PageTransitionEvent) => {
    if (event.persisted) {
      engine.pause();
      return;
    }
    cleanup();
  };

  const onPageShow = (event: PageTransitionEvent) => {
    if (!event.persisted) return;
    syncOrientation();
    const restored = router.syncFromLocation();
    overlays.setEndlessRun(
      endlessProgress.syncFromPath(
        restored.path,
        'init',
        parseEndlessSeedTierFromPath(restored.path),
      ),
    );
    engine.navigateToPath(restored);
    overlays.setCanGoBack(router.canGoBack());
    engine.resume();
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
}

bootstrap();
