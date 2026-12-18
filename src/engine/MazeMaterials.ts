import * as THREE from 'three';
import { REVEAL_RADIUS_MIN, REVEAL_SOFTNESS, SLOT_MAX_PORTALS } from './constants';

export interface SlotRevealUniforms {
  uSlotOpacity: { value: number };
  uRevealEnabled: { value: number };
  uRevealCenter: { value: THREE.Vector2 };
  uRevealRadius: { value: number };
  uRevealSoftness: { value: number };
  uTrapProgress: { value: number };
  uTrapPulse: { value: number };
  uClosedColor: { value: THREE.Color };
  uOpenColor: { value: THREE.Color };
}

export interface SlotMaterialOptions {
  cacheKey: string;
  hdrBoost?: number;
  isTrapDoor?: boolean;
  isTrapRing?: boolean;
  isLabel?: boolean;
  labelLocalXZ?: { value: THREE.Vector2 };
}

export interface SlotMaterials {
  wallMat: THREE.MeshLambertMaterial;
  wallDepthMat: THREE.MeshDepthMaterial;
  floorMat: THREE.MeshLambertMaterial;
  pitMat: THREE.MeshBasicMaterial;
  trapDoorMat: THREE.MeshLambertMaterial;
  portalRingMat: THREE.MeshBasicMaterial;
  trapRingMat: THREE.MeshBasicMaterial;
  labelMats: THREE.MeshBasicMaterial[];
  labelLocalXZUniforms: { value: THREE.Vector2 }[];
}

export function createSlotUniforms(): SlotRevealUniforms {
  return {
    uSlotOpacity: { value: 1.0 },
    uRevealEnabled: { value: 0.0 },
    uRevealCenter: { value: new THREE.Vector2(0, 0) },
    uRevealRadius: { value: REVEAL_RADIUS_MIN },
    uRevealSoftness: { value: REVEAL_SOFTNESS },
    uTrapProgress: { value: 0.0 },
    uTrapPulse: { value: 1.0 },
    uClosedColor: { value: new THREE.Color('#00ccff') },
    uOpenColor: { value: new THREE.Color('#ff4400') },
  };
}

function patchSlotMaterial<
  T extends THREE.MeshStandardMaterial | THREE.MeshLambertMaterial | THREE.MeshBasicMaterial,
>(
  material: T,
  uniforms: SlotRevealUniforms,
  options: SlotMaterialOptions,
): T {
  const {
    cacheKey,
    hdrBoost = 1.0,
    isTrapDoor = false,
    isTrapRing = false,
    isLabel = false,
    labelLocalXZ,
  } = options;

  material.customProgramCacheKey = () => cacheKey;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    if (isLabel && labelLocalXZ) {
      shader.uniforms.uLabelLocalXZ = labelLocalXZ;
    }

    let vertExtraDecl = 'varying vec2 vRevealCellXZ;\n';
    if (isTrapDoor) {
      vertExtraDecl += 'attribute vec2 aSlideDir;\nuniform float uTrapProgress;\n';
    } else if (isTrapRing) {
      vertExtraDecl += 'uniform float uTrapPulse;\n';
    } else if (isLabel) {
      vertExtraDecl += 'uniform vec2 uLabelLocalXZ;\n';
    }

    let vert = shader.vertexShader.replace('#include <common>', `#include <common>\n${vertExtraDecl}`);

    if (isTrapDoor) {
      vert = vert.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        transformed.x += aSlideDir.x * uTrapProgress * 0.9;
        transformed.z += aSlideDir.y * uTrapProgress * 0.9;
        transformed.y -= uTrapProgress * 0.05;`,
      );
    } else if (isTrapRing) {
      vert = vert.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        transformed.xz *= uTrapPulse;`,
      );
    }

    const cellXZExpr = isLabel
      ? 'vRevealCellXZ = uLabelLocalXZ;'
      : `#ifdef USE_INSTANCING
          vRevealCellXZ = ( instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xz;
        #else
          vRevealCellXZ = vec2( 0.0 );
        #endif`;

    vert = vert.replace('#include <project_vertex>', `#include <project_vertex>\n${cellXZExpr}`);
    shader.vertexShader = vert;

    const fragUniformDecl = `
      uniform float uSlotOpacity;
      uniform float uRevealEnabled;
      uniform vec2 uRevealCenter;
      uniform float uRevealRadius;
      uniform float uRevealSoftness;
      varying vec2 vRevealCellXZ;
      ${isTrapDoor ? 'uniform float uTrapProgress;' : ''}
      ${isTrapRing ? 'uniform float uTrapProgress;\nuniform vec3 uClosedColor;\nuniform vec3 uOpenColor;' : ''}
    `;

    let frag = shader.fragmentShader.replace('#include <common>', `#include <common>\n${fragUniformDecl}`);

    if (isTrapRing) {
      frag = frag.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb = mix( uClosedColor, uOpenColor, uTrapProgress ) * ${hdrBoost.toFixed(3)};`,
      );
    } else if (hdrBoost !== 1.0) {
      frag = frag.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb *= ${hdrBoost.toFixed(3)};`,
      );
    }

    const alphaExpr = isTrapDoor
      ? 'diffuseColor.a *= ( 1.0 - uTrapProgress ) * uSlotOpacity * slotRevealMask;'
      : 'diffuseColor.a *= uSlotOpacity * slotRevealMask;';

    const discardGuard = isTrapDoor
      ? 'if ( diffuseColor.a < 0.004 ) discard;'
      : 'if ( ( uRevealEnabled > 0.5 || uSlotOpacity < 0.999 ) && diffuseColor.a < 0.004 ) discard;';

    frag = frag.replace(
      '#include <opaque_fragment>',
      `{
        float slotRevealMask = 1.0;
        if ( uRevealEnabled > 0.5 ) {
          float revealDist = distance( vRevealCellXZ, uRevealCenter );
          float revealInner = max( 0.0, uRevealRadius - uRevealSoftness );
          slotRevealMask = 1.0 - smoothstep( revealInner, uRevealRadius + 0.001, revealDist );
        }
        ${alphaExpr}
        ${discardGuard}
      }
      #include <opaque_fragment>`,
    );

    shader.fragmentShader = frag;
  };

  return material;
}

function createWallDepthMaterial(uniforms: SlotRevealUniforms): THREE.MeshDepthMaterial {
  const depthMat = new THREE.MeshDepthMaterial();
  depthMat.customProgramCacheKey = () => 'maze-slot-wall-depth';
  depthMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRevealCellXZ;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        #ifdef USE_INSTANCING
          vRevealCellXZ = ( instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xz;
        #else
          vRevealCellXZ = vec2( 0.0 );
        #endif`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uRevealEnabled;
        uniform vec2 uRevealCenter;
        uniform float uRevealRadius;
        uniform float uRevealSoftness;
        varying vec2 vRevealCellXZ;`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        if ( uRevealEnabled > 0.5 ) {
          float revealDist = distance( vRevealCellXZ, uRevealCenter );
          float revealCutoff = max( 0.0, uRevealRadius - uRevealSoftness * 0.35 );
          if ( revealDist > revealCutoff ) discard;
        }`,
      );
  };
  return depthMat;
}

export function createSlotMaterials(uniforms: SlotRevealUniforms): SlotMaterials {
  const wallMat = patchSlotMaterial(
    new THREE.MeshLambertMaterial({
      color: '#3e3e3e',
      transparent: false,
      shadowSide: THREE.FrontSide,
    }),
    uniforms,
    { cacheKey: 'maze-slot-lambert-wall' },
  );

  const wallDepthMat = createWallDepthMaterial(uniforms);

  const floorMat = patchSlotMaterial(
    new THREE.MeshLambertMaterial({
      color: '#e8e8e8',
      transparent: false,
    }),
    uniforms,
    { cacheKey: 'maze-slot-lambert-floor' },
  );

  const pitMat = patchSlotMaterial(
    new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: false,
    }),
    uniforms,
    { cacheKey: 'maze-slot-basic-pit' },
  );

  const trapDoorMat = patchSlotMaterial(
    new THREE.MeshLambertMaterial({
      color: '#eeeeee',
      transparent: true,
    }),
    uniforms,
    { cacheKey: 'maze-slot-lambert-trap-door', isTrapDoor: true },
  );

  const portalRingMat = patchSlotMaterial(
    new THREE.MeshBasicMaterial({
      color: '#ffffff',
      toneMapped: false,
      transparent: false,
    }),
    uniforms,
    { cacheKey: 'maze-slot-basic-portal-ring', hdrBoost: 1.85 },
  );

  const trapRingMat = patchSlotMaterial(
    new THREE.MeshBasicMaterial({
      color: '#ffffff',
      toneMapped: false,
      transparent: false,
    }),
    uniforms,
    { cacheKey: 'maze-slot-basic-trap-ring', hdrBoost: 1.85, isTrapRing: true },
  );

  const labelMats: THREE.MeshBasicMaterial[] = [];
  const labelLocalXZUniforms: { value: THREE.Vector2 }[] = [];
  for (let i = 0; i < SLOT_MAX_PORTALS; i++) {
    const localXZ = { value: new THREE.Vector2(0, 0) };
    labelLocalXZUniforms.push(localXZ);
    const mat = patchSlotMaterial(
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        toneMapped: false,
        transparent: true,
        depthWrite: false,
      }),
      uniforms,
      {
        cacheKey: 'maze-slot-basic-label',
        hdrBoost: 1.85,
        isLabel: true,
        labelLocalXZ: localXZ,
      },
    );
    labelMats.push(mat);
  }

  return {
    wallMat,
    wallDepthMat,
    floorMat,
    pitMat,
    trapDoorMat,
    portalRingMat,
    trapRingMat,
    labelMats,
    labelLocalXZUniforms,
  };
}

export function disposeSlotMaterials(materials: SlotMaterials): void {
  materials.wallMat.dispose();
  materials.wallDepthMat.dispose();
  materials.floorMat.dispose();
  materials.pitMat.dispose();
  materials.trapDoorMat.dispose();
  materials.portalRingMat.dispose();
  materials.trapRingMat.dispose();
  for (const mat of materials.labelMats) {
    mat.dispose();
  }
}
