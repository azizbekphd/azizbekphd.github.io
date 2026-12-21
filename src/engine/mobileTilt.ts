import {
  GRAVITY_Y,
  MOBILE_BOARD_MAX_TILT_RAD,
  MOBILE_GRAVITY_HORIZONTAL,
  MOBILE_JOYSTICK_DEADZONE,
  MOBILE_TILT_DEADZONE_DEG,
  MOBILE_TILT_MAX_ANGLE_DEG,
  MOBILE_TILT_SMOOTH_TAU_S,
} from './constants';

export interface InputTiltAndGravity {
  gx: number;
  gy: number;
  gz: number;
  tiltX: number;
  tiltZ: number;
}

export interface CalibrationQuat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface TiltVector3 {
  x: number;
  y: number;
  z: number;
}

export interface JoystickSample {
  x: number;
  y: number;
  knobX: number;
  knobY: number;
}

export const MIN_GRAVITY_MAGNITUDE = 2.0;
export const MOBILE_TILT_DEADZONE_SIN = Math.sin((MOBILE_TILT_DEADZONE_DEG * Math.PI) / 180);
export const MOBILE_TILT_MAX_SIN = Math.sin((MOBILE_TILT_MAX_ANGLE_DEG * Math.PI) / 180);

export function detectIOSPlatform(
  userAgent?: string,
  platform?: string,
  maxTouchPoints?: number,
): boolean {
  const hasNav = typeof navigator !== 'undefined';
  const ua = userAgent ?? (hasNav ? navigator.userAgent : '');
  const plat = platform ?? (hasNav ? navigator.platform : '');
  const touchPoints = maxTouchPoints ?? (hasNav ? navigator.maxTouchPoints : 0);
  return /iPhone|iPad|iPod/i.test(ua) || (plat === 'MacIntel' && touchPoints > 1);
}

export function detectMobileDevice(
  userAgent?: string,
  platform?: string,
  maxTouchPoints?: number,
): boolean {
  const hasNav = typeof navigator !== 'undefined';
  const ua = userAgent ?? (hasNav ? navigator.userAgent : '');
  return /Android/i.test(ua) || detectIOSPlatform(ua, platform, maxTouchPoints);
}

export function computeCalibrationQuaternion(
  ux: number,
  uy: number,
  uz: number,
  out: CalibrationQuat,
): void {
  const mag = Math.hypot(ux, uy, uz);
  if (!Number.isFinite(mag) || mag < 1e-6) {
    out.x = 0;
    out.y = 0;
    out.z = 0;
    out.w = 1;
    return;
  }

  const nx = ux / mag;
  const ny = uy / mag;
  const nz = uz / mag;

  // Shortest-arc quaternion rotating (nx, ny, nz) to (0, 0, 1).
  if (nz <= -0.9999) {
    out.x = 1;
    out.y = 0;
    out.z = 0;
    out.w = 0;
    return;
  }

  const qx = ny;
  const qy = -nx;
  const qw = 1 + nz;
  const invLen = 1 / Math.hypot(qx, qy, qw);
  out.x = qx * invLen;
  out.y = qy * invLen;
  out.z = 0;
  out.w = qw * invLen;
}

export function rotateVecByQuat(
  q: Readonly<CalibrationQuat>,
  vx: number,
  vy: number,
  vz: number,
  out: TiltVector3,
): void {
  const tx = 2 * (q.y * vz - q.z * vy);
  const ty = 2 * (q.z * vx - q.x * vz);
  const tz = 2 * (q.x * vy - q.y * vx);
  out.x = vx + q.w * tx + (q.y * tz - q.z * ty);
  out.y = vy + q.w * ty + (q.z * tx - q.x * tz);
  out.z = vz + q.w * tz + (q.x * ty - q.y * tx);
}

export function mapCalibratedGravityToInput(
  rx: number,
  ry: number,
  out: InputTiltAndGravity,
): void {
  const rawRight = -rx;
  const rawDown = ry;
  const radial = Math.hypot(rawRight, rawDown);

  let nx = 0;
  let nz = 0;
  if (radial > MOBILE_TILT_DEADZONE_SIN) {
    const norm = Math.min(
      1,
      (radial - MOBILE_TILT_DEADZONE_SIN) / (MOBILE_TILT_MAX_SIN - MOBILE_TILT_DEADZONE_SIN),
    );
    const scale = norm / radial;
    nx = rawRight * scale;
    nz = rawDown * scale;
  }

  out.gx = nx * MOBILE_GRAVITY_HORIZONTAL;
  out.gy = GRAVITY_Y;
  out.gz = nz * MOBILE_GRAVITY_HORIZONTAL;
  out.tiltX = nz * MOBILE_BOARD_MAX_TILT_RAD;
  out.tiltZ = nx === 0 ? 0 : -nx * MOBILE_BOARD_MAX_TILT_RAD;
}

export function mapJoystickOffset(
  dx: number,
  dy: number,
  maxRadius: number,
  out: JoystickSample,
): void {
  if (
    !Number.isFinite(dx) ||
    !Number.isFinite(dy) ||
    !Number.isFinite(maxRadius) ||
    maxRadius <= 0
  ) {
    out.x = 0;
    out.y = 0;
    out.knobX = 0;
    out.knobY = 0;
    return;
  }

  const dist = Math.hypot(dx, dy);
  if (dist <= 1e-6) {
    out.x = 0;
    out.y = 0;
    out.knobX = 0;
    out.knobY = 0;
    return;
  }

  const clampedDist = Math.min(dist, maxRadius);
  const ux = dx / dist;
  const uy = dy / dist;
  const knobX = ux * clampedDist;
  const knobY = uy * clampedDist;
  out.knobX = knobX === 0 ? 0 : knobX;
  out.knobY = knobY === 0 ? 0 : knobY;

  const ratio = clampedDist / maxRadius;
  if (ratio <= MOBILE_JOYSTICK_DEADZONE) {
    out.x = 0;
    out.y = 0;
    return;
  }

  const norm = Math.min(
    1,
    (ratio - MOBILE_JOYSTICK_DEADZONE) / (1 - MOBILE_JOYSTICK_DEADZONE),
  );
  const nx = ux * norm;
  const ny = -uy * norm;
  out.x = nx === 0 ? 0 : nx;
  out.y = ny === 0 ? 0 : ny;
}

function zeroTiltOutput(out: InputTiltAndGravity): void {
  out.gx = 0;
  out.gy = GRAVITY_Y;
  out.gz = 0;
  out.tiltX = 0;
  out.tiltZ = 0;
}

export class MobileTiltProcessor {
  private readonly axisSign: number;
  private hasSample = false;
  private calibrated = false;
  private pendingCalibration = true;
  private filtX = 0;
  private filtY = 0;
  private filtZ = 1;
  private lastSampleMs = 0;
  private readonly calQuat: CalibrationQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly rotScratch: TiltVector3 = { x: 0, y: 0, z: 1 };
  private readonly output: InputTiltAndGravity = {
    gx: 0,
    gy: GRAVITY_Y,
    gz: 0,
    tiltX: 0,
    tiltZ: 0,
  };

  constructor(isIOS: boolean) {
    this.axisSign = isIOS ? -1 : 1;
  }

  processSample(ax: number, ay: number, az: number, nowMs: number): boolean {
    const sx = ax * this.axisSign;
    const sy = ay * this.axisSign;
    const sz = az * this.axisSign;
    const mag = Math.hypot(sx, sy, sz);
    if (!Number.isFinite(mag) || mag < MIN_GRAVITY_MAGNITUDE) {
      return false;
    }

    const ux = sx / mag;
    const uy = sy / mag;
    const uz = sz / mag;

    if (!this.hasSample) {
      this.filtX = ux;
      this.filtY = uy;
      this.filtZ = uz;
      this.hasSample = true;
      this.lastSampleMs = nowMs;
    } else {
      const dt = Math.min(0.05, Math.max(0.004, (nowMs - this.lastSampleMs) * 0.001));
      this.lastSampleMs = nowMs;
      const alpha = 1 - Math.exp(-dt / MOBILE_TILT_SMOOTH_TAU_S);
      const fx = this.filtX + (ux - this.filtX) * alpha;
      const fy = this.filtY + (uy - this.filtY) * alpha;
      const fz = this.filtZ + (uz - this.filtZ) * alpha;
      const fMag = Math.hypot(fx, fy, fz);
      if (fMag > 1e-6) {
        this.filtX = fx / fMag;
        this.filtY = fy / fMag;
        this.filtZ = fz / fMag;
      } else {
        this.filtX = ux;
        this.filtY = uy;
        this.filtZ = uz;
      }
    }

    if (this.pendingCalibration || !this.calibrated) {
      computeCalibrationQuaternion(this.filtX, this.filtY, this.filtZ, this.calQuat);
      this.calibrated = true;
      this.pendingCalibration = false;
      zeroTiltOutput(this.output);
      return true;
    }

    rotateVecByQuat(this.calQuat, this.filtX, this.filtY, this.filtZ, this.rotScratch);
    mapCalibratedGravityToInput(this.rotScratch.x, this.rotScratch.y, this.output);
    return false;
  }

  calibrateNow(): boolean {
    zeroTiltOutput(this.output);
    if (this.hasSample) {
      computeCalibrationQuaternion(this.filtX, this.filtY, this.filtZ, this.calQuat);
      this.calibrated = true;
      this.pendingCalibration = false;
      return true;
    }
    this.pendingCalibration = true;
    return false;
  }

  readOutput(out: InputTiltAndGravity): void {
    out.gx = this.output.gx;
    out.gy = this.output.gy;
    out.gz = this.output.gz;
    out.tiltX = this.output.tiltX;
    out.tiltZ = this.output.tiltZ;
  }

  isCalibrated(): boolean {
    return this.calibrated;
  }

  hasMotionSample(): boolean {
    return this.hasSample;
  }

  reset(): void {
    this.hasSample = false;
    this.calibrated = false;
    this.pendingCalibration = true;
    this.filtX = 0;
    this.filtY = 0;
    this.filtZ = 1;
    this.lastSampleMs = 0;
    this.calQuat.x = 0;
    this.calQuat.y = 0;
    this.calQuat.z = 0;
    this.calQuat.w = 1;
    zeroTiltOutput(this.output);
  }
}
