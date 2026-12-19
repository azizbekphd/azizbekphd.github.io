import {
  DESKTOP_BOARD_MAX_TILT_RAD,
  DESKTOP_GRAVITY_HORIZONTAL,
  GRAVITY_Y,
  MOBILE_BOARD_MAX_TILT_RAD,
} from './constants';

type DeviceMotionConstructor = {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

export interface InputTiltAndGravity {
  gx: number;
  gy: number;
  gz: number;
  tiltX: number;
  tiltZ: number;
}

export class InputController {
  readonly isMobile: boolean;

  private pointerX = 0;
  private pointerY = 0;
  private mobileGX = 0;
  private mobileGY = GRAVITY_Y;
  private mobileGZ = 0;
  private mobileTiltX = 0;
  private mobileTiltZ = 0;
  private motionListenerAttached = false;

  private readonly keysDown = new Set<string>();

  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;
  private readonly onDeviceMotionBound: (e: DeviceMotionEvent) => void;

  constructor(isMobile: boolean) {
    this.isMobile = isMobile;

    this.onPointerMoveBound = (e: PointerEvent) => {
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      const nx = (e.clientX / w) * 2 - 1;
      const ny = -(e.clientY / h) * 2 + 1;
      this.pointerX = nx < -1 ? -1 : nx > 1 ? 1 : nx;
      this.pointerY = ny < -1 ? -1 : ny > 1 ? 1 : ny;
    };

    this.onKeyDownBound = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      this.keysDown.add(e.code);
    };

    this.onKeyUpBound = (e: KeyboardEvent) => {
      this.keysDown.delete(e.code);
    };

    this.onBlurBound = () => {
      this.keysDown.clear();
    };

    this.onDeviceMotionBound = (e: DeviceMotionEvent) => {
      const acc = e.accelerationIncludingGravity;
      if (!acc) return;

      const s = 5.0;
      const ax = acc.x ?? 0;
      const ay = acc.y ?? 0;
      const az = acc.z ?? 9.8;
      const safeAz = Math.max(1.0, az);

      this.mobileGX = -ax * s;
      this.mobileGY = -safeAz * s;
      this.mobileGZ = ay * s;

      this.mobileTiltX = (ay / 10) * MOBILE_BOARD_MAX_TILT_RAD;
      this.mobileTiltZ = (ax / 10) * MOBILE_BOARD_MAX_TILT_RAD;
    };

    if (typeof window !== 'undefined') {
      if (!isMobile) {
        window.addEventListener('pointermove', this.onPointerMoveBound, { passive: true });
        window.addEventListener('pointerdown', this.onPointerMoveBound, { passive: true });
        window.addEventListener('keydown', this.onKeyDownBound);
        window.addEventListener('keyup', this.onKeyUpBound);
        window.addEventListener('blur', this.onBlurBound);
      }
    }
  }

  async requestMobilePermission(): Promise<void> {
    if (!this.isMobile || typeof window === 'undefined') return;
    const dm = (window as unknown as { DeviceMotionEvent?: DeviceMotionConstructor }).DeviceMotionEvent;
    if (dm && typeof dm.requestPermission === 'function') {
      try {
        await dm.requestPermission();
      } catch {
        // Proceed with fallback even if permission throws
      }
    }
    this.attachMobileMotion();
  }

  attachMobileMotion(): void {
    if (!this.isMobile || this.motionListenerAttached || typeof window === 'undefined') return;
    window.addEventListener('devicemotion', this.onDeviceMotionBound, true);
    this.motionListenerAttached = true;
  }

  sample(controlsEnabled: boolean, out: InputTiltAndGravity): void {
    if (!controlsEnabled) {
      out.gx = 0;
      out.gy = GRAVITY_Y;
      out.gz = 0;
      out.tiltX = 0;
      out.tiltZ = 0;
      return;
    }

    if (this.isMobile) {
      out.gx = this.mobileGX;
      out.gy = this.mobileGY;
      out.gz = this.mobileGZ;
      out.tiltX = this.mobileTiltX;
      out.tiltZ = this.mobileTiltZ;
      return;
    }

    let kx = 0;
    let ky = 0;
    if (this.keysDown.has('ArrowRight') || this.keysDown.has('KeyD')) kx += 1;
    if (this.keysDown.has('ArrowLeft') || this.keysDown.has('KeyA')) kx -= 1;
    if (this.keysDown.has('ArrowUp') || this.keysDown.has('KeyW')) ky += 1;
    if (this.keysDown.has('ArrowDown') || this.keysDown.has('KeyS')) ky -= 1;

    const px = kx !== 0 || ky !== 0 ? kx : this.pointerX;
    const py = kx !== 0 || ky !== 0 ? ky : this.pointerY;

    out.gx = px * DESKTOP_GRAVITY_HORIZONTAL;
    out.gy = GRAVITY_Y;
    out.gz = -py * DESKTOP_GRAVITY_HORIZONTAL;
    out.tiltX = -py * DESKTOP_BOARD_MAX_TILT_RAD;
    out.tiltZ = -px * DESKTOP_BOARD_MAX_TILT_RAD;
  }

  resetDesktopInput(): void {
    this.pointerX = 0;
    this.pointerY = 0;
    this.keysDown.clear();
  }

  dispose(): void {
    if (typeof window === 'undefined') return;
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerdown', this.onPointerMoveBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    if (this.motionListenerAttached) {
      window.removeEventListener('devicemotion', this.onDeviceMotionBound, true);
      this.motionListenerAttached = false;
    }
  }
}
