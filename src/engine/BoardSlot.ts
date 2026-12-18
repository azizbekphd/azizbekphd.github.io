import * as THREE from 'three';
import type { CompiledMaze } from '../maze/compiledMaze';
import {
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

export class BoardSlot {
  readonly group = new THREE.Group();
  readonly uniforms: SlotRevealUniforms;
  readonly materials: SlotMaterials;

  readonly wallMesh: THREE.InstancedMesh;
  readonly floorMesh: THREE.InstancedMesh;
  readonly portalFloorMesh: THREE.InstancedMesh;
  readonly portalPitMesh: THREE.InstancedMesh;
  readonly portalRingMesh: THREE.InstancedMesh;
  readonly trapFloorMesh: THREE.InstancedMesh;
  readonly trapPitMesh: THREE.InstancedMesh;
  readonly trapDoorMesh: THREE.InstancedMesh;
  readonly trapRingMesh: THREE.InstancedMesh;
  readonly labelMeshes: THREE.Mesh[] = [];

  private readonly trapDoorGeo: THREE.BufferGeometry;
  private readonly trapSlideDirs = new Float32Array(SLOT_MAX_TRAPS * 2);
  private readonly trapSlideAttr: THREE.InstancedBufferAttribute;

  private isTransparentMode = false;
  private readonly labels: LabelTextureCache;
  private readonly maxAnisotropy: number;

  constructor(geometries: SharedGeometries, labels: LabelTextureCache, maxAnisotropy = 4) {
    this.labels = labels;
    this.maxAnisotropy = maxAnisotropy;
    this.uniforms = createSlotUniforms();
    this.materials = createSlotMaterials(this.uniforms);

    this.wallMesh = new THREE.InstancedMesh(geometries.wallBox, this.materials.wallMat, SLOT_MAX_WALLS);
    this.wallMesh.customDepthMaterial = this.materials.wallDepthMat;
    this.wallMesh.castShadow = true;
    this.wallMesh.receiveShadow = true;
    initIdentityMatrices(this.wallMesh, SLOT_MAX_WALLS);

    this.floorMesh = new THREE.InstancedMesh(geometries.floorPlane, this.materials.floorMat, SLOT_MAX_FLOORS);
    this.floorMesh.receiveShadow = true;
    initIdentityMatrices(this.floorMesh, SLOT_MAX_FLOORS);

    this.portalFloorMesh = new THREE.InstancedMesh(
      geometries.portalFloor,
      this.materials.floorMat,
      SLOT_MAX_PORTALS,
    );
    this.portalFloorMesh.receiveShadow = true;
    initIdentityMatrices(this.portalFloorMesh, SLOT_MAX_PORTALS);

    this.portalPitMesh = new THREE.InstancedMesh(
      geometries.portalPit,
      this.materials.pitMat,
      SLOT_MAX_PORTALS,
    );
    this.portalPitMesh.receiveShadow = false;
    initIdentityMatrices(this.portalPitMesh, SLOT_MAX_PORTALS);

    this.portalRingMesh = new THREE.InstancedMesh(
      geometries.portalRing,
      this.materials.portalRingMat,
      SLOT_MAX_PORTALS,
    );
    initIdentityMatrices(this.portalRingMesh, SLOT_MAX_PORTALS);
    // Pre-allocate instanceColor attribute so USE_INSTANCING_COLOR compiles at warmup
    for (let i = 0; i < SLOT_MAX_PORTALS; i++) {
      this.portalRingMesh.setColorAt(i, _tempColor.set('#ffffff'));
    }

    this.trapFloorMesh = new THREE.InstancedMesh(
      geometries.trapFloor,
      this.materials.floorMat,
      SLOT_MAX_TRAPS,
    );
    this.trapFloorMesh.receiveShadow = true;
    initIdentityMatrices(this.trapFloorMesh, SLOT_MAX_TRAPS);

    this.trapPitMesh = new THREE.InstancedMesh(geometries.trapPit, this.materials.pitMat, SLOT_MAX_TRAPS);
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

    this.group.add(
      this.wallMesh,
      this.floorMesh,
      this.portalFloorMesh,
      this.portalPitMesh,
      this.portalRingMesh,
      this.trapFloorMesh,
      this.trapPitMesh,
      this.trapDoorMesh,
      this.trapRingMesh,
    );

    const warmupTex = this.labels.get('HOME', this.maxAnisotropy);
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
    commitInstanceWrites(this.wallMesh, 1);

    setInstanceTranslation(this.floorMesh, 0, 0, -0.05, 0);
    commitInstanceWrites(this.floorMesh, 1);

    setInstanceTranslation(this.portalFloorMesh, 0, 0, -0.05, 0);
    commitInstanceWrites(this.portalFloorMesh, 1);

    setInstanceTranslation(this.portalPitMesh, 0, 0, -0.55, 0);
    commitInstanceWrites(this.portalPitMesh, 1);

    setInstanceTranslation(this.portalRingMesh, 0, 0, 0.01, 0);
    this.portalRingMesh.setColorAt(0, _tempColor.set('#00ccff'));
    if (this.portalRingMesh.instanceColor) {
      this.portalRingMesh.instanceColor.needsUpdate = true;
    }
    commitInstanceWrites(this.portalRingMesh, 1);

    setInstanceTranslation(this.trapFloorMesh, 0, 0, -0.05, 0);
    commitInstanceWrites(this.trapFloorMesh, 1);

    setInstanceTranslation(this.trapPitMesh, 0, 0, -0.6, 0);
    commitInstanceWrites(this.trapPitMesh, 1);

    setInstanceTranslation(this.trapDoorMesh, 0, 0, -0.05, 0);
    this.trapSlideDirs[0] = 0;
    this.trapSlideDirs[1] = -1;
    this.trapSlideAttr.needsUpdate = true;
    commitInstanceWrites(this.trapDoorMesh, 1);

    setInstanceTranslation(this.trapRingMesh, 0, 0, 0.01, 0);
    commitInstanceWrites(this.trapRingMesh, 1);

    for (let i = 0; i < this.labelMeshes.length; i++) {
      this.labelMeshes[i].visible = true;
      this.labelMeshes[i].position.set(0, 1.5, 0);
    }
  }

  loadMaze(compiled: CompiledMaze): void {
    const wallCount = Math.min(compiled.wallCount, SLOT_MAX_WALLS);
    const wallPos = compiled.wallPositions;
    for (let i = 0; i < wallCount; i++) {
      const base = i * 2;
      setInstanceTranslation(this.wallMesh, i, wallPos[base], 0.46, wallPos[base + 1]);
    }
    commitInstanceWrites(this.wallMesh, wallCount);

    const floorCount = Math.min(compiled.floorCount, SLOT_MAX_FLOORS);
    const floorPos = compiled.floorPositions;
    for (let i = 0; i < floorCount; i++) {
      const base = i * 2;
      setInstanceTranslation(this.floorMesh, i, floorPos[base], -0.05, floorPos[base + 1]);
    }
    commitInstanceWrites(this.floorMesh, floorCount);

    const portalCount = Math.min(compiled.portals.length, SLOT_MAX_PORTALS);
    for (let i = 0; i < portalCount; i++) {
      const p = compiled.portals[i];
      const colorHex = p.color ?? '#00ccff';
      setInstanceTranslation(this.portalFloorMesh, i, p.x, -0.05, p.z);
      setInstanceTranslation(this.portalPitMesh, i, p.x, -0.55, p.z);
      setInstanceTranslation(this.portalRingMesh, i, p.x, 0.01, p.z);
      _tempColor.set(colorHex);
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
    commitInstanceWrites(this.portalPitMesh, portalCount);
    commitInstanceWrites(this.portalRingMesh, portalCount);
    if (portalCount > 0 && this.portalRingMesh.instanceColor) {
      this.portalRingMesh.instanceColor.clearUpdateRanges();
      this.portalRingMesh.instanceColor.addUpdateRange(0, portalCount * 3);
      this.portalRingMesh.instanceColor.needsUpdate = true;
    }

    const trapCount = Math.min(compiled.traps.length, SLOT_MAX_TRAPS);
    for (let i = 0; i < trapCount; i++) {
      const t = compiled.traps[i];
      setInstanceTranslation(this.trapFloorMesh, i, t.x, -0.05, t.z);
      setInstanceTranslation(this.trapPitMesh, i, t.x, -0.6, t.z);
      setInstanceTranslation(this.trapDoorMesh, i, t.x, -0.05, t.z);
      setInstanceTranslation(this.trapRingMesh, i, t.x, 0.01, t.z);
      this.trapSlideDirs[i * 2] = t.slideDirX;
      this.trapSlideDirs[i * 2 + 1] = t.slideDirZ;
    }
    commitInstanceWrites(this.trapFloorMesh, trapCount);
    commitInstanceWrites(this.trapPitMesh, trapCount);
    commitInstanceWrites(this.trapDoorMesh, trapCount);
    commitInstanceWrites(this.trapRingMesh, trapCount);
    if (trapCount > 0) {
      this.trapSlideAttr.clearUpdateRanges();
      this.trapSlideAttr.addUpdateRange(0, trapCount * 2);
      this.trapSlideAttr.needsUpdate = true;
    }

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

    this.materials.pitMat.transparent = transparent;
    this.materials.pitMat.needsUpdate = true;

    this.materials.portalRingMat.transparent = transparent;
    this.materials.portalRingMat.needsUpdate = true;

    this.materials.trapRingMat.transparent = transparent;
    this.materials.trapRingMat.needsUpdate = true;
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

  setTrapTiming(progress: number, pulse: number): void {
    this.uniforms.uTrapProgress.value = progress;
    this.uniforms.uTrapPulse.value = pulse;
  }

  setCastsStaticShadows(enabled: boolean): void {
    this.wallMesh.castShadow = enabled;
  }

  dispose(): void {
    this.trapDoorGeo.dispose();
    disposeSlotMaterials(this.materials);
  }
}
