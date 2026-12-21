import * as THREE from 'three';
import { BALL_RADIUS, PORTAL_HOLE_RADIUS, TRAP_HOLE_RADIUS } from './constants';

function createCutoutSquareShape(holeRadius: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, -0.5);
  shape.lineTo(0.5, -0.5);
  shape.lineTo(0.5, 0.5);
  shape.lineTo(-0.5, 0.5);
  shape.lineTo(-0.5, -0.5);

  const hole = new THREE.Path();
  hole.absarc(0, 0, holeRadius, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  return shape;
}

function createBevelCollarGeometry(
  profile: readonly [number, number][],
  segments = 36,
): THREE.LatheGeometry {
  const points = profile.map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(points, segments);
}

function createShaftCupGeometry(
  radius: number,
  depth: number,
  segments = 36,
): THREE.LatheGeometry {
  // Top-to-bottom-to-center ordering yields inward wall normals and upward floor normals (FrontSide)
  const points = [
    new THREE.Vector2(radius, -0.02),
    new THREE.Vector2(radius, -depth),
    new THREE.Vector2(0, -depth),
  ];
  return new THREE.LatheGeometry(points, segments);
}

function createBlackHoleFunnelGeometry(
  radius: number,
  depth: number,
  segments = 48,
): THREE.LatheGeometry {
  // Curved throat profile in top-to-bottom-to-center order keeps inward walls visible from overhead
  const steps: readonly [number, number][] = [
    [1.0, -0.005],
    [0.95, -0.10],
    [0.86, -0.22],
    [0.74, -0.35],
    [0.60, -0.49],
    [0.45, -0.63],
    [0.31, -0.76],
    [0.18, -0.87],
    [0.08, -0.95],
    [0.0, -1.0],
  ];
  const points = steps.map(([rFrac, yFrac]) => new THREE.Vector2(radius * rFrac, depth * yFrac));
  return new THREE.LatheGeometry(points, segments);
}

function createFragilePitGeometry(depth = 1.35): THREE.LatheGeometry {
  // 4-segment lathe rotated 45 deg produces a square shaft with inward-facing walls
  const outerR = 0.50 * Math.SQRT2;
  const innerR = 0.475 * Math.SQRT2;
  const points = [
    new THREE.Vector2(outerR, 0.0),
    new THREE.Vector2(innerR, 0.0),
    new THREE.Vector2(innerR, -depth),
    new THREE.Vector2(0.0, -depth),
  ];
  const geo = new THREE.LatheGeometry(points, 4);
  geo.rotateY(Math.PI / 4);
  return geo;
}

function createBumperBodyGeometry(segments = 32): THREE.LatheGeometry {
  // Bottom-to-top-to-center order yields outward side normals and upward cap normal
  const points = [
    new THREE.Vector2(0.275, 0.0),
    new THREE.Vector2(0.265, 0.04),
    new THREE.Vector2(0.256, 0.09),
    new THREE.Vector2(0.262, 0.19),
    new THREE.Vector2(0.262, 0.39),
    new THREE.Vector2(0.242, 0.44),
    new THREE.Vector2(0.200, 0.47),
    new THREE.Vector2(0.0, 0.47),
  ];
  return new THREE.LatheGeometry(points, segments);
}

export function createRelayKeyGeometry(): THREE.ExtrudeGeometry {
  const cx = -0.17;
  const bowR = 0.165;
  const holeR = 0.08;
  const shaftH = 0.036;
  const alpha = Math.asin(shaftH / bowR);
  const joinX = cx + bowR * Math.cos(alpha);

  const shape = new THREE.Shape();
  shape.moveTo(joinX, shaftH);
  shape.absarc(cx, 0, bowR, alpha, Math.PI * 2 - alpha, false);
  shape.lineTo(0.105, -shaftH);
  shape.lineTo(0.105, -0.125);
  shape.lineTo(0.175, -0.125);
  shape.lineTo(0.175, -shaftH);
  shape.lineTo(0.235, -shaftH);
  shape.lineTo(0.235, -0.165);
  shape.lineTo(0.315, -0.165);
  shape.lineTo(0.315, shaftH);
  shape.closePath();

  const hole = new THREE.Path();
  hole.absarc(cx, 0, holeR, 0, Math.PI * 2, true);
  shape.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.052,
    bevelEnabled: true,
    bevelThickness: 0.016,
    bevelSize: 0.01,
    bevelSegments: 2,
    curveSegments: 24,
  });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  geo.computeVertexNormals();
  return geo;
}

export function createLaserEmitterGeometry(): THREE.BufferGeometry {
  const left = new THREE.BoxGeometry(0.09, 0.42, 0.24).toNonIndexed();
  left.translate(-0.455, 0.25, 0);
  const right = new THREE.BoxGeometry(0.09, 0.42, 0.24).toNonIndexed();
  right.translate(0.455, 0.25, 0);

  const lPos = left.getAttribute('position').array as Float32Array;
  const rPos = right.getAttribute('position').array as Float32Array;
  const lNorm = left.getAttribute('normal').array as Float32Array;
  const rNorm = right.getAttribute('normal').array as Float32Array;
  const lUv = left.getAttribute('uv').array as Float32Array;
  const rUv = right.getAttribute('uv').array as Float32Array;

  const positions = new Float32Array(lPos.length + rPos.length);
  positions.set(lPos, 0);
  positions.set(rPos, lPos.length);

  const normals = new Float32Array(lNorm.length + rNorm.length);
  normals.set(lNorm, 0);
  normals.set(rNorm, lNorm.length);

  const uvs = new Float32Array(lUv.length + rUv.length);
  uvs.set(lUv, 0);
  uvs.set(rUv, lUv.length);

  left.dispose();
  right.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

export class SharedGeometries {
  readonly wallBox: THREE.BoxGeometry;
  readonly floorPlane: THREE.PlaneGeometry;
  readonly portalFloor: THREE.ShapeGeometry;
  readonly portalBevel: THREE.LatheGeometry;
  readonly portalPit: THREE.LatheGeometry;
  readonly portalRing: THREE.RingGeometry;
  readonly portalShield: THREE.CircleGeometry;
  readonly trapFloor: THREE.ShapeGeometry;
  readonly trapBevel: THREE.LatheGeometry;
  readonly trapPit: THREE.LatheGeometry;
  readonly trapDoor: THREE.CylinderGeometry;
  readonly trapRing: THREE.RingGeometry;
  readonly relayPad: THREE.PlaneGeometry;
  readonly relayKey: THREE.ExtrudeGeometry;
  readonly relayOrbPlane: THREE.PlaneGeometry;
  readonly fragilePit: THREE.LatheGeometry;
  readonly fragilePlate: THREE.BoxGeometry;
  readonly boostPad: THREE.PlaneGeometry;
  readonly bumperBody: THREE.LatheGeometry;
  readonly teleportPad: THREE.PlaneGeometry;
  readonly laserEmitter: THREE.BufferGeometry;
  readonly laserBeam: THREE.PlaneGeometry;
  readonly cryoPad: THREE.PlaneGeometry;
  readonly blackHolePit: THREE.LatheGeometry;
  readonly blackHoleRing: THREE.PlaneGeometry;
  readonly labelPlane: THREE.PlaneGeometry;
  readonly ballSphere: THREE.SphereGeometry;

  constructor() {
    this.wallBox = new THREE.BoxGeometry(1, 1.08, 1);

    this.floorPlane = new THREE.PlaneGeometry(1, 1);
    this.floorPlane.rotateX(-Math.PI / 2);

    this.portalFloor = new THREE.ShapeGeometry(createCutoutSquareShape(PORTAL_HOLE_RADIUS), 32);
    this.portalFloor.rotateX(-Math.PI / 2);

    this.portalBevel = createBevelCollarGeometry([
      [0.478, -0.002],
      [0.468, 0.016],
      [0.435, 0.020],
      [0.406, 0.008],
      [0.396, -0.022],
      [0.396, -0.115],
    ]);

    this.portalPit = createShaftCupGeometry(0.395, 1.6, 36);

    this.portalRing = new THREE.RingGeometry(0.388, 0.478, 36);
    this.portalRing.rotateX(-Math.PI / 2);

    this.portalShield = new THREE.CircleGeometry(0.44, 36);
    this.portalShield.rotateX(-Math.PI / 2);

    this.trapFloor = new THREE.ShapeGeometry(createCutoutSquareShape(TRAP_HOLE_RADIUS), 32);
    this.trapFloor.rotateX(-Math.PI / 2);

    this.trapBevel = createBevelCollarGeometry([
      [0.496, -0.002],
      [0.488, 0.012],
      [0.460, 0.015],
      [0.448, 0.004],
      [0.446, -0.020],
      [0.446, -0.110],
    ]);

    this.trapPit = createShaftCupGeometry(0.445, 1.4, 36);

    this.trapDoor = new THREE.CylinderGeometry(0.44, 0.44, 0.04, 32);

    this.trapRing = new THREE.RingGeometry(0.432, 0.494, 36);
    this.trapRing.rotateX(-Math.PI / 2);

    this.relayPad = new THREE.PlaneGeometry(0.92, 0.92);
    this.relayPad.rotateX(-Math.PI / 2);

    this.relayKey = createRelayKeyGeometry();

    this.relayOrbPlane = new THREE.PlaneGeometry(2.6, 0.95);
    this.relayOrbPlane.rotateX(-Math.PI / 2);

    this.fragilePit = createFragilePitGeometry(1.35);

    this.fragilePlate = new THREE.BoxGeometry(0.95, 0.04, 0.95);

    this.boostPad = new THREE.PlaneGeometry(0.92, 0.92);
    this.boostPad.rotateX(-Math.PI / 2);

    this.bumperBody = createBumperBodyGeometry(32);

    this.teleportPad = new THREE.PlaneGeometry(0.94, 0.94);
    this.teleportPad.rotateX(-Math.PI / 2);

    this.laserEmitter = createLaserEmitterGeometry();

    this.laserBeam = new THREE.PlaneGeometry(0.92, 0.34);
    this.laserBeam.rotateX(-Math.PI / 2);

    this.cryoPad = new THREE.PlaneGeometry(0.98, 0.98);
    this.cryoPad.rotateX(-Math.PI / 2);

    this.blackHolePit = createBlackHoleFunnelGeometry(1.0, 2.6, 48);

    this.blackHoleRing = new THREE.PlaneGeometry(3.6, 3.6);
    this.blackHoleRing.rotateX(-Math.PI / 2);

    this.labelPlane = new THREE.PlaneGeometry(1, 1);
    this.labelPlane.rotateX(-Math.PI / 2);

    this.ballSphere = new THREE.SphereGeometry(BALL_RADIUS, 40, 28);
  }

  dispose(): void {
    this.wallBox.dispose();
    this.floorPlane.dispose();
    this.portalFloor.dispose();
    this.portalBevel.dispose();
    this.portalPit.dispose();
    this.portalRing.dispose();
    this.portalShield.dispose();
    this.trapFloor.dispose();
    this.trapBevel.dispose();
    this.trapPit.dispose();
    this.trapDoor.dispose();
    this.trapRing.dispose();
    this.relayPad.dispose();
    this.relayKey.dispose();
    this.relayOrbPlane.dispose();
    this.fragilePit.dispose();
    this.fragilePlate.dispose();
    this.boostPad.dispose();
    this.bumperBody.dispose();
    this.teleportPad.dispose();
    this.laserEmitter.dispose();
    this.laserBeam.dispose();
    this.cryoPad.dispose();
    this.blackHolePit.dispose();
    this.blackHoleRing.dispose();
    this.labelPlane.dispose();
    this.ballSphere.dispose();
  }
}
