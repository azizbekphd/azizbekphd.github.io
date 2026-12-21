import { describe, expect, it } from 'vitest';
import {
  GRAVITY_Y,
  MOBILE_BOARD_MAX_TILT_RAD,
  MOBILE_GRAVITY_HORIZONTAL,
} from './constants';
import {
  MobileTiltProcessor,
  computeCalibrationQuaternion,
  detectIOSPlatform,
  detectMobileDevice,
  mapJoystickOffset,
  rotateVecByQuat,
  type CalibrationQuat,
  type InputTiltAndGravity,
  type JoystickSample,
  type TiltVector3,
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

  it('rotates baseline gravity vectors across 0..180 deg to (0, 0, 1)', () => {
    const q: CalibrationQuat = { x: 0, y: 0, z: 0, w: 1 };
    const out: TiltVector3 = { x: 0, y: 0, z: 1 };

    for (const deg of [0, 45, 90, 135, 180]) {
      const [gx, gy, gz] = gravityForPitchDeg(deg);
      computeCalibrationQuaternion(gx, gy, gz, q);
      rotateVecByQuat(q, gx / 9.81, gy / 9.81, gz / 9.81, out);
      expect(out.x).toBeCloseTo(0, 5);
      expect(out.y).toBeCloseTo(0, 5);
      expect(out.z).toBeCloseTo(1, 5);
    }

    // Slightly rolled baseline (5 deg around Y axis)
    const roll = 5 * DEG;
    const rx = Math.sin(roll) * 0.7;
    const ry = 0.71;
    const rz = Math.cos(roll) * 0.7;
    const mag = Math.hypot(rx, ry, rz);
    computeCalibrationQuaternion(rx, ry, rz, q);
    rotateVecByQuat(q, rx / mag, ry / mag, rz / mag, out);
    expect(out.x).toBeCloseTo(0, 5);
    expect(out.y).toBeCloseTo(0, 5);
    expect(out.z).toBeCloseTo(1, 5);
  });

  it('ignores weak dummy samples and auto-calibrates on the first valid sample', () => {
    const proc = new MobileTiltProcessor(false);
    const out = makeOutput();

    expect(proc.processSample(0, 0, 0, 0)).toBe(false);
    expect(proc.processSample(0.5, 0.2, 0.1, 16)).toBe(false);
    expect(proc.hasMotionSample()).toBe(false);
    expect(proc.isCalibrated()).toBe(false);

    const [ax, ay, az] = gravityForPitchDeg(45);
    expect(proc.processSample(ax, ay, az, 32)).toBe(true);
    expect(proc.hasMotionSample()).toBe(true);
    expect(proc.isCalibrated()).toBe(true);

    proc.readOutput(out);
    expect(out.gx).toBe(0);
    expect(out.gy).toBe(GRAVITY_Y);
    expect(out.gz).toBe(0);
    expect(out.tiltX).toBe(0);
    expect(out.tiltZ).toBe(0);
  });

  it('produces identical directions on Android and iOS including tilted baselines', () => {
    const android = new MobileTiltProcessor(false);
    const ios = new MobileTiltProcessor(true);
    const outAndroid = makeOutput();
    const outIos = makeOutput();

    // Baseline: held comfortably at 45 deg pitch toward player
    const [bx, by, bz] = gravityForPitchDeg(45);
    let t = 0;
    android.processSample(bx, by, bz, t);
    ios.processSample(-bx, -by, -bz, t);

    // Tilt top away (reduce pitch to 30 deg -> forward / -Z)
    const [fx, fy, fz] = gravityForPitchDeg(30);
    t = feedSteady(android, fx, fy, fz, t);
    feedSteady(ios, -fx, -fy, -fz, 0);

    android.readOutput(outAndroid);
    ios.readOutput(outIos);

    expect(outAndroid.gz).toBeLessThan(0);
    expect(outAndroid.tiltX).toBeLessThan(0);
    expect(outIos.gz).toBeCloseTo(outAndroid.gz, 4);
    expect(outIos.tiltX).toBeCloseTo(outAndroid.tiltX, 4);

    // Tilt right edge down (Android ax < 0, iOS ax > 0 -> right / +X)
    const r = 15 * DEG;
    const rx = -Math.sin(r) * 9.81;
    const ry = by * Math.cos(r);
    const rz = bz * Math.cos(r);
    t = feedSteady(android, rx, ry, rz, t);
    feedSteady(ios, -rx, -ry, -rz, 30 * 16);

    android.readOutput(outAndroid);
    ios.readOutput(outIos);

    expect(outAndroid.gx).toBeGreaterThan(0);
    expect(outAndroid.tiltZ).toBeLessThan(0);
    expect(outIos.gx).toBeCloseTo(outAndroid.gx, 4);
    expect(outIos.tiltZ).toBeCloseTo(outAndroid.tiltZ, 4);
  });

  it('applies radial deadzone, clamps to max horizontal gravity, and keeps gy constant', () => {
    const proc = new MobileTiltProcessor(false);
    const out = makeOutput();

    proc.processSample(0, 0, 9.81, 0);

    // Within 2 deg deadzone (1.0 deg tilt)
    const [sx, sy, sz] = gravityForPitchDeg(1.0);
    let t = feedSteady(proc, sx, sy, sz, 0);
    proc.readOutput(out);
    expect(out.gx).toBe(0);
    expect(out.gz).toBe(0);
    expect(out.tiltX).toBe(0);
    expect(out.tiltZ).toBe(0);
    expect(out.gy).toBe(GRAVITY_Y);

    // Far beyond 32 deg max angle (60 deg tilt)
    const [mx, my, mz] = gravityForPitchDeg(60.0);
    t = feedSteady(proc, mx, my, mz, t);
    proc.readOutput(out);
    expect(Math.hypot(out.gx, out.gz)).toBeCloseTo(MOBILE_GRAVITY_HORIZONTAL, 4);
    expect(Math.abs(out.tiltX)).toBeCloseTo(MOBILE_BOARD_MAX_TILT_RAD, 4);
    expect(out.gy).toBe(GRAVITY_Y);

    // Recalibrate to current 60 deg posture -> zeroes immediately
    expect(proc.calibrateNow()).toBe(true);
    proc.readOutput(out);
    expect(out.gx).toBe(0);
    expect(out.gz).toBe(0);
    expect(out.tiltX).toBe(0);
    expect(out.tiltZ).toBe(0);

    proc.processSample(mx, my, mz, t + 16);
    proc.readOutput(out);
    expect(out.gx).toBeCloseTo(0, 5);
    expect(out.gz).toBeCloseTo(0, 5);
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

  it('queues pending calibration when calibrateNow is called before any sample', () => {
    const proc = new MobileTiltProcessor(false);
    expect(proc.calibrateNow()).toBe(false);
    expect(proc.isCalibrated()).toBe(false);

    const [ax, ay, az] = gravityForPitchDeg(35);
    expect(proc.processSample(ax, ay, az, 10)).toBe(true);
    expect(proc.isCalibrated()).toBe(true);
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
