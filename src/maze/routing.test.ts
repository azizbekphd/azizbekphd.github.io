import { beforeEach, describe, expect, it } from 'vitest';
import { compileMaze } from './compiledMaze';
import { levelContact, levelHome, levelProjects, levelRetry, levelSkills } from './levels';
import { generateMaze } from './generator';
import {
  clearDynamicCache,
  getDynamicCacheSize,
  mazeFromPath,
  normalizePathname,
  resolveFailDestination,
  resolvePortalDestination,
  stripRetrySuffix,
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
    expect(projects.compiled.portals).toHaveLength(0);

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

  it('normalizes trailing slashes, repeated slashes, and retry suffixes', () => {
    expect(normalizePathname('')).toBe('/');
    expect(normalizePathname('///')).toBe('/');
    expect(normalizePathname('/projects/')).toBe('/projects');
    expect(normalizePathname('skills//')).toBe('/skills');
    expect(normalizePathname('/endless/abc/retry/')).toBe('/endless/abc/retry');

    expect(stripRetrySuffix('/endless/abc/retry')).toBe('/endless/abc');
    expect(stripRetrySuffix('/endless/abc/retry/')).toBe('/endless/abc');
    expect(stripRetrySuffix('/endless/abc')).toBeNull();
    expect(stripRetrySuffix('/')).toBeNull();

    expect(mazeFromPath('/projects/').path).toBe('/projects');
    expect(mazeFromPath('/skills//').path).toBe('/skills');
    expect(mazeFromPath('/endless/my-seed/retry/').path).toBe('/endless/my-seed/retry');
    const endlessSlash = mazeFromPath('/endless/');
    expect(endlessSlash.id).toBe('endless');
    expect(endlessSlash.path).toMatch(/^\/endless\/[^/]+$/);
  });

  it('omits HOME portals across all static levels and leaves RETRY alone on levelRetry', () => {
    for (const map of [levelHome, levelProjects, levelSkills, levelContact, levelRetry]) {
      const compiled = compileMaze(map);
      for (const portal of compiled.portals) {
        expect(portal.destination).not.toBe('home');
        expect(portal.label).not.toBe('HOME');
      }
    }

    expect(compileMaze(levelProjects).portals).toHaveLength(0);
    expect(compileMaze(levelSkills).portals).toHaveLength(0);
    expect(compileMaze(levelContact).portals).toHaveLength(0);

    const retryPortals = compileMaze(levelRetry).portals;
    expect(retryPortals).toHaveLength(1);
    expect(retryPortals[0].destination).toBe('endless/retry');
    expect(retryPortals[0].label).toBe('RETRY');
  });
});
