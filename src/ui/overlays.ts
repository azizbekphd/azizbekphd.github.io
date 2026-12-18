export interface AppOverlays {
  canvas: HTMLCanvasElement;
  setReady: (ready: boolean) => void;
  setOrientationBlocked: (isLandscape: boolean) => void;
  dispose: () => void;
}

export function createOverlays(root: HTMLElement, isMobile: boolean): AppOverlays {
  const shell = document.createElement('div');
  shell.className = 'maze-shell';

  const canvas = document.createElement('canvas');
  canvas.className = 'maze-canvas';
  shell.appendChild(canvas);

  const tapOverlay = document.createElement('div');
  tapOverlay.className = isMobile ? 'tap-overlay' : 'tap-overlay is-hidden';

  const tapSubtitle = document.createElement('div');
  tapSubtitle.className = 'tap-overlay__subtitle';
  tapSubtitle.textContent = 'INTERACTIVE PORTFOLIO';

  const tapTitle = document.createElement('div');
  tapTitle.className = 'tap-overlay__title';
  tapTitle.textContent = 'TAP TO ENTER';

  tapOverlay.append(tapSubtitle, tapTitle);
  shell.appendChild(tapOverlay);

  const orientationOverlay = document.createElement('div');
  orientationOverlay.className = 'orientation-overlay is-hidden';

  const icon = document.createElement('div');
  icon.className = 'orientation-overlay__icon';
  icon.textContent = '📱';

  const heading = document.createElement('h2');
  heading.textContent = 'Please rotate to Portrait';

  const desc = document.createElement('p');
  desc.textContent = 'Experience optimized for vertical viewing';

  orientationOverlay.append(icon, heading, desc);
  shell.appendChild(orientationOverlay);

  root.replaceChildren(shell);

  let ready = !isMobile;
  let landscape = false;

  const syncClasses = () => {
    const showOrientation = isMobile && landscape;
    const showTap = isMobile && !landscape && !ready;
    orientationOverlay.classList.toggle('is-hidden', !showOrientation);
    tapOverlay.classList.toggle('is-hidden', !showTap);
  };

  syncClasses();

  return {
    canvas,
    setReady(nextReady: boolean) {
      ready = nextReady;
      syncClasses();
    },
    setOrientationBlocked(nextLandscape: boolean) {
      landscape = nextLandscape;
      syncClasses();
    },
    dispose() {
      shell.remove();
    },
  };
}
