import * as THREE from 'three';
import type { CompiledMaze } from '../maze/compiledMaze';
import {
  BLACK_HOLE_MAX_RADIUS,
  KEY_PICKUP_PULSE_SECONDS,
  SLOT_MAX_BOOSTS,
  SLOT_MAX_BUMPERS,
  SLOT_MAX_CRYOS,
  SLOT_MAX_FLOORS,
  SLOT_MAX_FRAGILE,
  SLOT_MAX_LASERS,
  SLOT_MAX_PORTALS,
  SLOT_MAX_RELAYS,
  SLOT_MAX_TELEPORTERS,
  SLOT_MAX_TRAPS,
  SLOT_MAX_WALLS,
} from './constants';
import { LabelTextureCache } from './LabelTextureCache';
import {
  createSlotMaterials,
  createSlotUniforms,
  disposeSlotMaterials,
  type SlotMaterials,
  type SlotRevealUniforms,
} from './MazeMaterials';
import { SharedGeometries } from './sharedGeometries';
import { TrailBuffer } from './trail';

const LABEL_WORLD_HEIGHT = 0.58;
const _tempColor = new THREE.Color();

function initIdentityMatrices(mesh: THREE.InstancedMesh, maxCount: number): void {
  const arr = mesh.instanceMatrix.array as Float32Array;
  arr.fill(0);
  for (let i = 0; i < maxCount; i++) {
    const base = i * 16;
    arr[base] = 1;
    arr[base + 5] = 1;
    arr[base + 10] = 1;
    arr[base + 15] = 1;
  }
  mesh.frustumCulled = false;
}

function setInstanceTranslation(
  mesh: THREE.InstancedMesh,
  index: number,
  x: number,
  y: number,
  z: number,
): void {
  const arr = mesh.instanceMatrix.array as Float32Array;
  const base = index * 16;
  arr[base + 12] = x;
  arr[base + 13] = y;
  arr[base + 14] = z;
}

function setInstanceTransformY(
  mesh: THREE.InstancedMesh,
  index: number,
  x: number,
  y: number,
  z: number,
  rotY: number,
): void {
  const arr = mesh.instanceMatrix.array as Float32Array;
  const base = index * 16;
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  arr[base] = c;
  arr[base + 1] = 0;
  arr[base + 2] = -s;
  arr[base + 4] = 0;
  arr[base + 5] = 1;
  arr[base + 6] = 0;
  arr[base + 8] = s;
  arr[base + 9] = 0;
  arr[base + 10] = c;
  arr[base + 12] = x;
  arr[base + 13] = y;
  arr[base + 14] = z;
}

function commitInstanceWrites(mesh: THREE.InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
  if (count > 0) {
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.addUpdateRange(0, count * 16);
    mesh.instanceMatrix.needsUpdate = true;
  }
}

function attachWallMaskAttribute(
  baseGeometry: THREE.BufferGeometry,
  storage: Float32Array,
): [THREE.BufferGeometry, THREE.InstancedBufferAttribute] {
  const geo = baseGeometry.clone();
  const attr = new THREE.InstancedBufferAttribute(storage, 1);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aWallMask', attr);
  return [geo, attr];
}

function commitInstancedAttribute(
  attr: THREE.InstancedBufferAttribute,
  count: number,
  stride = 1,
): void {
  if (count <= 0) return;
  attr.clearUpdateRanges();
  attr.addUpdateRange(0, count * stride);
  attr.needsUpdate = true;
}

function impactDuration(strength: number): number {
  return 0.22 + 0.3 * strength;
}

export interface RelayGuideTarget {
  x: number;
  z: number;
  active: boolean;
}

export class BoardSlot {
  readonly group = new THREE.Group();
  readonly uniforms: SlotRevealUniforms;
  readonly materials: SlotMaterials;

  readonly wallMesh: THREE.InstancedMesh;
  readonly floorMesh: THREE.InstancedMesh;
  readonly portalFloorMesh: THREE.InstancedMesh;
  readonly portalBevelMesh: THREE.InstancedMesh;
  readonly portalPitMesh: THREE.InstancedMesh;
  readonly portalRingMesh: THREE.InstancedMesh;
  readonly portalShieldMesh: THREE.Mesh;
  readonly trapFloorMesh: THREE.InstancedMesh;
  readonly trapBevelMesh: THREE.InstancedMesh;
  readonly trapPitMesh: THREE.InstancedMesh;
  readonly trapDoorMesh: THREE.InstancedMesh;
  readonly trapRingMesh: THREE.InstancedMesh;
  readonly relayPadMesh: THREE.InstancedMesh;
  readonly relayKeyMesh: THREE.InstancedMesh;
  readonly relayOrbMesh: THREE.InstancedMesh;
  readonly fragilePitMesh: THREE.InstancedMesh;
  readonly fragilePlateMesh: THREE.InstancedMesh;
  readonly boostPadMesh: THREE.InstancedMesh;
  readonly bumperMesh: THREE.InstancedMesh;
  readonly teleportPadMesh: THREE.InstancedMesh;
  readonly laserEmitterMesh: THREE.InstancedMesh;
  readonly laserBeamMesh: THREE.InstancedMesh;
  readonly cryoPadMesh: THREE.InstancedMesh;
  readonly blackHolePitMesh: THREE.Mesh;
  readonly blackHoleRingMesh: THREE.Mesh;
  readonly labelMeshes: THREE.Mesh[] = [];

  private readonly wallGeo: THREE.BufferGeometry;
  private readonly wallWallMasks = new Float32Array(SLOT_MAX_WALLS);
  private readonly wallWallMaskAttr: THREE.InstancedBufferAttribute;
  private readonly floorGeo: THREE.BufferGeometry;
  private readonly floorWallMasks = new Float32Array(SLOT_MAX_FLOORS);
  private readonly floorWallMaskAttr: THREE.InstancedBufferAttribute;
  private readonly portalFloorGeo: THREE.BufferGeometry;
  private readonly portalWallMasks = new Float32Array(SLOT_MAX_PORTALS);
  private readonly portalWallMaskAttr: THREE.InstancedBufferAttribute;
  private readonly trapFloorGeo: THREE.BufferGeometry;
  private readonly trapWallMasks = new Float32Array(SLOT_MAX_TRAPS);
  private readonly trapWallMaskAttr: THREE.InstancedBufferAttribute;

  private readonly trapPitGeo: THREE.BufferGeometry;
  private readonly trapDoorGeo: THREE.BufferGeometry;
  private readonly trapRingGeo: THREE.BufferGeometry;
  private readonly trapSlideDirs = new Float32Array(SLOT_MAX_TRAPS * 2);
  private readonly trapSlideAttr: THREE.InstancedBufferAttribute;
  private readonly trapStates = new Float32Array(SLOT_MAX_TRAPS * 4);
  private readonly trapStateAttr: THREE.InstancedBufferAttribute;

  private readonly relayPadGeo: THREE.BufferGeometry;
  private readonly relayKeyGeo: THREE.BufferGeometry;
  private readonly relayStates = new Float32Array(SLOT_MAX_RELAYS);
  private readonly relayStateAttr: THREE.InstancedBufferAttribute;

  private readonly relayOrbGeo: THREE.BufferGeometry;
  private readonly orbPosDirs = new Float32Array(SLOT_MAX_RELAYS * 4);
  private readonly orbPosDirAttr: THREE.InstancedBufferAttribute;
  private readonly orbStates = new Float32Array(SLOT_MAX_RELAYS * 4);
  private readonly orbStateAttr: THREE.InstancedBufferAttribute;

  private readonly fragilePlateGeo: THREE.BufferGeometry;
  private readonly fragileStates = new Float32Array(SLOT_MAX_FRAGILE * 2);
  private readonly fragileStateAttr: THREE.InstancedBufferAttribute;

  private readonly boostPadGeo: THREE.BufferGeometry;
  private readonly boostDirs = new Float32Array(SLOT_MAX_BOOSTS * 2);
  private readonly boostDirAttr: THREE.InstancedBufferAttribute;

  private readonly bumperGeo: THREE.BufferGeometry;
  private readonly bumperHits = new Float32Array(SLOT_MAX_BUMPERS);
  private readonly bumperHitAttr: THREE.InstancedBufferAttribute;

  private readonly teleportPadGeo: THREE.BufferGeometry;
  private readonly teleportMetas = new Float32Array(SLOT_MAX_TELEPORTERS * 4);
  private readonly teleportMetaAttr: THREE.InstancedBufferAttribute;
  private readonly teleportStates = new Float32Array(SLOT_MAX_TELEPORTERS * 2);
  private readonly teleportStateAttr: THREE.InstancedBufferAttribute;

  private readonly laserEmitterGeo: THREE.BufferGeometry;
  private readonly laserBeamGeo: THREE.BufferGeometry;
  private readonly laserStates = new Float32Array(SLOT_MAX_LASERS * 3);
  private readonly laserStateAttr: THREE.InstancedBufferAttribute;

  private readonly cryoPadGeo: THREE.BufferGeometry;

  private readonly trail: TrailBuffer;

  private isTransparentMode = false;
  private readonly labels: LabelTextureCache;
  private readonly maxAnisotropy: number;

  constructor(geometries: SharedGeometries, labels: LabelTextureCache, maxAnisotropy = 4) {
    this.labels = labels;
    this.maxAnisotropy = maxAnisotropy;
    this.uniforms = createSlotUniforms();
    this.materials = createSlotMaterials(this.uniforms);
    this.trail = new TrailBuffer(this.uniforms.uTrailPoints.value, this.uniforms.uTrailBounds.value);

    // Clone lightweight geometry wrappers so Slot A & Slot B own independent aWallMask buffers
    [this.wallGeo, this.wallWallMaskAttr] = attachWallMaskAttribute(
      geometries.wallBox,
      this.wallWallMasks,
    );
    this.wallMesh = new THREE.InstancedMesh(this.wallGeo, this.materials.wallMat, SLOT_MAX_WALLS);
    this.wallMesh.customDepthMaterial = this.materials.wallDepthMat;
    this.wallMesh.castShadow = true;
    this.wallMesh.receiveShadow = true;
    initIdentityMatrices(this.wallMesh, SLOT_MAX_WALLS);

    [this.floorGeo, this.floorWallMaskAttr] = attachWallMaskAttribute(
      geometries.floorPlane,
      this.floorWallMasks,
    );
    this.floorMesh = new THREE.InstancedMesh(this.floorGeo, this.materials.floorMat, SLOT_MAX_FLOORS);
    this.floorMesh.receiveShadow = true;
    initIdentityMatrices(this.floorMesh, SLOT_MAX_FLOORS);

    [this.portalFloorGeo, this.portalWallMaskAttr] = attachWallMaskAttribute(
      geometries.portalFloor,
      this.portalWallMasks,
    );
    this.portalFloorMesh = new THREE.InstancedMesh(
      this.portalFloorGeo,
      this.materials.floorMat,
      SLOT_MAX_PORTALS,
    );
    this.portalFloorMesh.receiveShadow = true;
    initIdentityMatrices(this.portalFloorMesh, SLOT_MAX_PORTALS);

    this.portalBevelMesh = new THREE.InstancedMesh(
      geometries.portalBevel,
      this.materials.bevelMat,
      SLOT_MAX_PORTALS,
    );
    this.portalBevelMesh.receiveShadow = true;
    initIdentityMatrices(this.portalBevelMesh, SLOT_MAX_PORTALS);

    this.portalPitMesh = new THREE.InstancedMesh(
      geometries.portalPit,
      this.materials.portalPitMat,
      SLOT_MAX_PORTALS,
    );
    this.portalPitMesh.receiveShadow = false;
    initIdentityMatrices(this.portalPitMesh, SLOT_MAX_PORTALS);
    // Pre-allocate instanceColor so USE_INSTANCING_COLOR compiles at startup warmup
    for (let i = 0; i < SLOT_MAX_PORTALS; i++) {
      this.portalPitMesh.setColorAt(i, _tempColor.set('#ffffff'));
    }

    this.portalRingMesh = new THREE.InstancedMesh(
      geometries.portalRing,
      this.materials.portalRingMat,
      SLOT_MAX_PORTALS,
    );
    initIdentityMatrices(this.portalRingMesh, SLOT_MAX_PORTALS);
    for (let i = 0; i < SLOT_MAX_PORTALS; i++) {
      this.portalRingMesh.setColorAt(i, _tempColor.set('#ffffff'));
    }

    this.portalShieldMesh = new THREE.Mesh(
      geometries.portalShield,
      this.materials.portalShieldMat,
    );
    this.portalShieldMesh.frustumCulled = false;
    this.portalShieldMesh.renderOrder = 1;
    this.portalShieldMesh.visible = false;

    [this.trapFloorGeo, this.trapWallMaskAttr] = attachWallMaskAttribute(
      geometries.trapFloor,
      this.trapWallMasks,
    );
    this.trapFloorMesh = new THREE.InstancedMesh(
      this.trapFloorGeo,
      this.materials.floorMat,
      SLOT_MAX_TRAPS,
    );
    this.trapFloorMesh.receiveShadow = true;
    initIdentityMatrices(this.trapFloorMesh, SLOT_MAX_TRAPS);

    this.trapBevelMesh = new THREE.InstancedMesh(
      geometries.trapBevel,
      this.materials.bevelMat,
      SLOT_MAX_TRAPS,
    );
    this.trapBevelMesh.receiveShadow = true;
    initIdentityMatrices(this.trapBevelMesh, SLOT_MAX_TRAPS);

    this.trapStateAttr = new THREE.InstancedBufferAttribute(this.trapStates, 4);
    this.trapStateAttr.setUsage(THREE.DynamicDrawUsage);

    // Clone lightweight geometry wrappers so Slot A & Slot B own independent trap buffers
    this.trapPitGeo = geometries.trapPit.clone();
    this.trapPitGeo.setAttribute('aTrapState', this.trapStateAttr);
    this.trapPitMesh = new THREE.InstancedMesh(
      this.trapPitGeo,
      this.materials.trapPitMat,
      SLOT_MAX_TRAPS,
    );
    this.trapPitMesh.receiveShadow = false;
    initIdentityMatrices(this.trapPitMesh, SLOT_MAX_TRAPS);

    this.trapDoorGeo = geometries.trapDoor.clone();
    this.trapSlideAttr = new THREE.InstancedBufferAttribute(this.trapSlideDirs, 2);
    this.trapSlideAttr.setUsage(THREE.DynamicDrawUsage);
    this.trapDoorGeo.setAttribute('aSlideDir', this.trapSlideAttr);
    this.trapDoorGeo.setAttribute('aTrapState', this.trapStateAttr);

    this.trapDoorMesh = new THREE.InstancedMesh(this.trapDoorGeo, this.materials.trapDoorMat, SLOT_MAX_TRAPS);
    this.trapDoorMesh.receiveShadow = true;
    initIdentityMatrices(this.trapDoorMesh, SLOT_MAX_TRAPS);

    this.trapRingGeo = geometries.trapRing.clone();
    this.trapRingGeo.setAttribute('aTrapState', this.trapStateAttr);
    this.trapRingMesh = new THREE.InstancedMesh(this.trapRingGeo, this.materials.trapRingMat, SLOT_MAX_TRAPS);
    initIdentityMatrices(this.trapRingMesh, SLOT_MAX_TRAPS);

    this.relayStateAttr = new THREE.InstancedBufferAttribute(this.relayStates, 1);
    this.relayStateAttr.setUsage(THREE.DynamicDrawUsage);
    this.relayPadGeo = geometries.relayPad.clone();
    this.relayPadGeo.setAttribute('aRelayState', this.relayStateAttr);
    this.relayPadMesh = new THREE.InstancedMesh(
      this.relayPadGeo,
      this.materials.relayPadMat,
      SLOT_MAX_RELAYS,
    );
    this.relayPadMesh.renderOrder = 1;
    initIdentityMatrices(this.relayPadMesh, SLOT_MAX_RELAYS);

    this.relayKeyGeo = geometries.relayKey.clone();
    this.relayKeyGeo.setAttribute('aRelayState', this.relayStateAttr);
    this.relayKeyMesh = new THREE.InstancedMesh(
      this.relayKeyGeo,
      this.materials.relayKeyMat,
      SLOT_MAX_RELAYS,
    );
    this.relayKeyMesh.customDepthMaterial = this.materials.relayKeyDepthMat;
    this.relayKeyMesh.castShadow = true;
    initIdentityMatrices(this.relayKeyMesh, SLOT_MAX_RELAYS);

    this.orbPosDirAttr = new THREE.InstancedBufferAttribute(this.orbPosDirs, 4);
    this.orbPosDirAttr.setUsage(THREE.DynamicDrawUsage);
    this.orbStateAttr = new THREE.InstancedBufferAttribute(this.orbStates, 4);
    this.orbStateAttr.setUsage(THREE.DynamicDrawUsage);
    this.relayOrbGeo = geometries.relayOrbPlane.clone();
    this.relayOrbGeo.setAttribute('aOrbPosDir', this.orbPosDirAttr);
    this.relayOrbGeo.setAttribute('aOrbState', this.orbStateAttr);
    this.relayOrbMesh = new THREE.InstancedMesh(
      this.relayOrbGeo,
      this.materials.relayOrbMat,
      SLOT_MAX_RELAYS,
    );
    this.relayOrbMesh.renderOrder = 3;
    initIdentityMatrices(this.relayOrbMesh, SLOT_MAX_RELAYS);
    this.relayOrbMesh.count = 0;
    this.relayOrbMesh.visible = false;

    this.fragilePitMesh = new THREE.InstancedMesh(
      geometries.fragilePit,
      this.materials.fragilePitMat,
      SLOT_MAX_FRAGILE,
    );
    this.fragilePitMesh.receiveShadow = false;
    initIdentityMatrices(this.fragilePitMesh, SLOT_MAX_FRAGILE);

    this.fragileStateAttr = new THREE.InstancedBufferAttribute(this.fragileStates, 2);
    this.fragileStateAttr.setUsage(THREE.DynamicDrawUsage);
    this.fragilePlateGeo = geometries.fragilePlate.clone();
    this.fragilePlateGeo.setAttribute('aFragileState', this.fragileStateAttr);
    this.fragilePlateMesh = new THREE.InstancedMesh(
      this.fragilePlateGeo,
      this.materials.fragilePlateMat,
      SLOT_MAX_FRAGILE,
    );
    this.fragilePlateMesh.receiveShadow = true;
    initIdentityMatrices(this.fragilePlateMesh, SLOT_MAX_FRAGILE);

    this.boostDirAttr = new THREE.InstancedBufferAttribute(this.boostDirs, 2);
    this.boostDirAttr.setUsage(THREE.DynamicDrawUsage);
    this.boostPadGeo = geometries.boostPad.clone();
    this.boostPadGeo.setAttribute('aBoostDir', this.boostDirAttr);
    this.boostPadMesh = new THREE.InstancedMesh(
      this.boostPadGeo,
      this.materials.boostPadMat,
      SLOT_MAX_BOOSTS,
    );
    this.boostPadMesh.renderOrder = 1;
    initIdentityMatrices(this.boostPadMesh, SLOT_MAX_BOOSTS);

    this.bumperHitAttr = new THREE.InstancedBufferAttribute(this.bumperHits, 1);
    this.bumperHitAttr.setUsage(THREE.DynamicDrawUsage);
    this.bumperGeo = geometries.bumperBody.clone();
    this.bumperGeo.setAttribute('aBumperHit', this.bumperHitAttr);
    this.bumperMesh = new THREE.InstancedMesh(
      this.bumperGeo,
      this.materials.bumperMat,
      SLOT_MAX_BUMPERS,
    );
    this.bumperMesh.castShadow = true;
    this.bumperMesh.receiveShadow = true;
    initIdentityMatrices(this.bumperMesh, SLOT_MAX_BUMPERS);

    this.teleportMetaAttr = new THREE.InstancedBufferAttribute(this.teleportMetas, 4);
    this.teleportMetaAttr.setUsage(THREE.DynamicDrawUsage);
    this.teleportStateAttr = new THREE.InstancedBufferAttribute(this.teleportStates, 2);
    this.teleportStateAttr.setUsage(THREE.DynamicDrawUsage);
    this.teleportPadGeo = geometries.teleportPad.clone();
    this.teleportPadGeo.setAttribute('aTeleportMeta', this.teleportMetaAttr);
    this.teleportPadGeo.setAttribute('aTeleportState', this.teleportStateAttr);
    this.teleportPadMesh = new THREE.InstancedMesh(
      this.teleportPadGeo,
      this.materials.teleportPadMat,
      SLOT_MAX_TELEPORTERS,
    );
    this.teleportPadMesh.renderOrder = 1;
    initIdentityMatrices(this.teleportPadMesh, SLOT_MAX_TELEPORTERS);
    // Pre-allocate instanceColor so USE_INSTANCING_COLOR compiles during startup warmup
    for (let i = 0; i < SLOT_MAX_TELEPORTERS; i++) {
      this.teleportPadMesh.setColorAt(i, _tempColor.set('#b45cff'));
    }

    this.laserStateAttr = new THREE.InstancedBufferAttribute(this.laserStates, 3);
    this.laserStateAttr.setUsage(THREE.DynamicDrawUsage);
    this.laserEmitterGeo = geometries.laserEmitter.clone();
    this.laserEmitterGeo.setAttribute('aLaserState', this.laserStateAttr);
    this.laserEmitterMesh = new THREE.InstancedMesh(
      this.laserEmitterGeo,
      this.materials.laserEmitterMat,
      SLOT_MAX_LASERS,
    );
    this.laserEmitterMesh.castShadow = true;
    this.laserEmitterMesh.receiveShadow = true;
    initIdentityMatrices(this.laserEmitterMesh, SLOT_MAX_LASERS);

    this.laserBeamGeo = geometries.laserBeam.clone();
    this.laserBeamGeo.setAttribute('aLaserState', this.laserStateAttr);
    this.laserBeamMesh = new THREE.InstancedMesh(
      this.laserBeamGeo,
      this.materials.laserBeamMat,
      SLOT_MAX_LASERS,
    );
    this.laserBeamMesh.renderOrder = 2;
    initIdentityMatrices(this.laserBeamMesh, SLOT_MAX_LASERS);

    this.cryoPadGeo = geometries.cryoPad.clone();
    this.cryoPadMesh = new THREE.InstancedMesh(
      this.cryoPadGeo,
      this.materials.cryoPadMat,
      SLOT_MAX_CRYOS,
    );
    this.cryoPadMesh.renderOrder = 1;
    initIdentityMatrices(this.cryoPadMesh, SLOT_MAX_CRYOS);

    this.blackHolePitMesh = new THREE.Mesh(geometries.blackHolePit, this.materials.blackHolePitMat);
    this.blackHolePitMesh.frustumCulled = false;
    this.blackHolePitMesh.visible = false;

    this.blackHoleRingMesh = new THREE.Mesh(geometries.blackHoleRing, this.materials.blackHoleRingMat);
    this.blackHoleRingMesh.frustumCulled = false;
    this.blackHoleRingMesh.renderOrder = 2;
    this.blackHoleRingMesh.visible = false;

    this.group.add(
      this.wallMesh,
      this.floorMesh,
      this.portalFloorMesh,
      this.portalBevelMesh,
      this.portalPitMesh,
      this.portalRingMesh,
      this.portalShieldMesh,
      this.trapFloorMesh,
      this.trapBevelMesh,
      this.trapPitMesh,
      this.trapDoorMesh,
      this.trapRingMesh,
      this.relayPadMesh,
      this.relayKeyMesh,
      this.relayOrbMesh,
      this.fragilePitMesh,
      this.fragilePlateMesh,
      this.boostPadMesh,
      this.bumperMesh,
      this.teleportPadMesh,
      this.laserEmitterMesh,
      this.laserBeamMesh,
      this.cryoPadMesh,
      this.blackHolePitMesh,
      this.blackHoleRingMesh,
    );

    const warmupTex = this.labels.get('PROJECTS', this.maxAnisotropy);
    for (let i = 0; i < SLOT_MAX_PORTALS; i++) {
      const mat = this.materials.labelMats[i];
      mat.map = warmupTex.texture;
      const mesh = new THREE.Mesh(geometries.labelPlane, mat);
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.labelMeshes.push(mesh);
      this.group.add(mesh);
    }
  }

  /**
   * Populates 1 instance of every mesh for startup GPU shader warmup before any gameplay frame.
   */
  populateWarmupData(): void {
    this.group.visible = true;

    setInstanceTranslation(this.wallMesh, 0, 0, 0.46, 0);
    this.wallWallMasks[0] = 0;
    this.wallWallMaskAttr.needsUpdate = true;
    commitInstanceWrites(this.wallMesh, 1);

    setInstanceTranslation(this.floorMesh, 0, 0, -0.05, 0);
    this.floorWallMasks[0] = 0;
    this.floorWallMaskAttr.needsUpdate = true;
    commitInstanceWrites(this.floorMesh, 1);

    setInstanceTranslation(this.portalFloorMesh, 0, 0, -0.05, 0);
    this.portalWallMasks[0] = 0;
    this.portalWallMaskAttr.needsUpdate = true;
    commitInstanceWrites(this.portalFloorMesh, 1);

    setInstanceTranslation(this.portalBevelMesh, 0, 0, -0.05, 0);
    commitInstanceWrites(this.portalBevelMesh, 1);

    setInstanceTranslation(this.portalPitMesh, 0, 0, -0.05, 0);
    _tempColor.set('#00ccff');
    this.portalPitMesh.setColorAt(0, _tempColor);
    if (this.portalPitMesh.instanceColor) {
      this.portalPitMesh.instanceColor.needsUpdate = true;
    }
    commitInstanceWrites(this.portalPitMesh, 1);

    setInstanceTranslation(this.portalRingMesh, 0, 0, -0.027, 0);
    this.portalRingMesh.setColorAt(0, _tempColor);
    if (this.portalRingMesh.instanceColor) {
      this.portalRingMesh.instanceColor.needsUpdate = true;
    }
    commitInstanceWrites(this.portalRingMesh, 1);

    setInstanceTranslation(this.trapFloorMesh, 0, 0, -0.05, 0);
    this.trapWallMasks[0] = 0;
    this.trapWallMaskAttr.needsUpdate = true;
    commitInstanceWrites(this.trapFloorMesh, 1);

    setInstanceTranslation(this.trapBevelMesh, 0, 0, -0.05, 0);
    commitInstanceWrites(this.trapBevelMesh, 1);

    setInstanceTranslation(this.trapPitMesh, 0, 0, -0.05, 0);
    commitInstanceWrites(this.trapPitMesh, 1);

    setInstanceTranslation(this.trapDoorMesh, 0, 0, -0.056, 0);
    this.trapSlideDirs[0] = 0;
    this.trapSlideDirs[1] = -1;
    this.trapSlideAttr.needsUpdate = true;
    this.trapStates[0] = 0.5;
    this.trapStates[1] = 0.5;
    this.trapStates[2] = 1.0;
    this.trapStates[3] = 0.0;
    this.trapStateAttr.needsUpdate = true;
    commitInstanceWrites(this.trapDoorMesh, 1);

    setInstanceTranslation(this.trapRingMesh, 0, 0, -0.032, 0);
    commitInstanceWrites(this.trapRingMesh, 1);

    this.portalShieldMesh.position.set(0, -0.02, 0);
    this.portalShieldMesh.visible = true;
    this.uniforms.uPortalLockInfo.value.set(1, 3, 0);
    this.uniforms.uNextPortalGuide.value.set(0, 0, 1, 0);

    setInstanceTranslation(this.relayPadMesh, 0, 0, -0.044, 0);
    setInstanceTranslation(this.relayKeyMesh, 0, 0, 0.28, 0);
    this.relayStates[0] = 0.25;
    this.relayStateAttr.needsUpdate = true;
    commitInstanceWrites(this.relayPadMesh, 1);
    commitInstanceWrites(this.relayKeyMesh, 1);

    this.orbPosDirs[0] = 0;
    this.orbPosDirs[1] = 0;
    this.orbPosDirs[2] = 1;
    this.orbPosDirs[3] = 0;
    this.orbStates[0] = 0.35;
    this.orbStates[1] = 0.9;
    this.orbStates[2] = 0;
    this.orbStates[3] = 1;
    commitInstancedAttribute(this.orbPosDirAttr, 1, 4);
    commitInstancedAttribute(this.orbStateAttr, 1, 4);
    commitInstanceWrites(this.relayOrbMesh, 1);
    this.triggerKeyPickupPulse(false);

    setInstanceTranslation(this.fragilePitMesh, 0, 0, -0.05, 0);
    commitInstanceWrites(this.fragilePitMesh, 1);
    setInstanceTranslation(this.fragilePlateMesh, 0, 0, -0.07, 0);
    this.fragileStates[0] = 0.5;
    this.fragileStates[1] = 0.0;
    this.fragileStateAttr.needsUpdate = true;
    commitInstanceWrites(this.fragilePlateMesh, 1);

    setInstanceTranslation(this.boostPadMesh, 0, 0, -0.043, 0);
    this.boostDirs[0] = 1;
    this.boostDirs[1] = 0;
    this.boostDirAttr.needsUpdate = true;
    commitInstanceWrites(this.boostPadMesh, 1);

    setInstanceTranslation(this.bumperMesh, 0, 0, -0.05, 0);
    this.bumperHits[0] = 0.5;
    this.bumperHitAttr.needsUpdate = true;
    commitInstanceWrites(this.bumperMesh, 1);

    setInstanceTranslation(this.teleportPadMesh, 0, 0, -0.043, 0);
    this.teleportMetas[0] = 0;
    this.teleportMetas[1] = 1;
    this.teleportMetas[2] = 0;
    this.teleportMetas[3] = 0;
    this.teleportStates[0] = 0.5;
    this.teleportStates[1] = 0.25;
    _tempColor.set('#b45cff');
    this.teleportPadMesh.setColorAt(0, _tempColor);
    if (this.teleportPadMesh.instanceColor) {
      this.teleportPadMesh.instanceColor.needsUpdate = true;
    }
    commitInstancedAttribute(this.teleportMetaAttr, 1, 4);
    commitInstancedAttribute(this.teleportStateAttr, 1, 2);
    commitInstanceWrites(this.teleportPadMesh, 1);

    setInstanceTransformY(this.laserEmitterMesh, 0, 0, -0.05, 0, 0);
    setInstanceTransformY(this.laserBeamMesh, 0, 0, 0.30, 0, 0);
    this.laserStates[0] = 1.0;
    this.laserStates[1] = 0.5;
    this.laserStates[2] = 1.0;
    commitInstancedAttribute(this.laserStateAttr, 1, 3);
    commitInstanceWrites(this.laserEmitterMesh, 1);
    commitInstanceWrites(this.laserBeamMesh, 1);

    setInstanceTranslation(this.cryoPadMesh, 0, 0, -0.045, 0);
    commitInstanceWrites(this.cryoPadMesh, 1);

    this.setBlackHole(0, 0, BLACK_HOLE_MAX_RADIUS, -1, 0.15);

    for (let i = 0; i < this.labelMeshes.length; i++) {
      this.labelMeshes[i].visible = true;
      this.labelMeshes[i].position.set(0, 1.5, 0);
    }
  }

  loadMaze(compiled: CompiledMaze): void {
    const wallCount = Math.min(compiled.wallCount, SLOT_MAX_WALLS);
    const wallPos = compiled.wallPositions;
    const wallMasks = compiled.wallWallMasks;
    for (let i = 0; i < wallCount; i++) {
      const base = i * 2;
      setInstanceTranslation(this.wallMesh, i, wallPos[base], 0.46, wallPos[base + 1]);
      this.wallWallMasks[i] = wallMasks[i];
    }
    commitInstanceWrites(this.wallMesh, wallCount);
    commitInstancedAttribute(this.wallWallMaskAttr, wallCount);

    const floorCount = Math.min(compiled.floorCount, SLOT_MAX_FLOORS);
    const floorPos = compiled.floorPositions;
    const floorMasks = compiled.floorWallMasks;
    for (let i = 0; i < floorCount; i++) {
      const base = i * 2;
      setInstanceTranslation(this.floorMesh, i, floorPos[base], -0.05, floorPos[base + 1]);
      this.floorWallMasks[i] = floorMasks[i];
    }
    commitInstanceWrites(this.floorMesh, floorCount);
    commitInstancedAttribute(this.floorWallMaskAttr, floorCount);

    const portalCount = Math.min(compiled.portals.length, SLOT_MAX_PORTALS);
    const portalMasks = compiled.portalWallMasks;
    for (let i = 0; i < portalCount; i++) {
      const p = compiled.portals[i];
      const colorHex = p.color ?? '#00ccff';
      setInstanceTranslation(this.portalFloorMesh, i, p.x, -0.05, p.z);
      this.portalWallMasks[i] = portalMasks[i];
      setInstanceTranslation(this.portalBevelMesh, i, p.x, -0.05, p.z);
      setInstanceTranslation(this.portalPitMesh, i, p.x, -0.05, p.z);
      setInstanceTranslation(this.portalRingMesh, i, p.x, -0.027, p.z);
      _tempColor.set(colorHex);
      this.portalPitMesh.setColorAt(i, _tempColor);
      this.portalRingMesh.setColorAt(i, _tempColor);

      const labelMesh = this.labelMeshes[i];
      if (p.label) {
        const texEntry = this.labels.get(p.label, this.maxAnisotropy);
        const mat = this.materials.labelMats[i];
        mat.map = texEntry.texture;
        mat.color.set(colorHex);
        this.materials.labelLocalXZUniforms[i].value.set(p.x, p.z);
        labelMesh.position.set(p.x, 1.5, p.z);
        labelMesh.scale.set(LABEL_WORLD_HEIGHT * texEntry.aspect, 1, LABEL_WORLD_HEIGHT);
        labelMesh.visible = true;
      } else {
        labelMesh.visible = false;
      }
    }
    for (let i = portalCount; i < SLOT_MAX_PORTALS; i++) {
      this.labelMeshes[i].visible = false;
    }
    commitInstanceWrites(this.portalFloorMesh, portalCount);
    commitInstancedAttribute(this.portalWallMaskAttr, portalCount);
    commitInstanceWrites(this.portalBevelMesh, portalCount);
    commitInstanceWrites(this.portalPitMesh, portalCount);
    commitInstanceWrites(this.portalRingMesh, portalCount);
    if (portalCount > 0) {
      if (this.portalPitMesh.instanceColor) {
        this.portalPitMesh.instanceColor.clearUpdateRanges();
        this.portalPitMesh.instanceColor.addUpdateRange(0, portalCount * 3);
        this.portalPitMesh.instanceColor.needsUpdate = true;
      }
      if (this.portalRingMesh.instanceColor) {
        this.portalRingMesh.instanceColor.clearUpdateRanges();
        this.portalRingMesh.instanceColor.addUpdateRange(0, portalCount * 3);
        this.portalRingMesh.instanceColor.needsUpdate = true;
      }
    }

    const trapCount = Math.min(compiled.traps.length, SLOT_MAX_TRAPS);
    const trapMasks = compiled.trapWallMasks;
    for (let i = 0; i < trapCount; i++) {
      const t = compiled.traps[i];
      setInstanceTranslation(this.trapFloorMesh, i, t.x, -0.05, t.z);
      this.trapWallMasks[i] = trapMasks[i];
      setInstanceTranslation(this.trapBevelMesh, i, t.x, -0.05, t.z);
      setInstanceTranslation(this.trapPitMesh, i, t.x, -0.05, t.z);
      setInstanceTranslation(this.trapDoorMesh, i, t.x, -0.056, t.z);
      setInstanceTranslation(this.trapRingMesh, i, t.x, -0.032, t.z);
      this.trapSlideDirs[i * 2] = t.slideDirX;
      this.trapSlideDirs[i * 2 + 1] = t.slideDirZ;
      const stateBase = i * 4;
      this.trapStates[stateBase] = 0;
      this.trapStates[stateBase + 1] = 0;
      this.trapStates[stateBase + 2] = 1;
      this.trapStates[stateBase + 3] = 0;
    }
    commitInstanceWrites(this.trapFloorMesh, trapCount);
    commitInstancedAttribute(this.trapWallMaskAttr, trapCount);
    commitInstanceWrites(this.trapBevelMesh, trapCount);
    commitInstanceWrites(this.trapPitMesh, trapCount);
    commitInstanceWrites(this.trapDoorMesh, trapCount);
    commitInstanceWrites(this.trapRingMesh, trapCount);
    commitInstancedAttribute(this.trapSlideAttr, trapCount, 2);
    commitInstancedAttribute(this.trapStateAttr, trapCount, 4);

    const relayCount = Math.min(compiled.relays.length, SLOT_MAX_RELAYS);
    for (let i = 0; i < relayCount; i++) {
      const r = compiled.relays[i];
      setInstanceTranslation(this.relayPadMesh, i, r.x, -0.044, r.z);
      setInstanceTranslation(this.relayKeyMesh, i, r.x, 0.28, r.z);
      this.relayStates[i] = 0;
    }
    commitInstanceWrites(this.relayPadMesh, relayCount);
    commitInstanceWrites(this.relayKeyMesh, relayCount);
    commitInstancedAttribute(this.relayStateAttr, relayCount, 1);
    this.clearRelayOrbs();
    this.clearKeyPickupPulse();

    const uTargets = this.uniforms.uRelayTargets.value;
    for (let i = 0; i < 4; i++) {
      uTargets[i].set(0, 0, 0, 0);
    }

    const lockedPortal = compiled.portals.find((p) => p.locked);
    if (lockedPortal && relayCount > 0) {
      this.portalShieldMesh.position.set(lockedPortal.x, -0.02, lockedPortal.z);
      this.portalShieldMesh.visible = true;
      this.uniforms.uPortalLockInfo.value.set(0, relayCount, 0);
      this.uniforms.uNextPortalGuide.value.set(lockedPortal.x, lockedPortal.z, 1, 0);
    } else {
      this.portalShieldMesh.visible = false;
      this.uniforms.uPortalLockInfo.value.set(0, 0, 1);
      this.uniforms.uNextPortalGuide.value.set(0, 0, 0, 0);
    }

    const fragileCount = Math.min(compiled.fragiles.length, SLOT_MAX_FRAGILE);
    for (let i = 0; i < fragileCount; i++) {
      const f = compiled.fragiles[i];
      setInstanceTranslation(this.fragilePitMesh, i, f.x, -0.05, f.z);
      setInstanceTranslation(this.fragilePlateMesh, i, f.x, -0.07, f.z);
      this.fragileStates[i * 2] = 0;
      this.fragileStates[i * 2 + 1] = 0;
    }
    commitInstanceWrites(this.fragilePitMesh, fragileCount);
    commitInstanceWrites(this.fragilePlateMesh, fragileCount);
    commitInstancedAttribute(this.fragileStateAttr, fragileCount, 2);

    const boostCount = Math.min(compiled.boosts.length, SLOT_MAX_BOOSTS);
    for (let i = 0; i < boostCount; i++) {
      const b = compiled.boosts[i];
      setInstanceTranslation(this.boostPadMesh, i, b.x, -0.043, b.z);
      this.boostDirs[i * 2] = b.dirX;
      this.boostDirs[i * 2 + 1] = b.dirZ;
    }
    commitInstanceWrites(this.boostPadMesh, boostCount);
    commitInstancedAttribute(this.boostDirAttr, boostCount, 2);

    const bumperCount = Math.min(compiled.bumpers.length, SLOT_MAX_BUMPERS);
    for (let i = 0; i < bumperCount; i++) {
      const bmp = compiled.bumpers[i];
      setInstanceTranslation(this.bumperMesh, i, bmp.x, -0.05, bmp.z);
      this.bumperHits[i] = 0;
    }
    commitInstanceWrites(this.bumperMesh, bumperCount);
    commitInstancedAttribute(this.bumperHitAttr, bumperCount, 1);

    const teleportCount = Math.min(compiled.teleporters.length, SLOT_MAX_TELEPORTERS);
    for (let i = 0; i < teleportCount; i++) {
      const tp = compiled.teleporters[i];
      setInstanceTranslation(this.teleportPadMesh, i, tp.x, -0.043, tp.z);
      const mBase = i * 4;
      this.teleportMetas[mBase] = tp.pairId;
      this.teleportMetas[mBase + 1] = tp.partnerDirX;
      this.teleportMetas[mBase + 2] = tp.partnerDirZ;
      this.teleportMetas[mBase + 3] = 0;
      const sBase = i * 2;
      this.teleportStates[sBase] = 0;
      this.teleportStates[sBase + 1] = 0;
      _tempColor.set(tp.color);
      this.teleportPadMesh.setColorAt(i, _tempColor);
    }
    commitInstanceWrites(this.teleportPadMesh, teleportCount);
    commitInstancedAttribute(this.teleportMetaAttr, teleportCount, 4);
    commitInstancedAttribute(this.teleportStateAttr, teleportCount, 2);
    if (teleportCount > 0 && this.teleportPadMesh.instanceColor) {
      this.teleportPadMesh.instanceColor.clearUpdateRanges();
      this.teleportPadMesh.instanceColor.addUpdateRange(0, teleportCount * 3);
      this.teleportPadMesh.instanceColor.needsUpdate = true;
    }

    const laserCount = Math.min(compiled.lasers.length, SLOT_MAX_LASERS);
    for (let i = 0; i < laserCount; i++) {
      const l = compiled.lasers[i];
      const rotY = l.axis === 1 ? Math.PI / 2 : 0;
      setInstanceTransformY(this.laserEmitterMesh, i, l.x, -0.05, l.z, rotY);
      setInstanceTransformY(this.laserBeamMesh, i, l.x, 0.30, l.z, rotY);
      const sBase = i * 3;
      this.laserStates[sBase] = 0;
      this.laserStates[sBase + 1] = 0;
      this.laserStates[sBase + 2] = 1;
    }
    commitInstanceWrites(this.laserEmitterMesh, laserCount);
    commitInstanceWrites(this.laserBeamMesh, laserCount);
    commitInstancedAttribute(this.laserStateAttr, laserCount, 3);

    const cryoCount = Math.min(compiled.cryos.length, SLOT_MAX_CRYOS);
    for (let i = 0; i < cryoCount; i++) {
      const c = compiled.cryos[i];
      setInstanceTranslation(this.cryoPadMesh, i, c.x, -0.045, c.z);
    }
    commitInstanceWrites(this.cryoPadMesh, cryoCount);

    this.group.visible = true;
  }

  hide(): void {
    this.group.visible = false;
  }

  setTransparentMode(transparent: boolean): void {
    if (this.isTransparentMode === transparent) return;
    this.isTransparentMode = transparent;

    this.materials.wallMat.transparent = transparent;
    this.materials.wallMat.needsUpdate = true;

    this.materials.floorMat.transparent = transparent;
    this.materials.floorMat.needsUpdate = true;

    this.materials.bevelMat.transparent = transparent;
    this.materials.bevelMat.needsUpdate = true;

    this.materials.portalPitMat.transparent = transparent;
    this.materials.portalPitMat.needsUpdate = true;

    this.materials.trapPitMat.transparent = transparent;
    this.materials.trapPitMat.needsUpdate = true;

    this.materials.relayKeyMat.transparent = transparent;
    this.materials.relayKeyMat.needsUpdate = true;

    this.materials.fragilePitMat.transparent = transparent;
    this.materials.fragilePitMat.needsUpdate = true;

    this.materials.bumperMat.transparent = transparent;
    this.materials.bumperMat.needsUpdate = true;

    this.materials.laserEmitterMat.transparent = transparent;
    this.materials.laserEmitterMat.needsUpdate = true;

    this.materials.blackHolePitMat.transparent = transparent;
    this.materials.blackHolePitMat.needsUpdate = true;
  }

  setOpacityAndReveal(
    opacity: number,
    revealEnabled: boolean,
    centerX = 0,
    centerZ = 0,
    radius = 0,
  ): void {
    this.uniforms.uSlotOpacity.value = opacity;
    this.uniforms.uRevealEnabled.value = revealEnabled ? 1.0 : 0.0;
    if (revealEnabled) {
      this.uniforms.uRevealCenter.value.set(centerX, centerZ);
      this.uniforms.uRevealRadius.value = radius;
    }

    const needsTransparent = revealEnabled || opacity < 0.999;
    this.setTransparentMode(needsTransparent);
  }

  setTimeUniform(elapsedTime: number): void {
    this.uniforms.uTime.value = elapsedTime;
  }

  updateTrapStates(count: number, states: Float32Array): void {
    const n = Math.min(count, SLOT_MAX_TRAPS);
    if (n <= 0) return;
    this.trapStates.set(states.subarray(0, n * 4), 0);
    commitInstancedAttribute(this.trapStateAttr, n, 4);
  }

  updateRelayStates(
    count: number,
    visualStates: Float32Array,
    targets: readonly RelayGuideTarget[],
    nextX: number,
    nextZ: number,
    hasNext: boolean,
    unlocked: boolean,
    collected: number,
    total: number,
    unlockFade: number,
  ): void {
    const n = Math.min(count, SLOT_MAX_RELAYS);
    if (n > 0) {
      this.relayStates.set(visualStates.subarray(0, n), 0);
      commitInstancedAttribute(this.relayStateAttr, n, 1);
    }

    const uTargets = this.uniforms.uRelayTargets.value;
    for (let i = 0; i < 4; i++) {
      const t = i < targets.length ? targets[i] : null;
      if (t && t.active) {
        uTargets[i].set(t.x, t.z, 1, 0);
      } else {
        uTargets[i].set(0, 0, 0, 0);
      }
    }

    this.uniforms.uNextPortalGuide.value.set(
      nextX,
      nextZ,
      hasNext ? 1 : 0,
      unlocked ? 1 : 0,
    );
    this.uniforms.uPortalLockInfo.value.set(collected, total, unlockFade);
    this.portalShieldMesh.visible = hasNext && total > 0 && unlockFade < 0.999;
  }

  updateRelayOrbs(count: number, posDir: Float32Array, states: Float32Array): void {
    const n = Math.min(count, SLOT_MAX_RELAYS);
    if (n > 0) {
      this.orbPosDirs.set(posDir.subarray(0, n * 4), 0);
      this.orbStates.set(states.subarray(0, n * 4), 0);
      commitInstancedAttribute(this.orbPosDirAttr, n, 4);
      commitInstancedAttribute(this.orbStateAttr, n, 4);
    }
    this.relayOrbMesh.count = n;
    this.relayOrbMesh.visible = n > 0;
  }

  clearRelayOrbs(): void {
    this.relayOrbMesh.count = 0;
    this.relayOrbMesh.visible = false;
  }

  triggerKeyPickupPulse(isFinal: boolean): void {
    this.uniforms.uKeyPickupPulse.value.set(0, isFinal ? 1 : 0);
  }

  stepKeyPickupPulse(dt: number): void {
    const pulse = this.uniforms.uKeyPickupPulse.value;
    if (pulse.x >= KEY_PICKUP_PULSE_SECONDS) return;
    pulse.x += dt;
    if (pulse.x >= KEY_PICKUP_PULSE_SECONDS) {
      pulse.set(10.0, 0.0);
    }
  }

  clearKeyPickupPulse(): void {
    this.uniforms.uKeyPickupPulse.value.set(10.0, 0.0);
  }

  updateFragileStates(count: number, states: Float32Array): void {
    const n = Math.min(count, SLOT_MAX_FRAGILE);
    if (n <= 0) return;
    this.fragileStates.set(states.subarray(0, n * 2), 0);
    commitInstancedAttribute(this.fragileStateAttr, n, 2);
  }

  updateBumperHits(count: number, hits: Float32Array): void {
    const n = Math.min(count, SLOT_MAX_BUMPERS);
    if (n <= 0) return;
    this.bumperHits.set(hits.subarray(0, n), 0);
    commitInstancedAttribute(this.bumperHitAttr, n, 1);
  }

  updateTeleportStates(count: number, states: Float32Array): void {
    const n = Math.min(count, SLOT_MAX_TELEPORTERS);
    if (n <= 0) return;
    this.teleportStates.set(states.subarray(0, n * 2), 0);
    commitInstancedAttribute(this.teleportStateAttr, n, 2);
  }

  updateLaserStates(count: number, states: Float32Array): void {
    const n = Math.min(count, SLOT_MAX_LASERS);
    if (n <= 0) return;
    this.laserStates.set(states.subarray(0, n * 3), 0);
    commitInstancedAttribute(this.laserStateAttr, n, 3);
  }

  setBallKinematics(x: number, z: number, active: number, heightFade: number): void {
    this.uniforms.uBallPos.value.set(x, z);
    this.uniforms.uBallActive.value = active;
    this.uniforms.uBallHeightFade.value = heightFade;
  }

  setBlackHole(x: number, z: number, radius: number, direction: number, age = 0): void {
    this.uniforms.uBlackHolePos.value.set(x, z);
    this.uniforms.uBlackHoleRadius.value = radius;
    this.uniforms.uBlackHoleDir.value = direction < 0 ? -1.0 : 1.0;
    this.uniforms.uBlackHoleAge.value = age;

    if (radius > 0.001) {
      this.blackHolePitMesh.position.set(x, -0.05, z);
      const pitScale = radius + 0.01;
      this.blackHolePitMesh.scale.set(pitScale, 1, pitScale);
      this.blackHolePitMesh.visible = true;

      this.blackHoleRingMesh.position.set(x, -0.022, z);
      const ringScale = radius / BLACK_HOLE_MAX_RADIUS;
      this.blackHoleRingMesh.scale.set(ringScale, 1, ringScale);
      this.blackHoleRingMesh.visible = true;
    } else {
      this.blackHolePitMesh.visible = false;
      this.blackHoleRingMesh.visible = false;
    }
  }

  clearBlackHole(): void {
    this.setBlackHole(0, 0, 0, -1, 0);
  }

  updateTrail(
    dt: number,
    x: number,
    z: number,
    speed: number,
    heightFade: number,
    forceCommitCorner = false,
  ): void {
    this.trail.update(dt, x, z, speed, heightFade, forceCommitCorner);
  }

  seedTrailWarmup(): void {
    this.trail.seedWarmup();
  }

  clearTrail(): void {
    this.trail.clear();
  }

  triggerImpact(x: number, z: number, strength: number, colorHex = '#24c8ff'): void {
    const state = this.uniforms.uImpactState.value;
    const clampedStrength = Math.max(0, Math.min(1, strength));
    if (state.y > 0.001) {
      const remaining = (1 - Math.min(1, state.x / impactDuration(state.y))) * state.y;
      if (state.x < 0.07 && clampedStrength <= remaining) return;
    }
    this.uniforms.uImpactPos.value.set(x, z);
    this.uniforms.uImpactColor.value.set(colorHex);
    state.set(0, clampedStrength);
  }

  clearImpact(): void {
    this.uniforms.uImpactState.value.set(1.0, 0.0);
  }

  stepImpact(dt: number): void {
    const state = this.uniforms.uImpactState.value;
    if (state.y <= 0.001) return;
    state.x += dt;
    if (state.x >= impactDuration(state.y)) {
      state.set(1.0, 0.0);
    }
  }

  setCastsStaticShadows(enabled: boolean): void {
    this.wallMesh.castShadow = enabled;
    this.bumperMesh.castShadow = enabled;
    this.relayKeyMesh.castShadow = enabled;
    this.laserEmitterMesh.castShadow = enabled;
  }

  dispose(): void {
    this.wallGeo.dispose();
    this.floorGeo.dispose();
    this.portalFloorGeo.dispose();
    this.trapFloorGeo.dispose();
    this.trapPitGeo.dispose();
    this.trapDoorGeo.dispose();
    this.trapRingGeo.dispose();
    this.relayPadGeo.dispose();
    this.relayKeyGeo.dispose();
    this.relayOrbGeo.dispose();
    this.fragilePlateGeo.dispose();
    this.boostPadGeo.dispose();
    this.bumperGeo.dispose();
    this.teleportPadGeo.dispose();
    this.laserEmitterGeo.dispose();
    this.laserBeamGeo.dispose();
    this.cryoPadGeo.dispose();
    disposeSlotMaterials(this.materials);
  }
}
