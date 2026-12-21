export const ENDLESS_STORAGE_KEY = 'maze.endless.v1';

export type EndlessTransitionReason = 'init' | 'portal' | 'fail' | 'history';

export interface EndlessRunSnapshot {
  active: boolean;
  levelNumber: number;
  streak: number;
  bestStreak: number;
  tier: number;
  elapsedMs: number;
  isNewBest: boolean;
}

interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

interface PersistedEndlessData {
  bestStreak: number;
}

export function getTierForStreak(streak: number): number {
  if (streak < 2) return 0;
  if (streak < 4) return 1;
  if (streak < 6) return 2;
  return 3;
}

export function formatRunTime(ms: number): string {
  const clampedMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const totalTenths = Math.floor(clampedMs / 100);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  const mm = minutes < 10 ? `0${minutes}` : `${minutes}`;
  const ss = seconds < 10 ? `0${seconds}` : `${seconds}`;
  return `${mm}:${ss}.${tenths}`;
}

function isEndlessLevelPath(path: string): boolean {
  return path.startsWith('/endless/') && !path.endsWith('/retry');
}

function resolveDefaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export class EndlessProgressTracker {
  private readonly storage: StorageLike | null;
  private active = false;
  private streak = 0;
  private bestStreak = 0;
  private tier = 0;
  private elapsedMs = 0;
  private isNewBest = false;

  constructor(storage?: StorageLike | null) {
    this.storage = storage === undefined ? resolveDefaultStorage() : storage;
    this.bestStreak = this.loadBestStreak();
  }

  private loadBestStreak(): number {
    if (!this.storage) return 0;
    try {
      const raw = this.storage.getItem(ENDLESS_STORAGE_KEY);
      if (!raw) return 0;
      const parsed = JSON.parse(raw) as Partial<PersistedEndlessData>;
      const value = parsed?.bestStreak;
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        return Math.floor(value);
      }
      return 0;
    } catch {
      return 0;
    }
  }

  private saveBestStreak(): void {
    if (!this.storage) return;
    try {
      const payload: PersistedEndlessData = { bestStreak: this.bestStreak };
      this.storage.setItem(ENDLESS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }

  syncFromPath(
    path: string,
    reason: EndlessTransitionReason,
    tierFromPath: number,
  ): EndlessRunSnapshot {
    const isLevel = isEndlessLevelPath(path);
    const wasActive = this.active;

    if (reason === 'portal' && wasActive && isLevel) {
      this.streak += 1;
      if (this.streak > this.bestStreak) {
        this.bestStreak = this.streak;
        this.isNewBest = true;
        this.saveBestStreak();
      }
      this.elapsedMs = 0;
    } else {
      this.streak = 0;
      this.isNewBest = false;
      this.elapsedMs = 0;
    }

    this.active = isLevel;
    this.tier = isLevel ? Math.max(Math.max(0, tierFromPath), getTierForStreak(this.streak)) : 0;
    return this.getSnapshot();
  }

  getNextEndlessTier(): number {
    return getTierForStreak(this.streak + 1);
  }

  setElapsedMs(ms: number): void {
    this.elapsedMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  }

  getSnapshot(): EndlessRunSnapshot {
    return {
      active: this.active,
      levelNumber: this.streak + 1,
      streak: this.streak,
      bestStreak: this.bestStreak,
      tier: this.tier,
      elapsedMs: this.elapsedMs,
      isNewBest: this.isNewBest,
    };
  }
}
