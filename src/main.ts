import './index.css';
import { createRouter } from './app/router';
import { MazeEngine } from './engine/MazeEngine';
import { createOverlays } from './ui/overlays';

function bootstrap(): void {
  const root = document.getElementById('root');
  if (!root) return;

  const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  const initialReady = !isMobile;

  const overlays = createOverlays(root, isMobile);
  const router = createRouter();
  const initialDescriptor = router.init();

  const engine = new MazeEngine({
    canvas: overlays.canvas,
    initialDescriptor,
    isMobile,
    initialReady,
    onNavigate: (path, fromPath) => router.navigate(path, fromPath),
  });

  const syncOrientation = () => {
    if (!isMobile) return;
    overlays.setOrientationBlocked(window.innerWidth > window.innerHeight);
  };
  syncOrientation();
  window.addEventListener('resize', syncOrientation, { passive: true });
  window.addEventListener('orientationchange', syncOrientation, { passive: true });

  const handleFirstTap = () => {
    if (!isMobile || window.innerWidth > window.innerHeight) return;
    window.removeEventListener('click', handleFirstTap);
    void engine.setReady().then(() => {
      overlays.setReady(true);
    });
  };
  if (isMobile) {
    window.addEventListener('click', handleFirstTap);
  }

  const stopPopState = router.subscribe((descriptor) => {
    engine.navigateToPath(descriptor);
  });

  const cleanup = () => {
    stopPopState();
    window.removeEventListener('resize', syncOrientation);
    window.removeEventListener('orientationchange', syncOrientation);
    window.removeEventListener('click', handleFirstTap);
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
    engine.resume();
  };

  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
}

bootstrap();
