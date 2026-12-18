export interface AppOverlays {
  canvas: HTMLCanvasElement;
  setReady: (ready: boolean) => void;
  setOrientationBlocked: (isLandscape: boolean) => void;
  dispose: () => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const HIDE_TRANSITION_MS = 300;

interface OverlaySlot {
  el: HTMLElement;
  visible: boolean;
  hideTimer: number | null;
}

function createSvgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      el.setAttribute(key, value);
    }
  }
  return el;
}

function createCornerBrackets(): HTMLSpanElement[] {
  return (['tl', 'tr', 'bl', 'br'] as const).map((corner) => {
    const span = document.createElement('span');
    span.className = `overlay-corner overlay-corner--${corner}`;
    span.setAttribute('aria-hidden', 'true');
    return span;
  });
}

function createTapEmblemSvg(): SVGSVGElement {
  const svg = createSvgElement('svg', {
    viewBox: '0 0 96 96',
    width: '96',
    height: '96',
    'aria-hidden': 'true',
  });

  const defs = createSvgElement('defs');

  const glowGrad = createSvgElement('radialGradient', {
    id: 'maze-ball-glow',
    cx: '50%',
    cy: '50%',
    r: '50%',
  });
  glowGrad.append(
    createSvgElement('stop', { offset: '0%', 'stop-color': '#29c7ff', 'stop-opacity': '0.36' }),
    createSvgElement('stop', { offset: '60%', 'stop-color': '#29c7ff', 'stop-opacity': '0.08' }),
    createSvgElement('stop', { offset: '100%', 'stop-color': '#29c7ff', 'stop-opacity': '0' }),
  );

  const chromeGrad = createSvgElement('radialGradient', {
    id: 'maze-ball-chrome',
    cx: '35%',
    cy: '32%',
    r: '68%',
  });
  chromeGrad.append(
    createSvgElement('stop', { offset: '0%', 'stop-color': '#eef4ff' }),
    createSvgElement('stop', { offset: '28%', 'stop-color': '#8b9bb0' }),
    createSvgElement('stop', { offset: '68%', 'stop-color': '#2c3543' }),
    createSvgElement('stop', { offset: '100%', 'stop-color': '#526278' }),
  );

  defs.append(glowGrad, chromeGrad);

  const glowDisc = createSvgElement('circle', {
    cx: '48',
    cy: '48',
    r: '25',
    fill: 'url(#maze-ball-glow)',
  });

  const outerRing = createSvgElement('circle', {
    class: 'emblem-ring',
    cx: '48',
    cy: '48',
    r: '42',
    fill: 'none',
    stroke: 'rgba(41, 199, 255, 0.45)',
    'stroke-width': '1.25',
    'stroke-dasharray': '14 8 4 8',
    'stroke-linecap': 'round',
  });

  const innerRing = createSvgElement('circle', {
    cx: '48',
    cy: '48',
    r: '32',
    fill: 'none',
    stroke: 'rgba(152, 186, 224, 0.2)',
    'stroke-width': '1',
  });

  const ticks = [
    { x1: '48', y1: '12', x2: '48', y2: '17' },
    { x1: '48', y1: '79', x2: '48', y2: '84' },
    { x1: '12', y1: '48', x2: '17', y2: '48' },
    { x1: '79', y1: '48', x2: '84', y2: '48' },
  ].map((coords) =>
    createSvgElement('line', {
      ...coords,
      stroke: 'rgba(41, 199, 255, 0.55)',
      'stroke-width': '1.25',
      'stroke-linecap': 'round',
    }),
  );

  const ballGroup = createSvgElement('g', { class: 'emblem-ball' });
  const sphere = createSvgElement('circle', {
    cx: '48',
    cy: '48',
    r: '15.5',
    fill: 'url(#maze-ball-chrome)',
    stroke: 'rgba(214, 232, 255, 0.35)',
    'stroke-width': '0.9',
  });
  const grooveH = createSvgElement('path', {
    d: 'M 32.8 48 Q 48 52.8 63.2 48',
    fill: 'none',
    stroke: 'rgba(10, 14, 20, 0.72)',
    'stroke-width': '1.15',
  });
  const grooveV = createSvgElement('path', {
    d: 'M 48 32.8 Q 52.8 48 48 63.2',
    fill: 'none',
    stroke: 'rgba(10, 14, 20, 0.72)',
    'stroke-width': '1.15',
  });
  const glint = createSvgElement('circle', {
    cx: '42.5',
    cy: '42.2',
    r: '2.2',
    fill: 'rgba(255, 255, 255, 0.85)',
  });
  ballGroup.append(sphere, grooveH, grooveV, glint);

  svg.append(defs, glowDisc, outerRing, innerRing, ...ticks, ballGroup);
  return svg;
}

function createTiltHintSvg(): SVGSVGElement {
  const svg = createSvgElement('svg', {
    viewBox: '0 0 16 16',
    width: '16',
    height: '16',
    'aria-hidden': 'true',
  });
  const frame = createSvgElement('rect', {
    x: '4.5',
    y: '1.75',
    width: '7',
    height: '12.5',
    rx: '1.5',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.25',
    transform: 'rotate(-14 8 8)',
  });
  const leftChevron = createSvgElement('path', {
    d: 'M 2.3 5.3 L 1 7 L 2.8 8.3',
    fill: 'none',
    stroke: '#29c7ff',
    'stroke-width': '1.25',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  });
  const rightChevron = createSvgElement('path', {
    d: 'M 13.7 7.7 L 15 9.4 L 13.2 10.7',
    fill: 'none',
    stroke: '#29c7ff',
    'stroke-width': '1.25',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  });
  svg.append(frame, leftChevron, rightChevron);
  return svg;
}

function createOrientationEmblemSvg(): SVGSVGElement {
  const svg = createSvgElement('svg', {
    viewBox: '0 0 76 76',
    width: '76',
    height: '76',
    'aria-hidden': 'true',
  });

  const defs = createSvgElement('defs');
  const chassisGrad = createSvgElement('linearGradient', {
    id: 'maze-orient-chassis',
    x1: '0%',
    y1: '0%',
    x2: '100%',
    y2: '100%',
  });
  chassisGrad.append(
    createSvgElement('stop', { offset: '0%', 'stop-color': '#2b3442' }),
    createSvgElement('stop', { offset: '100%', 'stop-color': '#141922' }),
  );
  defs.append(chassisGrad);

  const outerGuide = createSvgElement('circle', {
    cx: '38',
    cy: '38',
    r: '34',
    fill: 'none',
    stroke: 'rgba(152, 186, 224, 0.2)',
    'stroke-width': '1',
    'stroke-dasharray': '6 5',
  });

  const arrowArc = createSvgElement('path', {
    d: 'M 38 9 A 29 29 0 0 1 65.5 29',
    fill: 'none',
    stroke: 'rgba(41, 199, 255, 0.65)',
    'stroke-width': '1.35',
    'stroke-linecap': 'round',
  });

  const arrowHead = createSvgElement('path', {
    d: 'M 61.5 27.5 L 65.8 29.6 L 67 25.2',
    fill: 'none',
    stroke: '#29c7ff',
    'stroke-width': '1.35',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  });

  const phoneGroup = createSvgElement('g', { class: 'orient-phone' });
  const body = createSvgElement('rect', {
    x: '26',
    y: '18',
    width: '24',
    height: '40',
    rx: '4',
    fill: 'url(#maze-orient-chassis)',
    stroke: 'rgba(152, 186, 224, 0.52)',
    'stroke-width': '1.35',
  });
  const screen = createSvgElement('rect', {
    x: '29',
    y: '23',
    width: '18',
    height: '30',
    rx: '1.5',
    fill: 'rgba(10, 14, 20, 0.88)',
    stroke: 'rgba(41, 199, 255, 0.28)',
    'stroke-width': '0.9',
  });
  const speaker = createSvgElement('line', {
    x1: '35',
    y1: '20.6',
    x2: '41',
    y2: '20.6',
    stroke: 'rgba(152, 186, 224, 0.48)',
    'stroke-width': '1.2',
    'stroke-linecap': 'round',
  });
  const dot = createSvgElement('circle', {
    cx: '38',
    cy: '38',
    r: '3',
    fill: '#29c7ff',
  });
  phoneGroup.append(body, screen, speaker, dot);

  svg.append(defs, outerGuide, arrowArc, arrowHead, phoneGroup);
  return svg;
}

function initOverlaySlot(el: HTMLElement, initialVisible: boolean): OverlaySlot {
  el.classList.toggle('is-visible', initialVisible);
  el.classList.toggle('is-gone', !initialVisible);
  el.setAttribute('aria-hidden', initialVisible ? 'false' : 'true');
  return { el, visible: initialVisible, hideTimer: null };
}

function setOverlayVisible(slot: OverlaySlot, nextVisible: boolean): void {
  if (slot.visible === nextVisible) return;
  slot.visible = nextVisible;

  if (slot.hideTimer !== null) {
    window.clearTimeout(slot.hideTimer);
    slot.hideTimer = null;
  }

  if (nextVisible) {
    if (slot.el.classList.contains('is-gone')) {
      slot.el.classList.remove('is-gone');
      void slot.el.offsetWidth;
    }
    slot.el.setAttribute('aria-hidden', 'false');
    slot.el.classList.add('is-visible');
  } else {
    slot.el.classList.remove('is-visible');
    slot.el.setAttribute('aria-hidden', 'true');
    slot.hideTimer = window.setTimeout(() => {
      slot.hideTimer = null;
      if (!slot.visible) {
        slot.el.classList.add('is-gone');
      }
    }, HIDE_TRANSITION_MS);
  }
}

export function createOverlays(root: HTMLElement, isMobile: boolean): AppOverlays {
  const shell = document.createElement('div');
  shell.className = 'maze-shell';

  const canvas = document.createElement('canvas');
  canvas.className = 'maze-canvas';
  shell.appendChild(canvas);

  if (!isMobile) {
    root.replaceChildren(shell);
    return {
      canvas,
      setReady() {},
      setOrientationBlocked() {},
      dispose() {
        shell.remove();
      },
    };
  }

  const tapOverlay = document.createElement('div');
  tapOverlay.className = 'mobile-overlay tap-overlay';
  tapOverlay.setAttribute('role', 'dialog');
  tapOverlay.setAttribute('aria-modal', 'true');
  tapOverlay.setAttribute('aria-label', 'Tap to enter');

  const tapCard = document.createElement('div');
  tapCard.className = 'overlay-card overlay-card--tap';

  const tapEmblem = document.createElement('div');
  tapEmblem.className = 'tap-overlay__emblem';
  tapEmblem.setAttribute('aria-hidden', 'true');
  tapEmblem.appendChild(createTapEmblemSvg());

  const tapCta = document.createElement('div');
  tapCta.className = 'tap-overlay__cta';
  const tapTitle = document.createElement('span');
  tapTitle.className = 'tap-overlay__title';
  tapTitle.textContent = 'TAP TO ENTER';
  tapCta.appendChild(tapTitle);

  const divider = document.createElement('div');
  divider.className = 'overlay-divider';
  divider.setAttribute('aria-hidden', 'true');

  const tapHint = document.createElement('div');
  tapHint.className = 'tap-overlay__hint';
  const tapHintText = document.createElement('span');
  tapHintText.textContent = 'TILT DEVICE TO STEER';
  tapHint.append(createTiltHintSvg(), tapHintText);

  tapCard.append(
    ...createCornerBrackets(),
    tapEmblem,
    tapCta,
    divider,
    tapHint,
  );
  tapOverlay.appendChild(tapCard);

  const orientationOverlay = document.createElement('div');
  orientationOverlay.className = 'mobile-overlay orientation-overlay';
  orientationOverlay.setAttribute('role', 'alertdialog');
  orientationOverlay.setAttribute('aria-modal', 'true');
  orientationOverlay.setAttribute('aria-label', 'Rotate to portrait');

  const orientCard = document.createElement('div');
  orientCard.className = 'overlay-card overlay-card--orientation';

  const orientEmblem = document.createElement('div');
  orientEmblem.className = 'orientation-overlay__emblem';
  orientEmblem.setAttribute('aria-hidden', 'true');
  orientEmblem.appendChild(createOrientationEmblemSvg());

  const orientCopy = document.createElement('div');
  orientCopy.className = 'orientation-overlay__copy';

  const orientEyebrow = document.createElement('div');
  orientEyebrow.className = 'orientation-overlay__eyebrow';
  const orientDot = document.createElement('span');
  orientDot.className = 'status-dot status-dot--warn';
  orientDot.setAttribute('aria-hidden', 'true');
  const orientEyebrowText = document.createElement('span');
  orientEyebrowText.textContent = 'PORTRAIT LOCK';
  orientEyebrow.append(orientDot, orientEyebrowText);

  const orientHeading = document.createElement('h2');
  orientHeading.textContent = 'ROTATE TO PORTRAIT';

  const orientDesc = document.createElement('p');
  orientDesc.textContent = 'Tilt controls are calibrated for vertical grip.';

  orientCopy.append(orientEyebrow, orientHeading, orientDesc);
  orientCard.append(...createCornerBrackets(), orientEmblem, orientCopy);
  orientationOverlay.appendChild(orientCard);

  shell.append(tapOverlay, orientationOverlay);
  root.replaceChildren(shell);

  let ready = false;
  let landscape = false;
  const tapSlot = initOverlaySlot(tapOverlay, true);
  const orientationSlot = initOverlaySlot(orientationOverlay, false);

  const syncVisibility = () => {
    setOverlayVisible(orientationSlot, landscape);
    setOverlayVisible(tapSlot, !landscape && !ready);
  };

  return {
    canvas,
    setReady(nextReady: boolean) {
      ready = nextReady;
      syncVisibility();
    },
    setOrientationBlocked(nextLandscape: boolean) {
      landscape = nextLandscape;
      syncVisibility();
    },
    dispose() {
      if (tapSlot.hideTimer !== null) {
        window.clearTimeout(tapSlot.hideTimer);
        tapSlot.hideTimer = null;
      }
      if (orientationSlot.hideTimer !== null) {
        window.clearTimeout(orientationSlot.hideTimer);
        orientationSlot.hideTimer = null;
      }
      shell.remove();
    },
  };
}
