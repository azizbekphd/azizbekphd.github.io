import './index.css';
import { getInitialPath, navigate, onPopState } from './app/router';
import { MazeEngine } from './engine/MazeEngine';
import { mazeFromPath } from './maze/routing';
import { createOverlays } from './ui/overlays';

function bootstrap(): void {
  const root = document.getElementById('root');
  if (!root) return;

  const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  const initialReady = !isMobile;

  const overlays = createOverlays(root, isMobile);
  const initialDescriptor = mazeFromPath(getInitialPath());

  const engine = new MazeEngine({
    canvas: overlays.canvas,
    initialDescriptor,
    isMobile,
    initialReady,
    onNavigate: (path, replace) => navigate(path, replace),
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

  const stopPopState = onPopState((path) => {
    const normalized = path === '/endless' ? getInitialPath() : path;
    engine.navigateToPath(normalized);
  });

  window.addEventListener(
    'pagehide',
    () => {
      stopPopState();
      window.removeEventListener('resize', syncOrientation);
      window.removeEventListener('orientationchange', syncOrientation);
      window.removeEventListener('click', handleFirstTap);
      engine.dispose();
      overlays.dispose();
    },
    { once: true },
  );
}

bootstrap();
