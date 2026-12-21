interface WakeLockSentinelLike {
  readonly released: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
  removeEventListener(type: 'release', listener: () => void): void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request(type: 'screen'): Promise<WakeLockSentinelLike>;
  };
}

export class ScreenWakeLock {
  private readonly enabled: boolean;
  private sentinel: WakeLockSentinelLike | null = null;
  private desired = false;
  private requesting = false;
  private disposed = false;
  private readonly onSentinelReleaseBound: () => void;

  constructor(enabled: boolean) {
    this.enabled = enabled;
    this.onSentinelReleaseBound = () => {
      if (this.sentinel) {
        this.sentinel.removeEventListener('release', this.onSentinelReleaseBound);
        this.sentinel = null;
      }
    };
  }

  async acquire(): Promise<void> {
    this.desired = true;
    if (
      !this.enabled ||
      this.disposed ||
      this.sentinel !== null ||
      this.requesting ||
      typeof navigator === 'undefined' ||
      (typeof document !== 'undefined' && document.visibilityState === 'hidden')
    ) {
      return;
    }

    const wakeLock = (navigator as unknown as NavigatorWithWakeLock).wakeLock;
    if (!wakeLock || typeof wakeLock.request !== 'function') {
      return;
    }

    this.requesting = true;
    try {
      const acquired = await wakeLock.request('screen');
      if (!this.desired || this.disposed || !this.enabled) {
        try {
          await acquired.release();
        } catch {
          // Ignore release failure for cancelled acquisition
        }
        return;
      }
      this.sentinel = acquired;
      acquired.addEventListener('release', this.onSentinelReleaseBound);
    } catch {
      // Wake Lock may be denied by battery saver or browser policy
    } finally {
      this.requesting = false;
    }
  }

  async release(): Promise<void> {
    this.desired = false;
    const current = this.sentinel;
    if (!current) return;
    this.sentinel = null;
    current.removeEventListener('release', this.onSentinelReleaseBound);
    try {
      if (!current.released) {
        await current.release();
      }
    } catch {
      // Ignore release failures when already released by browser
    }
  }

  handleVisibilityChange(): void {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      this.desired &&
      !this.disposed
    ) {
      void this.acquire();
    }
  }

  dispose(): void {
    this.disposed = true;
    void this.release();
  }
}
