import './index.css';
import { createRouter } from './app/router';
import { MazeEngine } from './engine/MazeEngine';
import { createOverlays } from './ui/overlays';

function bootstrap(): void {
  const root = document.getElementById('root');
  if (!root) return;

  const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  const initialReady = !isMobile;
  let isReady = initialReady;
  let isOrientationBlocked = false;

  const router = createRouter();
  const initialDescriptor = router.init();
  const overlays = createOverlays(root, isMobile, () => {
    router.goBack();
  });
  overlays.setCanGoBack(router.canGoBack());

  const engine = new MazeEngine({
    canvas: overlays.canvas,
    initialDescriptor,
    isMobile,
    initialReady,
    onNavigate: (path, fromPath) => router.navigate(path, fromPath),
    onKeyProgress: (collected, total, justCollected) => {
      overlays.setKeyProgress(collected, total, justCollected);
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
    engine.navigateToPath(router.syncFromLocation());
    overlays.setCanGoBack(router.canGoBack());
    engine.resume();
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
}

bootstrap();
