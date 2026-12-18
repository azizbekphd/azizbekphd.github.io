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

export class SharedGeometries {
  readonly wallBox: THREE.BoxGeometry;
  readonly floorPlane: THREE.PlaneGeometry;
  readonly portalFloor: THREE.ShapeGeometry;
  readonly portalBevel: THREE.LatheGeometry;
  readonly portalPit: THREE.LatheGeometry;
  readonly portalRing: THREE.RingGeometry;
  readonly trapFloor: THREE.ShapeGeometry;
  readonly trapBevel: THREE.LatheGeometry;
  readonly trapPit: THREE.LatheGeometry;
  readonly trapDoor: THREE.CylinderGeometry;
  readonly trapRing: THREE.RingGeometry;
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
    this.trapFloor.dispose();
    this.trapBevel.dispose();
    this.trapPit.dispose();
    this.trapDoor.dispose();
    this.trapRing.dispose();
    this.labelPlane.dispose();
    this.ballSphere.dispose();
  }
}
