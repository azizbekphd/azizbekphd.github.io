import { levelHome, levelProjects, levelSkills, levelContact, levelRetry } from './levels';
import type { LevelMap, MazeDescriptor } from './types';
import { generateMaze } from './generator';
import { compileMaze } from './compiledMaze';
import { withPerfMeasure } from '../utils/perf';

const MAX_DYNAMIC_CACHE_ENTRIES = 32;
const staticDescriptorCache = new Map<string, MazeDescriptor>();
const dynamicDescriptorCache = new Map<string, MazeDescriptor>();

function buildDescriptor(id: string, path: string, map: LevelMap): MazeDescriptor {
  const compiled = compileMaze(map);
  return {
    id,
    path,
    map,
    compiled,
    startPosition: [compiled.startX, 0.5, compiled.startZ],
  };
}

function getOrCreateStatic(path: string, create: () => MazeDescriptor): MazeDescriptor {
  const cached = staticDescriptorCache.get(path);
  if (cached) return cached;
  const descriptor = create();
  staticDescriptorCache.set(path, descriptor);
  return descriptor;
}

function getOrCreateDynamic(path: string, create: () => MazeDescriptor): MazeDescriptor {
  const cached = dynamicDescriptorCache.get(path);
  if (cached) {
    // Refresh LRU order
    dynamicDescriptorCache.delete(path);
    dynamicDescriptorCache.set(path, cached);
    return cached;
  }

  const descriptor = create();
  if (dynamicDescriptorCache.size >= MAX_DYNAMIC_CACHE_ENTRIES) {
    const oldestKey = dynamicDescriptorCache.keys().next().value;
    if (oldestKey !== undefined) {
      dynamicDescriptorCache.delete(oldestKey);
    }
  }
  dynamicDescriptorCache.set(path, descriptor);
  return descriptor;
}

export function randomSeed(): string {
  return Math.random().toString(36).substring(7) || 'seed1';
}

export function getDynamicCacheSize(): number {
  return dynamicDescriptorCache.size;
}

export function clearDynamicCache(): void {
  dynamicDescriptorCache.clear();
}

export function mazeFromPath(path: string): MazeDescriptor {
  if (path === '/projects') {
    return getOrCreateStatic(path, () => buildDescriptor('projects', path, levelProjects));
  }
  if (path === '/skills') {
    return getOrCreateStatic(path, () => buildDescriptor('skills', path, levelSkills));
  }
  if (path === '/contact') {
    return getOrCreateStatic(path, () => buildDescriptor('contact', path, levelContact));
  }

  if (path === '/endless') {
    const seed = randomSeed();
    const endlessPath = `/endless/${seed}`;
    return getOrCreateDynamic(endlessPath, () =>
      buildDescriptor(
        'endless',
        endlessPath,
        withPerfMeasure('routing.generateMaze', () => generateMaze(seed)),
      ),
    );
  }

  const retryMatch = path.match(/^\/endless\/([^/]+)\/retry$/);
  if (retryMatch) {
    return getOrCreateDynamic(path, () => buildDescriptor('retry', path, levelRetry));
  }

  const endlessMatch = path.match(/^\/endless\/([^/]+)$/);
  if (endlessMatch) {
    const seed = endlessMatch[1];
    const endlessPath = `/endless/${seed}`;
    return getOrCreateDynamic(endlessPath, () =>
      buildDescriptor(
        'endless',
        endlessPath,
        withPerfMeasure('routing.generateMaze', () => generateMaze(seed)),
      ),
    );
  }

  return getOrCreateStatic('/', () => buildDescriptor('home', '/', levelHome));
}

export function resolvePortalDestination(destinationId: string, currentPath: string): MazeDescriptor {
  if (destinationId === 'endless') {
    return mazeFromPath(`/endless/${randomSeed()}`);
  }
  if (destinationId === 'endless/retry') {
    const match = currentPath.match(/^\/endless\/([^/]+)/);
    const seed = match ? match[1] : randomSeed();
    return mazeFromPath(`/endless/${seed}`);
  }
  const normalizedPath = destinationId === 'home' ? '/' : `/${destinationId}`;
  return mazeFromPath(normalizedPath);
}

export function resolveFailDestination(currentPath: string): MazeDescriptor | null {
  const match = currentPath.match(/^\/endless\/([^/]+)/);
  if (!match) return null;
  return mazeFromPath(`/endless/${match[1]}/retry`);
}
