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

export class SharedGeometries {
  readonly wallBox: THREE.BoxGeometry;
  readonly floorPlane: THREE.PlaneGeometry;
  readonly portalFloor: THREE.ShapeGeometry;
  readonly portalPit: THREE.CylinderGeometry;
  readonly portalRing: THREE.RingGeometry;
  readonly trapFloor: THREE.ShapeGeometry;
  readonly trapPit: THREE.CylinderGeometry;
  readonly trapDoor: THREE.CylinderGeometry;
  readonly trapRing: THREE.RingGeometry;
  readonly labelPlane: THREE.PlaneGeometry;
  readonly ballSphere: THREE.SphereGeometry;

  constructor() {
    this.wallBox = new THREE.BoxGeometry(1, 1.08, 1);

    this.floorPlane = new THREE.PlaneGeometry(1, 1);
    this.floorPlane.rotateX(-Math.PI / 2);

    this.portalFloor = new THREE.ShapeGeometry(createCutoutSquareShape(PORTAL_HOLE_RADIUS), 24);
    this.portalFloor.rotateX(-Math.PI / 2);

    this.portalPit = new THREE.CylinderGeometry(PORTAL_HOLE_RADIUS, PORTAL_HOLE_RADIUS, 1.0, 24);

    this.portalRing = new THREE.RingGeometry(0.38, 0.45, 28);
    this.portalRing.rotateX(-Math.PI / 2);

    this.trapFloor = new THREE.ShapeGeometry(createCutoutSquareShape(TRAP_HOLE_RADIUS), 24);
    this.trapFloor.rotateX(-Math.PI / 2);

    this.trapPit = new THREE.CylinderGeometry(0.48, 0.48, 1.0, 24);

    this.trapDoor = new THREE.CylinderGeometry(0.44, 0.44, 0.05, 24);

    this.trapRing = new THREE.RingGeometry(0.44, 0.52, 28);
    this.trapRing.rotateX(-Math.PI / 2);

    this.labelPlane = new THREE.PlaneGeometry(1, 1);
    this.labelPlane.rotateX(-Math.PI / 2);

    this.ballSphere = new THREE.SphereGeometry(BALL_RADIUS, 32, 24);
  }

  dispose(): void {
    this.wallBox.dispose();
    this.floorPlane.dispose();
    this.portalFloor.dispose();
    this.portalPit.dispose();
    this.portalRing.dispose();
    this.trapFloor.dispose();
    this.trapPit.dispose();
    this.trapDoor.dispose();
    this.trapRing.dispose();
    this.labelPlane.dispose();
    this.ballSphere.dispose();
  }
}
