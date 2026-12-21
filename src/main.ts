import './index.css';
import { EndlessProgressTracker } from './app/endlessProgress';
import { createRouter } from './app/router';
import { MazeEngine } from './engine/MazeEngine';
import { detectMobileDevice } from './engine/mobileTilt';
import { ScreenWakeLock } from './engine/wakeLock';
import { parseEndlessSeedTier } from './maze/generator';
import { createOverlays } from './ui/overlays';

function parseEndlessSeedTierFromPath(path: string): number {
  const match = path.match(/^\/endless\/([^/]+)$/);
  return match ? parseEndlessSeedTier(match[1]) : 0;
}

function bootstrap(): void {
  const root = document.getElementById('root');
  if (!root) return;

  const isMobile = detectMobileDevice();
  const initialReady = !isMobile;
  let isReady = initialReady;
  let isOrientationBlocked = false;

  const router = createRouter();
  const initialDescriptor = router.init();
  const endlessProgress = new EndlessProgressTracker();
  const wakeLock = new ScreenWakeLock(isMobile);
  let engine: MazeEngine | null = null;
  const overlays = createOverlays(
    root,
    isMobile,
    () => {
      router.goBack();
    },
    (nx, ny) => {
      engine?.setMobileJoystick(nx, ny);
    },
    () => {
      if (!engine) return;
      overlays.setAudioMuted(engine.toggleAudioMuted());
    },
  );
  overlays.setCanGoBack(router.canGoBack());
  overlays.setEndlessRun(
    endlessProgress.syncFromPath(
      initialDescriptor.path,
      'init',
      parseEndlessSeedTierFromPath(initialDescriptor.path),
    ),
  );

  const mazeEngine = new MazeEngine({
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
    onMobileModeChange: (mode) => {
      overlays.setMobileControlMode(mode);
    },
  });
  engine = mazeEngine;
  overlays.setMobileControlMode(mazeEngine.getMobileControlMode());
  overlays.setAudioMuted(mazeEngine.isAudioMuted());

  const syncOrientation = () => {
    if (!isMobile) return;
    const nextBlocked = window.innerWidth > window.innerHeight;
    const changed = nextBlocked !== isOrientationBlocked;
    isOrientationBlocked = nextBlocked;
    overlays.setOrientationBlocked(isOrientationBlocked);
    if (isOrientationBlocked) {
      mazeEngine.pause();
      void wakeLock.release();
    } else if (changed) {
      mazeEngine.resume();
      if (isReady) {
        void wakeLock.acquire();
      }
    }
  };
  syncOrientation();
  window.addEventListener('resize', syncOrientation, { passive: true });
  window.addEventListener('orientationchange', syncOrientation, { passive: true });

  const handleFirstTap = () => {
    if (!isMobile || window.innerWidth > window.innerHeight) return;
    window.removeEventListener('click', handleFirstTap);
    mazeEngine.unlockAudio();
    void mazeEngine.setReady().then(() => {
      isReady = true;
      overlays.setReady(true);
      if (!isOrientationBlocked) {
        void wakeLock.acquire();
      }
    });
  };
  const onFirstDesktopGesture = () => {
    window.removeEventListener('pointerdown', onFirstDesktopGesture);
    window.removeEventListener('keydown', onFirstDesktopGesture);
    mazeEngine.unlockAudio();
  };
  if (isMobile) {
    window.addEventListener('click', handleFirstTap);
  } else {
    window.addEventListener('pointerdown', onFirstDesktopGesture);
    window.addEventListener('keydown', onFirstDesktopGesture);
  }

  const onVisibilityChange = () => {
    if (isReady && !isOrientationBlocked) {
      wakeLock.handleVisibilityChange();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const stopPopState = router.subscribe((descriptor, direction) => {
    overlays.setEndlessRun(
      endlessProgress.syncFromPath(
        descriptor.path,
        'history',
        parseEndlessSeedTierFromPath(descriptor.path),
      ),
    );
    mazeEngine.navigateFromHistory(descriptor, direction);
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
    } else if (event.code === 'KeyM') {
      event.preventDefault();
      overlays.setAudioMuted(mazeEngine.toggleAudioMuted());
    }
  };

  const cleanup = () => {
    stopPopState();
    stopHistoryChange();
    window.removeEventListener('resize', syncOrientation);
    window.removeEventListener('orientationchange', syncOrientation);
    window.removeEventListener('click', handleFirstTap);
    window.removeEventListener('pointerdown', onFirstDesktopGesture);
    window.removeEventListener('keydown', onFirstDesktopGesture);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
    wakeLock.dispose();
    mazeEngine.dispose();
    overlays.dispose();
  };

  const onPageHide = (event: PageTransitionEvent) => {
    if (event.persisted) {
      mazeEngine.pause();
      void wakeLock.release();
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
    mazeEngine.navigateToPath(restored);
    overlays.setCanGoBack(router.canGoBack());
    if (!isOrientationBlocked) {
      mazeEngine.resume();
      if (isReady) {
        void wakeLock.acquire();
      }
    }
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
}

bootstrap();
