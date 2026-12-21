import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createLaserEmitterGeometry, createRelayKeyGeometry, SharedGeometries } from './sharedGeometries';

describe('sharedGeometries', () => {
  it('builds a clean elongated 3D key geometry that fits inside one maze cell', () => {
    const geo = createRelayKeyGeometry();
    try {
      const positions = geo.getAttribute('position');
      const normals = geo.getAttribute('normal');
      expect(positions.count).toBeGreaterThan(0);
      expect(normals.count).toBe(positions.count);

      for (let i = 0; i < positions.array.length; i++) {
        expect(Number.isFinite(positions.array[i])).toBe(true);
      }
      for (let i = 0; i < normals.array.length; i++) {
        expect(Number.isFinite(normals.array[i])).toBe(true);
      }

      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      const box = geo.boundingBox;
      const sphere = geo.boundingSphere;
      expect(box).not.toBeNull();
      expect(sphere).not.toBeNull();
      if (!box || !sphere) return;

      expect(Number.isFinite(sphere.radius)).toBe(true);
      expect(sphere.radius).toBeGreaterThan(0);

      const size = new THREE.Vector3();
      box.getSize(size);
      expect(size.x).toBeGreaterThan(0.5);
      expect(size.x).toBeLessThan(0.8);
      expect(size.z).toBeGreaterThan(0.2);
      expect(size.z).toBeLessThan(0.5);
      expect(size.y).toBeGreaterThan(0.04);
      expect(size.y).toBeLessThan(0.2);
      expect(size.x).toBeGreaterThan(size.z * 1.5);
    } finally {
      geo.dispose();
    }
  });

  it('constructs and disposes SharedGeometries with relayKey, relayOrbPlane, and wave 2 geometries', () => {
    const emitter = createLaserEmitterGeometry();
    try {
      const pos = emitter.getAttribute('position');
      const norm = emitter.getAttribute('normal');
      expect(pos.count).toBeGreaterThan(0);
      expect(norm.count).toBe(pos.count);
      for (let i = 0; i < pos.array.length; i++) {
        expect(Number.isFinite(pos.array[i])).toBe(true);
      }
      for (let i = 0; i < norm.array.length; i++) {
        expect(Number.isFinite(norm.array[i])).toBe(true);
      }
    } finally {
      emitter.dispose();
    }

    const geometries = new SharedGeometries();
    expect(geometries.relayKey.getAttribute('position').count).toBeGreaterThan(0);
    expect(geometries.relayOrbPlane.getAttribute('position').count).toBe(4);
    expect(geometries.teleportPad.getAttribute('position').count).toBe(4);
    expect(geometries.laserEmitter.getAttribute('position').count).toBeGreaterThan(0);
    expect(geometries.laserBeam.getAttribute('position').count).toBe(4);
    expect(geometries.cryoPad.getAttribute('position').count).toBe(4);
    expect(() => geometries.dispose()).not.toThrow();
  });
});
