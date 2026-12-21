import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DESKTOP_GRAVITY_HORIZONTAL,
  GRAVITY_Y,
  MOBILE_BOARD_MAX_TILT_RAD,
  MOBILE_JOYSTICK_GRAVITY_HORIZONTAL,
  MOBILE_MOTION_PROBE_MS,
} from './constants';
import {
  InputController,
  type InputTiltAndGravity,
  type MobileControlMode,
} from './InputController';

type AnyListener = (event: unknown) => void;

interface FakeWindowOptions {
  deviceMotionEvent?: { requestPermission?: () => Promise<'granted' | 'denied'> } | undefined;
  hasDeviceMotionKey?: boolean;
}

function installFakeWindow(options: FakeWindowOptions = {}) {
  const listeners = new Map<string, Set<AnyListener>>();
  const fakeWindow: Record<string, unknown> = {
    innerWidth: 400,
    innerHeight: 800,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener(type: string, listener: AnyListener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type: string, listener: AnyListener) {
      listeners.get(type)?.delete(listener);
    },
  };

  if (options.hasDeviceMotionKey !== false && options.deviceMotionEvent !== undefined) {
    fakeWindow.DeviceMotionEvent = options.deviceMotionEvent;
  }

  vi.stubGlobal('window', fakeWindow);

  return {
    listenerCount: (type: string) => listeners.get(type)?.size ?? 0,
    dispatch(type: string, event: unknown) {
      const set = listeners.get(type);
      if (!set) return;
      for (const listener of set) {
        listener(event);
      }
    },
  };
}

function makeOutput(): InputTiltAndGravity {
  return { gx: 0, gy: GRAVITY_Y, gz: 0, tiltX: 0, tiltZ: 0 };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('InputController', () => {
  it('enters motion mode on Android with sensor data, ignores pointer/joystick, and allows calibration', async () => {
    vi.useFakeTimers();
    const win = installFakeWindow({ deviceMotionEvent: {} });
    const modes: MobileControlMode[] = [];
    const controller = new InputController(true, {
      isIOS: false,
      onMobileModeChange: (mode) => modes.push(mode),
    });

    // Mobile must never attach pointer or keyboard listeners
    expect(win.listenerCount('pointermove')).toBe(0);
    expect(win.listenerCount('pointerdown')).toBe(0);
    expect(win.listenerCount('keydown')).toBe(0);
    expect(win.listenerCount('keyup')).toBe(0);
    expect(win.listenerCount('devicemotion')).toBe(1);

    // Early valid sample locks in motion mode
    win.dispatch('devicemotion', {
      accelerationIncludingGravity: { x: 0, y: 0, z: 9.81 },
    });
    expect(controller.getMobileControlMode()).toBe('motion');
    expect(modes).toEqual(['motion']);

    const modeAfterPerm = await controller.requestMobilePermission();
    expect(modeAfterPerm).toBe('motion');

    // Joystick input is ignored while in motion mode
    controller.setMobileJoystick(1, -1);
    const out = makeOutput();
    controller.sample(true, out);
    expect(out.gx).toBe(0);
    expect(out.gz).toBe(0);

    expect(controller.calibrateMobileTilt()).toBe(true);
    controller.dispose();
  });

  it('enters motion mode on iOS when requestPermission resolves to granted and receives motion', async () => {
    vi.useFakeTimers();
    const win = installFakeWindow({
      deviceMotionEvent: {
        requestPermission: vi.fn().mockResolvedValue('granted'),
      },
    });
    const controller = new InputController(true, { isIOS: true });
    expect(win.listenerCount('devicemotion')).toBe(0);

    const modePromise = controller.requestMobilePermission();
    const mode = await modePromise;
    expect(mode).toBe('pending');
    expect(win.listenerCount('devicemotion')).toBe(1);

    win.dispatch('devicemotion', {
      accelerationIncludingGravity: { x: 0, y: 0, z: -9.81 },
    });
    expect(controller.getMobileControlMode()).toBe('motion');
    expect(controller.calibrateMobileTilt()).toBe(true);
    controller.dispose();
  });

  it('switches immediately to joystick mode when DeviceMotionEvent is missing', async () => {
    vi.useFakeTimers();
    installFakeWindow({ hasDeviceMotionKey: false });
    const modes: MobileControlMode[] = [];
    const controller = new InputController(true, {
      onMobileModeChange: (mode) => modes.push(mode),
    });

    const mode = await controller.requestMobilePermission();
    expect(mode).toBe('joystick');
    expect(modes).toEqual(['joystick']);
    expect(controller.calibrateMobileTilt()).toBe(false);
    controller.dispose();
  });

  it('switches immediately to joystick mode when iOS permission is denied or throws', async () => {
    vi.useFakeTimers();
    installFakeWindow({
      deviceMotionEvent: {
        requestPermission: vi.fn().mockResolvedValue('denied'),
      },
    });
    const deniedController = new InputController(true, { isIOS: true });
    expect(await deniedController.requestMobilePermission()).toBe('joystick');
    deniedController.dispose();

    installFakeWindow({
      deviceMotionEvent: {
        requestPermission: vi.fn().mockRejectedValue(new Error('not allowed')),
      },
    });
    const throwingController = new InputController(true, { isIOS: true });
    expect(await throwingController.requestMobilePermission()).toBe('joystick');
    throwingController.dispose();
  });

  it('falls back to joystick after probe timeout on sensorless devices, clamps, and resets on blur', async () => {
    vi.useFakeTimers();
    const win = installFakeWindow({ deviceMotionEvent: {} });
    const modes: MobileControlMode[] = [];
    const controller = new InputController(true, {
      isIOS: false,
      onMobileModeChange: (mode) => modes.push(mode),
    });

    expect(await controller.requestMobilePermission()).toBe('pending');

    // Weak/zero readings should not count as a working sensor
    win.dispatch('devicemotion', {
      accelerationIncludingGravity: { x: 0, y: 0, z: 0 },
    });
    expect(controller.getMobileControlMode()).toBe('pending');

    vi.advanceTimersByTime(MOBILE_MOTION_PROBE_MS - 1);
    expect(controller.getMobileControlMode()).toBe('pending');

    vi.advanceTimersByTime(1);
    expect(controller.getMobileControlMode()).toBe('joystick');
    expect(modes).toEqual(['joystick']);

    // Joystick vector is clamped to unit circle and mapped to gravity & board tilt
    controller.setMobileJoystick(3, 4);
    const out = makeOutput();
    controller.sample(true, out);
    expect(out.gx).toBeCloseTo(0.6 * MOBILE_JOYSTICK_GRAVITY_HORIZONTAL, 5);
    expect(out.gy).toBe(GRAVITY_Y);
    expect(out.gz).toBeCloseTo(-0.8 * MOBILE_JOYSTICK_GRAVITY_HORIZONTAL, 5);
    expect(out.tiltX).toBeCloseTo(-0.8 * MOBILE_BOARD_MAX_TILT_RAD, 5);
    expect(out.tiltZ).toBeCloseTo(-0.6 * MOBILE_BOARD_MAX_TILT_RAD, 5);

    // Zeroed axes produce +0 (never -0)
    controller.setMobileJoystick(0, 0);
    controller.sample(true, out);
    expect(out.gx).toBe(0);
    expect(out.gz).toBe(0);
    expect(out.tiltX).toBe(0);
    expect(out.tiltZ).toBe(0);

    // Blur resets active joystick state
    controller.setMobileJoystick(1, 0);
    win.dispatch('blur', {});
    controller.sample(true, out);
    expect(out.gx).toBe(0);
    expect(out.tiltZ).toBe(0);

    controller.dispose();
  });

  it('upgrades from joystick to motion on a late valid devicemotion sample and clears joystick', async () => {
    vi.useFakeTimers();
    const win = installFakeWindow({ deviceMotionEvent: {} });
    const modes: MobileControlMode[] = [];
    const controller = new InputController(true, {
      isIOS: false,
      onMobileModeChange: (mode) => modes.push(mode),
    });

    await controller.requestMobilePermission();
    vi.advanceTimersByTime(MOBILE_MOTION_PROBE_MS);
    expect(controller.getMobileControlMode()).toBe('joystick');

    controller.setMobileJoystick(1, 1);
    win.dispatch('devicemotion', {
      accelerationIncludingGravity: { x: 0, y: 0, z: 9.81 },
    });

    expect(controller.getMobileControlMode()).toBe('motion');
    expect(modes).toEqual(['joystick', 'motion']);

    const out = makeOutput();
    controller.sample(true, out);
    expect(out.gx).toBe(0);
    expect(out.gz).toBe(0);
    controller.dispose();
  });

  it('keeps desktop pointer and keyboard controls active without attaching motion listeners', () => {
    vi.useFakeTimers();
    const win = installFakeWindow({ deviceMotionEvent: {} });
    const controller = new InputController(false);

    expect(win.listenerCount('pointermove')).toBe(1);
    expect(win.listenerCount('pointerdown')).toBe(1);
    expect(win.listenerCount('keydown')).toBe(1);
    expect(win.listenerCount('keyup')).toBe(1);
    expect(win.listenerCount('devicemotion')).toBe(0);

    win.dispatch('pointermove', { clientX: 400, clientY: 0 });
    const out = makeOutput();
    controller.sample(true, out);
    expect(out.gx).toBeCloseTo(DESKTOP_GRAVITY_HORIZONTAL, 5);
    expect(out.gz).toBeCloseTo(-DESKTOP_GRAVITY_HORIZONTAL, 5);

    win.dispatch('keydown', { code: 'ArrowLeft', metaKey: false, ctrlKey: false, altKey: false });
    controller.sample(true, out);
    expect(out.gx).toBeCloseTo(-DESKTOP_GRAVITY_HORIZONTAL, 5);
    expect(out.gz).toBe(0);

    controller.dispose();
  });
});
