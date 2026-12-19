import * as THREE from 'three';
import type { CompiledMaze } from '../maze/compiledMaze';
import {
  BLACK_HOLE_MAX_RADIUS,
  SLOT_MAX_FLOORS,
  SLOT_MAX_PORTALS,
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
  readonly trapFloorMesh: THREE.InstancedMesh;
  readonly trapBevelMesh: THREE.InstancedMesh;
  readonly trapPitMesh: THREE.InstancedMesh;
  readonly trapDoorMesh: THREE.InstancedMesh;
  readonly trapRingMesh: THREE.InstancedMesh;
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

  private readonly trapDoorGeo: THREE.BufferGeometry;
  private readonly trapSlideDirs = new Float32Array(SLOT_MAX_TRAPS * 2);
  private readonly trapSlideAttr: THREE.InstancedBufferAttribute;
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

    this.trapPitMesh = new THREE.InstancedMesh(
      geometries.trapPit,
      this.materials.trapPitMat,
      SLOT_MAX_TRAPS,
    );
    this.trapPitMesh.receiveShadow = false;
    initIdentityMatrices(this.trapPitMesh, SLOT_MAX_TRAPS);

    // Clone lightweight geometry wrapper so Slot A & Slot B have independent aSlideDir buffers
    this.trapDoorGeo = geometries.trapDoor.clone();
    this.trapSlideAttr = new THREE.InstancedBufferAttribute(this.trapSlideDirs, 2);
    this.trapSlideAttr.setUsage(THREE.DynamicDrawUsage);
    this.trapDoorGeo.setAttribute('aSlideDir', this.trapSlideAttr);

    this.trapDoorMesh = new THREE.InstancedMesh(this.trapDoorGeo, this.materials.trapDoorMat, SLOT_MAX_TRAPS);
    this.trapDoorMesh.receiveShadow = true;
    initIdentityMatrices(this.trapDoorMesh, SLOT_MAX_TRAPS);

    this.trapRingMesh = new THREE.InstancedMesh(geometries.trapRing, this.materials.trapRingMat, SLOT_MAX_TRAPS);
    initIdentityMatrices(this.trapRingMesh, SLOT_MAX_TRAPS);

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
      this.trapFloorMesh,
      this.trapBevelMesh,
      this.trapPitMesh,
      this.trapDoorMesh,
      this.trapRingMesh,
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
    commitInstanceWrites(this.trapDoorMesh, 1);

    setInstanceTranslation(this.trapRingMesh, 0, 0, -0.032, 0);
    commitInstanceWrites(this.trapRingMesh, 1);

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
    }
    commitInstanceWrites(this.trapFloorMesh, trapCount);
    commitInstancedAttribute(this.trapWallMaskAttr, trapCount);
    commitInstanceWrites(this.trapBevelMesh, trapCount);
    commitInstanceWrites(this.trapPitMesh, trapCount);
    commitInstanceWrites(this.trapDoorMesh, trapCount);
    commitInstanceWrites(this.trapRingMesh, trapCount);
    commitInstancedAttribute(this.trapSlideAttr, trapCount, 2);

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

  setAnimationUniforms(
    progress: number,
    pulse: number,
    warning: number,
    trapAngle: number,
    elapsedTime: number,
  ): void {
    this.uniforms.uTrapProgress.value = progress;
    this.uniforms.uTrapPulse.value = pulse;
    this.uniforms.uTrapWarning.value = warning;
    this.uniforms.uTrapAngle.value = trapAngle;
    this.uniforms.uTime.value = elapsedTime;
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

  triggerImpact(x: number, z: number, strength: number): void {
    const state = this.uniforms.uImpactState.value;
    const clampedStrength = Math.max(0, Math.min(1, strength));
    if (state.y > 0.001) {
      const remaining = (1 - Math.min(1, state.x / impactDuration(state.y))) * state.y;
      if (state.x < 0.07 && clampedStrength <= remaining) return;
    }
    this.uniforms.uImpactPos.value.set(x, z);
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
  }

  dispose(): void {
    this.wallGeo.dispose();
    this.floorGeo.dispose();
    this.portalFloorGeo.dispose();
    this.trapFloorGeo.dispose();
    this.trapDoorGeo.dispose();
    disposeSlotMaterials(this.materials);
  }
}
