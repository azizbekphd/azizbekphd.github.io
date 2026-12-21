import { describe, expect, it } from 'vitest';
import {
  GRAVITY_Y,
  MOBILE_BOARD_MAX_TILT_RAD,
  MOBILE_GRAVITY_HORIZONTAL,
} from './constants';
import {
  MobileTiltProcessor,
  detectIOSPlatform,
  detectMobileDevice,
  mapJoystickOffset,
  type InputTiltAndGravity,
  type JoystickSample,
} from './mobileTilt';

const DEG = Math.PI / 180;

function gravityForPitchDeg(pitchDeg: number): [number, number, number] {
  const rad = pitchDeg * DEG;
  return [0, Math.sin(rad) * 9.81, Math.cos(rad) * 9.81];
}

function makeOutput(): InputTiltAndGravity {
  return { gx: 0, gy: GRAVITY_Y, gz: 0, tiltX: 0, tiltZ: 0 };
}

function feedSteady(
  proc: MobileTiltProcessor,
  ax: number,
  ay: number,
  az: number,
  startMs: number,
  steps = 30,
): number {
  let t = startMs;
  for (let i = 0; i < steps; i++) {
    t += 16;
    proc.processSample(ax, ay, az, t);
  }
  return t;
}

describe('mobileTilt', () => {
  it('detects iOS, iPadOS, Android, and desktop user agents', () => {
    expect(detectIOSPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone', 5)).toBe(true);
    expect(detectIOSPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)', 'MacIntel', 5)).toBe(true);
    expect(detectIOSPlatform('Mozilla/5.0 (Linux; Android 15; Pixel 9)', 'Linux armv8l', 5)).toBe(false);
    expect(detectIOSPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)', 'MacIntel', 0)).toBe(false);

    expect(detectMobileDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone', 5)).toBe(true);
    expect(detectMobileDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)', 'MacIntel', 5)).toBe(true);
    expect(detectMobileDevice('Mozilla/5.0 (Linux; Android 15; Pixel 9)', 'Linux armv8l', 5)).toBe(true);
    expect(detectMobileDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32', 0)).toBe(false);
  });

  it('ignores weak dummy samples until a valid gravity reading arrives', () => {
    const proc = new MobileTiltProcessor(false);
    const out = makeOutput();

    expect(proc.processSample(0, 0, 0, 0)).toBe(false);
    expect(proc.processSample(0.5, 0.2, 0.1, 16)).toBe(false);
    expect(proc.hasMotionSample()).toBe(false);

    expect(proc.processSample(0, 0, 9.81, 32)).toBe(true);
    expect(proc.hasMotionSample()).toBe(true);

    proc.readOutput(out);
    expect(out.gx).toBe(0);
    expect(out.gy).toBe(GRAVITY_Y);
    expect(out.gz).toBe(0);
    expect(out.tiltX).toBe(0);
    expect(out.tiltZ).toBe(0);
  });

  it('maps direct Earth gravity identically on Android and iOS', () => {
    const android = new MobileTiltProcessor(false);
    const ios = new MobileTiltProcessor(true);
    const outAndroid = makeOutput();
    const outIos = makeOutput();

    // Flat face-up -> exact zero horizontal tilt/gravity
    android.processSample(0, 0, 9.81, 0);
    ios.processSample(0, 0, -9.81, 0);
    android.readOutput(outAndroid);
    ios.readOutput(outIos);
    expect(outAndroid.gx).toBe(0);
    expect(outAndroid.gz).toBe(0);
    expect(outIos.gx).toBe(0);
    expect(outIos.gz).toBe(0);

    // Tilt top away (pitch -15 deg -> forward / -Z)
    const [fx, fy, fz] = gravityForPitchDeg(-15);
    let t = feedSteady(android, fx, fy, fz, 0);
    feedSteady(ios, -fx, -fy, -fz, 0);
    android.readOutput(outAndroid);
    ios.readOutput(outIos);
    expect(outAndroid.gz).toBeLessThan(0);
    expect(outAndroid.tiltX).toBeLessThan(0);
    expect(outIos.gz).toBeCloseTo(outAndroid.gz, 4);
    expect(outIos.tiltX).toBeCloseTo(outAndroid.tiltX, 4);

    // Tilt bottom down (pitch +15 deg -> backward / +Z)
    const [bx, by, bz] = gravityForPitchDeg(15);
    t = feedSteady(android, bx, by, bz, t);
    feedSteady(ios, -bx, -by, -bz, 30 * 16);
    android.readOutput(outAndroid);
    ios.readOutput(outIos);
    expect(outAndroid.gz).toBeGreaterThan(0);
    expect(outAndroid.tiltX).toBeGreaterThan(0);
    expect(outIos.gz).toBeCloseTo(outAndroid.gz, 4);
    expect(outIos.tiltX).toBeCloseTo(outAndroid.tiltX, 4);

    // Tilt right edge down (Android ax < 0, iOS ax > 0 -> right / +X)
    const r = 15 * DEG;
    const rx = -Math.sin(r) * 9.81;
    const rz = Math.cos(r) * 9.81;
    feedSteady(android, rx, 0, rz, t);
    feedSteady(ios, -rx, 0, -rz, 60 * 16);
    android.readOutput(outAndroid);
    ios.readOutput(outIos);
    expect(outAndroid.gx).toBeGreaterThan(0);
    expect(outAndroid.tiltZ).toBeLessThan(0);
    expect(outIos.gx).toBeCloseTo(outAndroid.gx, 4);
    expect(outIos.tiltZ).toBeCloseTo(outAndroid.tiltZ, 4);
  });

  it('applies radial deadzone, clamps to max horizontal gravity, keeps gy constant, and resets', () => {
    const proc = new MobileTiltProcessor(false);
    const out = makeOutput();

    proc.processSample(0, 0, 9.81, 0);

    // Within 2 deg deadzone (1.0 deg tilt)
    const [sx, sy, sz] = gravityForPitchDeg(1.0);
    const t = feedSteady(proc, sx, sy, sz, 0);
    proc.readOutput(out);
    expect(out.gx).toBe(0);
    expect(out.gz).toBe(0);
    expect(out.tiltX).toBe(0);
    expect(out.tiltZ).toBe(0);
    expect(out.gy).toBe(GRAVITY_Y);

    // Far beyond 32 deg max angle (60 deg tilt)
    const [mx, my, mz] = gravityForPitchDeg(60.0);
    feedSteady(proc, mx, my, mz, t);
    proc.readOutput(out);
    expect(Math.hypot(out.gx, out.gz)).toBeCloseTo(MOBILE_GRAVITY_HORIZONTAL, 4);
    expect(Math.abs(out.tiltX)).toBeCloseTo(MOBILE_BOARD_MAX_TILT_RAD, 4);
    expect(out.gy).toBe(GRAVITY_Y);

    proc.reset();
    expect(proc.hasMotionSample()).toBe(false);
    proc.readOutput(out);
    expect(out.gx).toBe(0);
    expect(out.gz).toBe(0);
    expect(out.tiltX).toBe(0);
    expect(out.tiltZ).toBe(0);
  });

  it('smooths transient spikes via low-pass filtering', () => {
    const proc = new MobileTiltProcessor(false);
    const out = makeOutput();

    proc.processSample(0, 0, 9.81, 0);

    // Single sharp 40 deg spike should be damped well below max gravity
    const [sx, sy, sz] = gravityForPitchDeg(40);
    proc.processSample(sx, sy, sz, 16);
    proc.readOutput(out);

    expect(out.gz).toBeGreaterThan(0);
    expect(out.gz).toBeLessThan(MOBILE_GRAVITY_HORIZONTAL * 0.45);
  });

  it('maps joystick offsets with deadzone, circular clamp, and screen-up +y without -0', () => {
    const out: JoystickSample = { x: 0, y: 0, knobX: 0, knobY: 0 };

    mapJoystickOffset(0, 0, 40, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(0);
    expect(out.knobX).toBe(0);
    expect(out.knobY).toBe(0);

    // Invalid maxRadius zeroes output
    mapJoystickOffset(20, 20, 0, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(0);
    expect(out.knobX).toBe(0);
    expect(out.knobY).toBe(0);

    // Within 8% deadzone (3px of 40px = 7.5%)
    mapJoystickOffset(3, 0, 40, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(0);
    expect(out.knobX).toBeCloseTo(3, 5);
    expect(out.knobY).toBe(0);

    // Screen-up (negative dy) -> positive y; beyond radius -> clamped to maxRadius
    mapJoystickOffset(0, -100, 40, out);
    expect(out.x).toBe(0);
    expect(out.y).toBeCloseTo(1, 5);
    expect(out.knobX).toBe(0);
    expect(out.knobY).toBeCloseTo(-40, 5);

    // Screen-down (positive dy) -> negative y
    mapJoystickOffset(0, 40, 40, out);
    expect(out.x).toBe(0);
    expect(out.y).toBeCloseTo(-1, 5);
    expect(out.knobX).toBe(0);
    expect(out.knobY).toBeCloseTo(40, 5);

    // Diagonal beyond radius -> circularly clamped
    mapJoystickOffset(80, -80, 40, out);
    expect(Math.hypot(out.x, out.y)).toBeCloseTo(1, 5);
    expect(Math.hypot(out.knobX, out.knobY)).toBeCloseTo(40, 5);
    expect(out.x).toBeGreaterThan(0);
    expect(out.y).toBeGreaterThan(0);
  });
});
