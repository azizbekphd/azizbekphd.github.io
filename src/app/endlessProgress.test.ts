import { describe, expect, it } from 'vitest';
import {
  ENDLESS_STORAGE_KEY,
  EndlessProgressTracker,
  formatRunTime,
  getTierForStreak,
} from './endlessProgress';

function createMemoryStorage(initial?: Record<string, string>) {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    dump: () => Object.fromEntries(data.entries()),
  };
}

describe('endlessProgress', () => {
  it('maps streaks to expected difficulty tiers', () => {
    expect(getTierForStreak(0)).toBe(0);
    expect(getTierForStreak(1)).toBe(0);
    expect(getTierForStreak(2)).toBe(1);
    expect(getTierForStreak(3)).toBe(1);
    expect(getTierForStreak(4)).toBe(2);
    expect(getTierForStreak(5)).toBe(2);
    expect(getTierForStreak(6)).toBe(3);
    expect(getTierForStreak(12)).toBe(3);
  });

  it('formats elapsed run time as MM:SS.d', () => {
    expect(formatRunTime(-50)).toBe('00:00.0');
    expect(formatRunTime(0)).toBe('00:00.0');
    expect(formatRunTime(14320)).toBe('00:14.3');
    expect(formatRunTime(65999)).toBe('01:05.9');
  });

  it('increments streak on endless portals, persists bestStreak, and resets on fail/history/home', () => {
    const storage = createMemoryStorage();
    const tracker = new EndlessProgressTracker(storage);

    const s0 = tracker.syncFromPath('/endless/abc', 'init', 0);
    expect(s0).toEqual({
      active: true,
      levelNumber: 1,
      streak: 0,
      bestStreak: 0,
      tier: 0,
      elapsedMs: 0,
      isNewBest: false,
    });

    tracker.setElapsedMs(1234);
    expect(tracker.getSnapshot().elapsedMs).toBe(1234);

    const s1 = tracker.syncFromPath('/endless/def', 'portal', 0);
    expect(s1.streak).toBe(1);
    expect(s1.levelNumber).toBe(2);
    expect(s1.bestStreak).toBe(1);
    expect(s1.isNewBest).toBe(true);
    expect(s1.elapsedMs).toBe(0);
    expect(tracker.getNextEndlessTier()).toBe(1);
    expect(JSON.parse(storage.dump()[ENDLESS_STORAGE_KEY])).toEqual({ bestStreak: 1 });

    const s2 = tracker.syncFromPath('/endless/t1-ghi', 'portal', 1);
    expect(s2.streak).toBe(2);
    expect(s2.tier).toBe(1);
    expect(s2.bestStreak).toBe(2);

    const sFail = tracker.syncFromPath('/endless/t1-ghi/retry', 'fail', 0);
    expect(sFail.active).toBe(false);
    expect(sFail.streak).toBe(0);
    expect(sFail.bestStreak).toBe(2);
    expect(sFail.isNewBest).toBe(false);

    const sRestart = tracker.syncFromPath('/endless/t1-ghi', 'portal', 1);
    expect(sRestart.active).toBe(true);
    expect(sRestart.streak).toBe(0);
    expect(sRestart.tier).toBe(1);

    const sHome = tracker.syncFromPath('/', 'history', 0);
    expect(sHome.active).toBe(false);
    expect(sHome.streak).toBe(0);

    const reloaded = new EndlessProgressTracker(storage);
    expect(reloaded.getSnapshot().bestStreak).toBe(2);
  });
});
