import { formatRunTime, type EndlessRunSnapshot } from '../app/endlessProgress';
import type { MobileControlMode } from '../engine/InputController';
import { mapJoystickOffset, type JoystickSample } from '../engine/mobileTilt';

export interface AppOverlays {
  canvas: HTMLCanvasElement;
  setReady: (ready: boolean) => void;
  setOrientationBlocked: (isLandscape: boolean) => void;
  setCanGoBack: (canGoBack: boolean) => void;
  setKeyProgress: (collected: number, total: number, justCollected: boolean) => void;
  setEndlessRun: (snapshot: EndlessRunSnapshot) => void;
  setEndlessTimer: (elapsedMs: number) => void;
  setMobileControlMode: (mode: MobileControlMode) => void;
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

function createBackArrowSvg(): SVGSVGElement {
  const svg = createSvgElement('svg', {
    class: 'nav-back-btn__icon',
    viewBox: '0 0 16 16',
    width: '16',
    height: '16',
    fill: 'none',
    'aria-hidden': 'true',
  });
  const path = createSvgElement('path', {
    d: 'M10 3.25L5.25 8L10 12.75M5.75 8H13',
    stroke: 'currentColor',
    'stroke-width': '1.6',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  });
  svg.appendChild(path);
  return svg;
}

function createPadlockSvg(): SVGSVGElement {
  const svg = createSvgElement('svg', {
    class: 'key-hud__lock',
    viewBox: '0 0 16 16',
    width: '15',
    height: '15',
    fill: 'none',
    'aria-hidden': 'true',
  });
  const shackle = createSvgElement('path', {
    class: 'key-hud__shackle',
    d: 'M5.1 7.2V5.3C5.1 3.53 6.4 2.1 8 2.1C9.6 2.1 10.9 3.53 10.9 5.3V7.2',
    stroke: 'currentColor',
    'stroke-width': '1.5',
    'stroke-linecap': 'round',
  });
  const body = createSvgElement('rect', {
    x: '3.2',
    y: '7',
    width: '9.6',
    height: '7',
    rx: '1.6',
    fill: 'currentColor',
    'fill-opacity': '0.2',
    stroke: 'currentColor',
    'stroke-width': '1.35',
  });
  const keyholeDot = createSvgElement('circle', {
    cx: '8',
    cy: '10.1',
    r: '1.1',
    fill: 'currentColor',
  });
  const keyholeStem = createSvgElement('rect', {
    x: '7.45',
    y: '10.4',
    width: '1.1',
    height: '2.1',
    rx: '0.5',
    fill: 'currentColor',
  });
  svg.append(shackle, body, keyholeDot, keyholeStem);
  return svg;
}

function createKeyIconSvg(): SVGSVGElement {
  const svg = createSvgElement('svg', {
    class: 'key-hud__icon',
    viewBox: '0 0 20 20',
    width: '18',
    height: '18',
    fill: 'none',
    'aria-hidden': 'true',
  });
  const shape = createSvgElement('path', {
    d: 'M9.05 8.85A3.8 3.8 0 1 0 9.05 11.15H12.9V13.35H14.55V11.15H15.85V14.35H17.75V8.85H9.05ZM5.5 11.75A1.75 1.75 0 1 1 5.5 8.25A1.75 1.75 0 0 1 5.5 11.75Z',
    'fill-rule': 'evenodd',
    'clip-rule': 'evenodd',
    fill: 'currentColor',
    stroke: 'currentColor',
    'stroke-width': '0.35',
    'stroke-linejoin': 'round',
  });
  svg.appendChild(shape);
  return svg;
}

function createCalibrateReticleSvg(): SVGSVGElement {
  const svg = createSvgElement('svg', {
    class: 'tilt-cal-btn__icon',
    viewBox: '0 0 20 20',
    width: '20',
    height: '20',
    fill: 'none',
    'aria-hidden': 'true',
  });
  const ring = createSvgElement('circle', {
    cx: '10',
    cy: '10',
    r: '5.5',
    stroke: 'currentColor',
    'stroke-width': '1.4',
  });
  const dot = createSvgElement('circle', {
    cx: '10',
    cy: '10',
    r: '1.5',
    fill: 'currentColor',
  });
  const ticks = createSvgElement('path', {
    d: 'M10 1.8V4.4M10 15.6V18.2M1.8 10H4.4M15.6 10H18.2',
    stroke: 'currentColor',
    'stroke-width': '1.4',
    'stroke-linecap': 'round',
  });
  svg.append(ring, ticks, dot);
  return svg;
}

function createJoystickDialSvg(): SVGSVGElement {
  const svg = createSvgElement('svg', {
    class: 'touch-joystick__dial',
    viewBox: '0 0 120 120',
    width: '120',
    height: '120',
    fill: 'none',
    'aria-hidden': 'true',
  });
  const outer = createSvgElement('circle', {
    cx: '60',
    cy: '60',
    r: '52',
    stroke: 'rgba(152, 186, 224, 0.24)',
    'stroke-width': '1',
    'stroke-dasharray': '10 8',
  });
  const inner = createSvgElement('circle', {
    cx: '60',
    cy: '60',
    r: '26',
    stroke: 'rgba(41, 199, 255, 0.2)',
    'stroke-width': '1',
  });
  const ticks = createSvgElement('path', {
    d: 'M60 12V20M60 100V108M12 60H20M100 60H108',
    stroke: 'rgba(41, 199, 255, 0.5)',
    'stroke-width': '1.5',
    'stroke-linecap': 'round',
  });
  const chevrons = createSvgElement('path', {
    d: 'M56 26L60 22L64 26M56 94L60 98L64 94M26 56L22 60L26 64M94 56L98 60L94 64',
    stroke: 'rgba(152, 186, 224, 0.42)',
    'stroke-width': '1.25',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  });
  svg.append(outer, inner, ticks, chevrons);
  return svg;
}

export function createOverlays(
  root: HTMLElement,
  isMobile: boolean,
  onBack: () => void,
  onCalibrate?: () => void,
  onJoystick?: (nx: number, ny: number) => void,
): AppOverlays {
  const shell = document.createElement('div');
  shell.className = isMobile ? 'maze-shell maze-shell--mobile' : 'maze-shell';

  const canvas = document.createElement('canvas');
  canvas.className = 'maze-canvas';
  shell.appendChild(canvas);

  const backButton = document.createElement('button');
  backButton.type = 'button';
  backButton.className = 'nav-back-btn';
  backButton.setAttribute('aria-label', 'Go back');
  backButton.title = isMobile ? 'Back' : 'Back (Esc / Backspace)';
  const backLabel = document.createElement('span');
  backLabel.className = 'nav-back-btn__label';
  backLabel.textContent = 'BACK';
  backButton.append(createBackArrowSvg(), backLabel);

  const onBackClick = () => {
    backButton.blur();
    onBack();
  };
  backButton.addEventListener('click', onBackClick);
  shell.appendChild(backButton);

  let canGoBack = false;
  let ready = !isMobile;
  let landscape = false;
  const backSlot = initOverlaySlot(backButton, false);

  const keyHudWrap = document.createElement('div');
  keyHudWrap.className = 'key-hud-wrap';

  const keyHud = document.createElement('div');
  keyHud.className = 'key-hud';
  const keyHudLock = createPadlockSvg();
  const keyHudSlots = document.createElement('div');
  keyHudSlots.className = 'key-hud__slots';
  const keyHudCount = document.createElement('span');
  keyHudCount.className = 'key-hud__count';
  keyHudCount.textContent = '0/0';
  keyHud.append(keyHudLock, keyHudSlots, keyHudCount);

  const keyToast = document.createElement('div');
  keyToast.className = 'key-hud__toast';
  keyHudWrap.append(keyHud, keyToast);
  shell.appendChild(keyHudWrap);

  const keyHudSlot = initOverlaySlot(keyHudWrap, false);

  const setToastVisible = (visible: boolean) => {
    keyToast.classList.toggle('is-visible', visible);
    keyToast.setAttribute('aria-hidden', visible ? 'false' : 'true');
  };
  setToastVisible(false);

  let keyTotal = 0;
  let keySlotEls: HTMLSpanElement[] = [];
  let slotPopTimers: (number | null)[] = [];
  let pulseTimer: number | null = null;
  let toastTimer: number | null = null;
  let sheenFlip = false;

  const clearSlotPopTimers = () => {
    for (let i = 0; i < slotPopTimers.length; i++) {
      const id = slotPopTimers[i];
      if (id !== null) {
        window.clearTimeout(id);
        slotPopTimers[i] = null;
      }
    }
  };

  const clearKeyEffects = () => {
    clearSlotPopTimers();
    if (pulseTimer !== null) {
      window.clearTimeout(pulseTimer);
      pulseTimer = null;
    }
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }
    keyHud.classList.remove('is-pulse-gold', 'is-pulse-emerald', 'is-sheen-a', 'is-sheen-b');
    for (let i = 0; i < keySlotEls.length; i++) {
      keySlotEls[i].classList.remove('is-just-collected');
    }
    setToastVisible(false);
  };

  const syncKeyHudVisibility = () => {
    const keyHudVisible = keyTotal > 0 && ready && !landscape;
    setOverlayVisible(keyHudSlot, keyHudVisible);
    if (!keyHudVisible) {
      setToastVisible(false);
    }
  };

  const setKeyProgress = (collected: number, total: number, justCollected: boolean) => {
    const safeTotal = Math.max(0, total);
    const safeCollected = Math.max(0, Math.min(safeTotal, collected));

    if (safeTotal !== keyTotal) {
      clearSlotPopTimers();
      keyTotal = safeTotal;
      keySlotEls = [];
      slotPopTimers = [];
      const nodes: HTMLSpanElement[] = [];
      for (let i = 0; i < safeTotal; i++) {
        const slot = document.createElement('span');
        slot.className = 'key-hud__slot';
        slot.appendChild(createKeyIconSvg());
        nodes.push(slot);
        keySlotEls.push(slot);
        slotPopTimers.push(null);
      }
      keyHudSlots.replaceChildren(...nodes);
    }

    const isUnlocked = safeTotal > 0 && safeCollected >= safeTotal;
    keyHud.classList.toggle('is-unlocked', isUnlocked);
    keyHudCount.textContent = `${safeCollected}/${safeTotal}`;
    keyHud.setAttribute('aria-label', `Keys ${safeCollected} of ${safeTotal}`);

    for (let i = 0; i < keySlotEls.length; i++) {
      keySlotEls[i].classList.toggle('is-collected', i < safeCollected);
    }

    syncKeyHudVisibility();

    if (!justCollected || safeTotal <= 0) {
      clearKeyEffects();
      return;
    }

    const newlyCollectedIdx = safeCollected - 1;
    if (newlyCollectedIdx >= 0 && newlyCollectedIdx < keySlotEls.length) {
      const slotEl = keySlotEls[newlyCollectedIdx];
      slotEl.classList.add('is-just-collected');
      const prevId = slotPopTimers[newlyCollectedIdx];
      if (prevId !== null) window.clearTimeout(prevId);
      slotPopTimers[newlyCollectedIdx] = window.setTimeout(() => {
        slotPopTimers[newlyCollectedIdx] = null;
        slotEl.classList.remove('is-just-collected');
      }, 650);
    }

    sheenFlip = !sheenFlip;
    keyHud.classList.toggle('is-pulse-gold', !isUnlocked);
    keyHud.classList.toggle('is-pulse-emerald', isUnlocked);
    keyHud.classList.toggle('is-sheen-a', sheenFlip);
    keyHud.classList.toggle('is-sheen-b', !sheenFlip);
    if (pulseTimer !== null) window.clearTimeout(pulseTimer);
    pulseTimer = window.setTimeout(() => {
      pulseTimer = null;
      keyHud.classList.remove('is-pulse-gold', 'is-pulse-emerald', 'is-sheen-a', 'is-sheen-b');
    }, 650);

    keyToast.textContent = isUnlocked ? 'NEXT UNLOCKED' : `KEY ${safeCollected}/${safeTotal}`;
    keyToast.classList.toggle('is-emerald', isUnlocked);
    if (ready && !landscape) {
      setToastVisible(true);
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        toastTimer = null;
        setToastVisible(false);
      }, isUnlocked ? 1900 : 1400);
    }
  };

  const disposeKeyHud = () => {
    clearSlotPopTimers();
    if (pulseTimer !== null) {
      window.clearTimeout(pulseTimer);
      pulseTimer = null;
    }
    if (toastTimer !== null) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (keyHudSlot.hideTimer !== null) {
      window.clearTimeout(keyHudSlot.hideTimer);
      keyHudSlot.hideTimer = null;
    }
  };

  const runHud = document.createElement('div');
  runHud.className = 'run-hud';

  const runLvlItem = document.createElement('span');
  runLvlItem.className = 'run-hud__item';
  const runLvlLabel = document.createElement('span');
  runLvlLabel.className = 'run-hud__label';
  runLvlLabel.textContent = 'LVL';
  const runLvlVal = document.createElement('span');
  runLvlVal.className = 'run-hud__value';
  runLvlVal.textContent = '1';
  const runTierBadge = document.createElement('span');
  runTierBadge.className = 'run-hud__tier is-hidden';
  runTierBadge.textContent = 'T1';
  runLvlItem.append(runLvlLabel, runLvlVal, runTierBadge);

  const runSep1 = document.createElement('span');
  runSep1.className = 'run-hud__sep';
  runSep1.setAttribute('aria-hidden', 'true');

  const runTimerEl = document.createElement('span');
  runTimerEl.className = 'run-hud__timer';
  runTimerEl.textContent = '00:00.0';

  const runSep2 = document.createElement('span');
  runSep2.className = 'run-hud__sep';
  runSep2.setAttribute('aria-hidden', 'true');

  const runBestItem = document.createElement('span');
  runBestItem.className = 'run-hud__item run-hud__best';
  const runBestLabel = document.createElement('span');
  runBestLabel.className = 'run-hud__label';
  runBestLabel.textContent = 'BEST';
  const runBestVal = document.createElement('span');
  runBestVal.className = 'run-hud__value';
  runBestVal.textContent = '0';
  runBestItem.append(runBestLabel, runBestVal);

  runHud.append(runLvlItem, runSep1, runTimerEl, runSep2, runBestItem);
  shell.appendChild(runHud);

  const runHudSlot = initOverlaySlot(runHud, false);
  let runActive = false;
  let lastFormattedTime = '00:00.0';

  const syncRunHudVisibility = () => {
    setOverlayVisible(runHudSlot, runActive && ready && !landscape);
  };

  const setEndlessTimer = (elapsedMs: number) => {
    const formatted = formatRunTime(elapsedMs);
    if (formatted === lastFormattedTime) return;
    lastFormattedTime = formatted;
    runTimerEl.textContent = formatted;
  };

  const setEndlessRun = (snapshot: EndlessRunSnapshot) => {
    runActive = snapshot.active;
    runLvlLabel.textContent = snapshot.streak > 0 ? 'STREAK' : 'LVL';
    runLvlVal.textContent = String(snapshot.streak > 0 ? snapshot.streak : snapshot.levelNumber);
    runTierBadge.textContent = `T${snapshot.tier}`;
    runTierBadge.classList.toggle('is-hidden', snapshot.tier < 1);
    runBestVal.textContent = String(snapshot.bestStreak);
    runBestItem.classList.toggle('is-new-best', snapshot.isNewBest);
    setEndlessTimer(snapshot.elapsedMs);
    syncRunHudVisibility();
  };

  const disposeRunHud = () => {
    if (runHudSlot.hideTimer !== null) {
      window.clearTimeout(runHudSlot.hideTimer);
      runHudSlot.hideTimer = null;
    }
  };

  const syncBackVisibility = () => {
    const backVisible = canGoBack && ready && !landscape;
    backButton.disabled = !backVisible;
    backButton.tabIndex = backVisible ? 0 : -1;
    setOverlayVisible(backSlot, backVisible);
  };
  syncBackVisibility();
  syncKeyHudVisibility();
  syncRunHudVisibility();

  if (!isMobile) {
    root.replaceChildren(shell);
    return {
      canvas,
      setReady() {},
      setOrientationBlocked() {},
      setCanGoBack(nextCanGoBack: boolean) {
        canGoBack = nextCanGoBack;
        syncBackVisibility();
      },
      setKeyProgress,
      setEndlessRun,
      setEndlessTimer,
      setMobileControlMode() {},
      dispose() {
        if (backSlot.hideTimer !== null) {
          window.clearTimeout(backSlot.hideTimer);
          backSlot.hideTimer = null;
        }
        disposeKeyHud();
        disposeRunHud();
        backButton.removeEventListener('click', onBackClick);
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

  tapCard.append(...createCornerBrackets(), tapEmblem, tapCta);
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

  const orientHeading = document.createElement('h2');
  orientHeading.className = 'orientation-overlay__title';
  orientHeading.textContent = 'ROTATE TO PORTRAIT';

  orientCard.append(...createCornerBrackets(), orientEmblem, orientHeading);
  orientationOverlay.appendChild(orientCard);

  const onShellContextMenu = (event: Event) => {
    event.preventDefault();
  };
  shell.addEventListener('contextmenu', onShellContextMenu);

  let mobileMode: MobileControlMode = 'pending';

  const calWrap = document.createElement('div');
  calWrap.className = 'tilt-cal-wrap';

  const calToast = document.createElement('div');
  calToast.className = 'tilt-cal__toast';
  calToast.textContent = 'ZEROED';

  const calButton = document.createElement('button');
  calButton.type = 'button';
  calButton.className = 'tilt-cal-btn';
  calButton.setAttribute('aria-label', 'Calibrate zero tilt');
  calButton.title = 'Calibrate zero tilt';
  calButton.appendChild(createCalibrateReticleSvg());

  calWrap.append(calToast, calButton);

  const joystickWrap = document.createElement('div');
  joystickWrap.className = 'touch-joystick';
  joystickWrap.setAttribute('aria-label', 'Movement joystick');

  const joystickPad = document.createElement('div');
  joystickPad.className = 'touch-joystick__pad';
  const joystickKnob = document.createElement('span');
  joystickKnob.className = 'touch-joystick__knob';
  joystickKnob.setAttribute('aria-hidden', 'true');
  joystickPad.append(createJoystickDialSvg(), joystickKnob);
  joystickWrap.appendChild(joystickPad);

  shell.append(calWrap, joystickWrap, tapOverlay, orientationOverlay);
  root.replaceChildren(shell);

  const calSlot = initOverlaySlot(calWrap, false);
  const joystickSlot = initOverlaySlot(joystickWrap, false);
  const tapSlot = initOverlaySlot(tapOverlay, true);
  const orientationSlot = initOverlaySlot(orientationOverlay, false);

  let activePointerId: number | null = null;
  let joyCenterX = 0;
  let joyCenterY = 0;
  let joyMaxRadius = 1;
  const joyScratch: JoystickSample = { x: 0, y: 0, knobX: 0, knobY: 0 };

  const resetJoystick = () => {
    if (activePointerId !== null) {
      try {
        joystickPad.releasePointerCapture(activePointerId);
      } catch {
        // Ignore if capture already released
      }
      activePointerId = null;
    }
    joystickPad.classList.remove('is-active');
    joystickKnob.style.transform = 'translate3d(0px, 0px, 0px)';
    onJoystick?.(0, 0);
  };

  const updateJoystickFromPointer = (clientX: number, clientY: number) => {
    mapJoystickOffset(clientX - joyCenterX, clientY - joyCenterY, joyMaxRadius, joyScratch);
    joystickKnob.style.transform = `translate3d(${joyScratch.knobX.toFixed(1)}px, ${joyScratch.knobY.toFixed(1)}px, 0)`;
    onJoystick?.(joyScratch.x, joyScratch.y);
  };

  const onJoyPointerDown = (event: PointerEvent) => {
    if (activePointerId !== null || !ready || landscape || mobileMode !== 'joystick') return;
    event.preventDefault();
    event.stopPropagation();
    const rect = joystickPad.getBoundingClientRect();
    joyCenterX = rect.left + rect.width * 0.5;
    joyCenterY = rect.top + rect.height * 0.5;
    joyMaxRadius = rect.width * 0.36;
    activePointerId = event.pointerId;
    try {
      joystickPad.setPointerCapture(event.pointerId);
    } catch {
      // Ignore pointer capture errors on synthetic events
    }
    joystickPad.classList.add('is-active');
    updateJoystickFromPointer(event.clientX, event.clientY);
  };

  const onJoyPointerMove = (event: PointerEvent) => {
    if (event.pointerId !== activePointerId) return;
    event.preventDefault();
    updateJoystickFromPointer(event.clientX, event.clientY);
  };

  const onJoyPointerEnd = (event: PointerEvent) => {
    if (event.pointerId !== activePointerId) return;
    resetJoystick();
  };

  const onJoyBlur = () => {
    resetJoystick();
  };

  joystickPad.addEventListener('pointerdown', onJoyPointerDown);
  joystickPad.addEventListener('pointermove', onJoyPointerMove);
  joystickPad.addEventListener('pointerup', onJoyPointerEnd);
  joystickPad.addEventListener('pointercancel', onJoyPointerEnd);
  joystickPad.addEventListener('lostpointercapture', onJoyPointerEnd);
  window.addEventListener('blur', onJoyBlur);

  let calPulseTimer: number | null = null;
  let calToastTimer: number | null = null;
  let calPulseFlip = false;

  const setCalToastVisible = (visible: boolean) => {
    calToast.classList.toggle('is-visible', visible);
    calToast.setAttribute('aria-hidden', visible ? 'false' : 'true');
  };
  setCalToastVisible(false);

  const onCalClick = (event: MouseEvent) => {
    event.stopPropagation();
    calButton.blur();
    onCalibrate?.();

    calPulseFlip = !calPulseFlip;
    calButton.classList.toggle('is-pulse-a', calPulseFlip);
    calButton.classList.toggle('is-pulse-b', !calPulseFlip);
    if (calPulseTimer !== null) window.clearTimeout(calPulseTimer);
    calPulseTimer = window.setTimeout(() => {
      calPulseTimer = null;
      calButton.classList.remove('is-pulse-a', 'is-pulse-b');
    }, 560);

    if (ready && !landscape && mobileMode === 'motion') {
      setCalToastVisible(true);
      if (calToastTimer !== null) window.clearTimeout(calToastTimer);
      calToastTimer = window.setTimeout(() => {
        calToastTimer = null;
        setCalToastVisible(false);
      }, 1050);
    }
  };
  calButton.addEventListener('click', onCalClick);

  const syncCalVisibility = () => {
    const calVisible = ready && !landscape && mobileMode === 'motion';
    calButton.disabled = !calVisible;
    calButton.tabIndex = calVisible ? 0 : -1;
    setOverlayVisible(calSlot, calVisible);
    if (!calVisible) {
      setCalToastVisible(false);
    }
  };

  const syncJoystickVisibility = () => {
    const joyVisible = ready && !landscape && mobileMode === 'joystick';
    setOverlayVisible(joystickSlot, joyVisible);
    if (!joyVisible) {
      resetJoystick();
    }
  };

  syncCalVisibility();
  syncJoystickVisibility();

  const syncVisibility = () => {
    setOverlayVisible(orientationSlot, landscape);
    setOverlayVisible(tapSlot, !landscape && !ready);
    syncBackVisibility();
    syncKeyHudVisibility();
    syncRunHudVisibility();
    syncCalVisibility();
    syncJoystickVisibility();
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
    setCanGoBack(nextCanGoBack: boolean) {
      canGoBack = nextCanGoBack;
      syncBackVisibility();
    },
    setKeyProgress,
    setEndlessRun,
    setEndlessTimer,
    setMobileControlMode(nextMode: MobileControlMode) {
      mobileMode = nextMode;
      shell.classList.toggle('maze-shell--mobile-motion', nextMode === 'motion');
      shell.classList.toggle('maze-shell--mobile-joystick', nextMode === 'joystick');
      syncVisibility();
    },
    dispose() {
      if (backSlot.hideTimer !== null) {
        window.clearTimeout(backSlot.hideTimer);
        backSlot.hideTimer = null;
      }
      disposeKeyHud();
      disposeRunHud();
      shell.removeEventListener('contextmenu', onShellContextMenu);
      backButton.removeEventListener('click', onBackClick);
      calButton.removeEventListener('click', onCalClick);
      joystickPad.removeEventListener('pointerdown', onJoyPointerDown);
      joystickPad.removeEventListener('pointermove', onJoyPointerMove);
      joystickPad.removeEventListener('pointerup', onJoyPointerEnd);
      joystickPad.removeEventListener('pointercancel', onJoyPointerEnd);
      joystickPad.removeEventListener('lostpointercapture', onJoyPointerEnd);
      window.removeEventListener('blur', onJoyBlur);
      resetJoystick();
      if (joystickSlot.hideTimer !== null) {
        window.clearTimeout(joystickSlot.hideTimer);
        joystickSlot.hideTimer = null;
      }
      if (calSlot.hideTimer !== null) {
        window.clearTimeout(calSlot.hideTimer);
        calSlot.hideTimer = null;
      }
      if (calPulseTimer !== null) {
        window.clearTimeout(calPulseTimer);
        calPulseTimer = null;
      }
      if (calToastTimer !== null) {
        window.clearTimeout(calToastTimer);
        calToastTimer = null;
      }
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
