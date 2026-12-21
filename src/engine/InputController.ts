import {
  DESKTOP_BOARD_MAX_TILT_RAD,
  DESKTOP_GRAVITY_HORIZONTAL,
  GRAVITY_Y,
  MOBILE_BOARD_MAX_TILT_RAD,
  MOBILE_JOYSTICK_GRAVITY_HORIZONTAL,
  MOBILE_MOTION_PROBE_MS,
} from './constants';
import {
  MobileTiltProcessor,
  detectIOSPlatform,
  type InputTiltAndGravity,
} from './mobileTilt';

export type { InputTiltAndGravity } from './mobileTilt';

export type MobileControlMode = 'pending' | 'motion' | 'joystick';

export interface InputControllerOptions {
  isIOS?: boolean;
  onMobileModeChange?: (mode: MobileControlMode) => void;
  motionProbeTimeoutMs?: number;
}

type DeviceMotionConstructor = {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

export class InputController {
  readonly isMobile: boolean;

  private pointerX = 0;
  private pointerY = 0;
  private readonly mobileTilt: MobileTiltProcessor;
  private readonly onMobileModeChange?: (mode: MobileControlMode) => void;
  private readonly motionProbeTimeoutMs: number;
  private mobileMode: MobileControlMode = 'pending';
  private motionProbeTimer: number | null = null;
  private joystickX = 0;
  private joystickY = 0;
  private motionListenerAttached = false;

  private readonly keysDown = new Set<string>();

  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;
  private readonly onDeviceMotionBound: (e: DeviceMotionEvent) => void;

  constructor(isMobile: boolean, options?: InputControllerOptions) {
    this.isMobile = isMobile;
    this.mobileTilt = new MobileTiltProcessor(options?.isIOS ?? detectIOSPlatform());
    this.onMobileModeChange = options?.onMobileModeChange;
    this.motionProbeTimeoutMs = options?.motionProbeTimeoutMs ?? MOBILE_MOTION_PROBE_MS;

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
      this.joystickX = 0;
      this.joystickY = 0;
    };

    this.onDeviceMotionBound = (e: DeviceMotionEvent) => {
      const acc = e.accelerationIncludingGravity;
      if (!acc) return;
      if (acc.x == null && acc.y == null && acc.z == null) return;
      this.mobileTilt.processSample(acc.x ?? 0, acc.y ?? 0, acc.z ?? 0, performance.now());
      if (this.mobileTilt.hasMotionSample() && this.mobileMode !== 'motion') {
        this.clearMotionProbe();
        this.joystickX = 0;
        this.joystickY = 0;
        this.setMobileMode('motion');
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('blur', this.onBlurBound);
      if (!isMobile) {
        window.addEventListener('pointermove', this.onPointerMoveBound, { passive: true });
        window.addEventListener('pointerdown', this.onPointerMoveBound, { passive: true });
        window.addEventListener('keydown', this.onKeyDownBound);
        window.addEventListener('keyup', this.onKeyUpBound);
      } else {
        const dm = (window as unknown as { DeviceMotionEvent?: DeviceMotionConstructor })
          .DeviceMotionEvent;
        if (dm && typeof dm.requestPermission !== 'function') {
          this.attachMobileMotion();
        }
      }
    }
  }

  private setMobileMode(next: MobileControlMode): void {
    if (this.mobileMode === next) return;
    this.mobileMode = next;
    this.onMobileModeChange?.(next);
  }

  private clearMotionProbe(): void {
    if (this.motionProbeTimer !== null) {
      if (typeof window !== 'undefined') {
        window.clearTimeout(this.motionProbeTimer);
      }
      this.motionProbeTimer = null;
    }
  }

  private startMotionProbe(): void {
    this.clearMotionProbe();
    if (this.mobileTilt.hasMotionSample()) {
      this.setMobileMode('motion');
      return;
    }
    if (typeof window === 'undefined') return;
    this.motionProbeTimer = window.setTimeout(() => {
      this.motionProbeTimer = null;
      if (!this.mobileTilt.hasMotionSample() && this.mobileMode === 'pending') {
        this.setMobileMode('joystick');
      }
    }, this.motionProbeTimeoutMs);
  }

  async requestMobilePermission(): Promise<MobileControlMode> {
    if (!this.isMobile || typeof window === 'undefined') return this.mobileMode;
    const dm = (window as unknown as { DeviceMotionEvent?: DeviceMotionConstructor })
      .DeviceMotionEvent;
    if (!dm) {
      this.clearMotionProbe();
      this.setMobileMode('joystick');
      return this.mobileMode;
    }
    if (typeof dm.requestPermission === 'function') {
      try {
        const res = await dm.requestPermission();
        if (res !== 'granted') {
          this.clearMotionProbe();
          this.setMobileMode('joystick');
          return this.mobileMode;
        }
      } catch {
        this.clearMotionProbe();
        this.setMobileMode('joystick');
        return this.mobileMode;
      }
    }
    this.mobileTilt.calibrateNow();
    this.attachMobileMotion();
    if (this.mobileTilt.hasMotionSample()) {
      this.clearMotionProbe();
      this.setMobileMode('motion');
    } else {
      this.startMotionProbe();
    }
    return this.mobileMode;
  }

  getMobileControlMode(): MobileControlMode {
    return this.mobileMode;
  }

  setMobileJoystick(nx: number, ny: number): void {
    if (!this.isMobile || !Number.isFinite(nx) || !Number.isFinite(ny)) return;
    let x = nx;
    let y = ny;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    this.joystickX = x;
    this.joystickY = y;
  }

  resetMobileJoystick(): void {
    this.joystickX = 0;
    this.joystickY = 0;
  }

  calibrateMobileTilt(): boolean {
    return this.isMobile && this.mobileMode === 'motion' ? this.mobileTilt.calibrateNow() : false;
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
      if (this.mobileMode === 'motion') {
        this.mobileTilt.readOutput(out);
        return;
      }
      if (this.mobileMode === 'joystick') {
        out.gx = this.joystickX * MOBILE_JOYSTICK_GRAVITY_HORIZONTAL;
        out.gy = GRAVITY_Y;
        out.gz =
          this.joystickY === 0 ? 0 : -this.joystickY * MOBILE_JOYSTICK_GRAVITY_HORIZONTAL;
        out.tiltX = this.joystickY === 0 ? 0 : -this.joystickY * MOBILE_BOARD_MAX_TILT_RAD;
        out.tiltZ = this.joystickX === 0 ? 0 : -this.joystickX * MOBILE_BOARD_MAX_TILT_RAD;
        return;
      }
      out.gx = 0;
      out.gy = GRAVITY_Y;
      out.gz = 0;
      out.tiltX = 0;
      out.tiltZ = 0;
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
    out.gz = py === 0 ? 0 : -py * DESKTOP_GRAVITY_HORIZONTAL;
    out.tiltX = py === 0 ? 0 : -py * DESKTOP_BOARD_MAX_TILT_RAD;
    out.tiltZ = px === 0 ? 0 : -px * DESKTOP_BOARD_MAX_TILT_RAD;
  }

  resetDesktopInput(): void {
    this.pointerX = 0;
    this.pointerY = 0;
    this.keysDown.clear();
  }

  dispose(): void {
    this.clearMotionProbe();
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
