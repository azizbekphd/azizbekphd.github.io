import { beforeEach, describe, expect, it } from 'vitest';
import { levelHome, levelProjects, levelRetry } from './levels';
import { generateMaze } from './generator';
import {
  clearDynamicCache,
  getDynamicCacheSize,
  mazeFromPath,
  resolveFailDestination,
  resolvePortalDestination,
} from './routing';

describe('maze routing helpers', () => {
  beforeEach(() => {
    clearDynamicCache();
  });

  it('resolves static maze paths with compiled data', () => {
    const projects = mazeFromPath('/projects');
    expect(projects.id).toBe('projects');
    expect(projects.path).toBe('/projects');
    expect(projects.map).toBe(levelProjects);
    expect(projects.compiled.portals).toHaveLength(1);

    const home = mazeFromPath('/');
    expect(home.id).toBe('home');
    expect(home.path).toBe('/');
    expect(home.map).toBe(levelHome);
    expect(home.compiled.portals).toHaveLength(4);
  });

  it('falls back to home for unknown paths', () => {
    const unknown = mazeFromPath('/nonexistent/route');
    expect(unknown.id).toBe('home');
    expect(unknown.path).toBe('/');
    expect(unknown.map).toBe(levelHome);
  });

  it('resolves endless path with explicit seed deterministically', () => {
    const result = mazeFromPath('/endless/my-seed');
    expect(result.id).toBe('endless');
    expect(result.path).toBe('/endless/my-seed');
    expect(result.map).toEqual(generateMaze('my-seed'));
  });

  it('resolves retry path and endless retry destinations', () => {
    const retry = mazeFromPath('/endless/abc/retry');
    expect(retry.id).toBe('retry');
    expect(retry.path).toBe('/endless/abc/retry');
    expect(retry.map).toBe(levelRetry);

    const backToSeed = resolvePortalDestination('endless/retry', '/endless/abc/retry');
    expect(backToSeed.path).toBe('/endless/abc');

    const failDest = resolveFailDestination('/endless/abc');
    expect(failDest?.path).toBe('/endless/abc/retry');
    expect(resolveFailDestination('/')).toBeNull();
  });

  it('bounds the dynamic endless cache to 32 entries (LRU)', () => {
    for (let i = 0; i < 45; i++) {
      mazeFromPath(`/endless/seed-${i}`);
    }
    expect(getDynamicCacheSize()).toBe(32);
  });
});
