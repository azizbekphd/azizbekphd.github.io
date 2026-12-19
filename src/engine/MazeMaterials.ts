import * as THREE from 'three';
import { REVEAL_RADIUS_MIN, REVEAL_SOFTNESS, SLOT_MAX_PORTALS } from './constants';
import { TRAIL_LIFETIME, TRAIL_POINT_COUNT } from './trail';

export interface SlotRevealUniforms {
  uSlotOpacity: { value: number };
  uRevealEnabled: { value: number };
  uRevealCenter: { value: THREE.Vector2 };
  uRevealRadius: { value: number };
  uRevealSoftness: { value: number };
  uTrapProgress: { value: number };
  uTrapWarning: { value: number };
  uTrapPulse: { value: number };
  uTrapAngle: { value: number };
  uTime: { value: number };
  uBallPos: { value: THREE.Vector2 };
  uBallActive: { value: number };
  uBallHeightFade: { value: number };
  uTrailPoints: { value: THREE.Vector4[] };
  uTrailBounds: { value: THREE.Vector4 };
  uImpactPos: { value: THREE.Vector2 };
  uImpactState: { value: THREE.Vector2 };
  uBlackHolePos: { value: THREE.Vector2 };
  uBlackHoleRadius: { value: number };
  uBlackHoleDir: { value: number };
  uBlackHoleAge: { value: number };
  uClosedColor: { value: THREE.Color };
  uWarnColor: { value: THREE.Color };
  uOpenColor: { value: THREE.Color };
}

export type SlotMaterialKind =
  | 'standard'
  | 'floor'
  | 'wall'
  | 'bevel'
  | 'portalPit'
  | 'trapPit'
  | 'portalRing'
  | 'trapRing'
  | 'trapDoor'
  | 'blackHolePit'
  | 'blackHoleRing'
  | 'label';

export interface SlotMaterialOptions {
  cacheKey: string;
  kind?: SlotMaterialKind;
  hdrBoost?: number;
  labelLocalXZ?: { value: THREE.Vector2 };
}

export interface SlotMaterials {
  wallMat: THREE.MeshLambertMaterial;
  wallDepthMat: THREE.MeshDepthMaterial;
  floorMat: THREE.MeshLambertMaterial;
  bevelMat: THREE.MeshLambertMaterial;
  portalPitMat: THREE.MeshBasicMaterial;
  trapPitMat: THREE.MeshBasicMaterial;
  trapDoorMat: THREE.MeshLambertMaterial;
  portalRingMat: THREE.MeshBasicMaterial;
  trapRingMat: THREE.MeshBasicMaterial;
  blackHolePitMat: THREE.MeshBasicMaterial;
  blackHoleRingMat: THREE.MeshBasicMaterial;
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
    uTrapWarning: { value: 0.0 },
    uTrapPulse: { value: 1.0 },
    uTrapAngle: { value: 0.0 },
    uTime: { value: 0.0 },
    uBallPos: { value: new THREE.Vector2(0, 0) },
    uBallActive: { value: 0.0 },
    uBallHeightFade: { value: 0.0 },
    uTrailPoints: {
      value: Array.from(
        { length: TRAIL_POINT_COUNT },
        () => new THREE.Vector4(0, 0, TRAIL_LIFETIME, 0),
      ),
    },
    uTrailBounds: { value: new THREE.Vector4(1e6, 1e6, -1e6, -1e6) },
    uImpactPos: { value: new THREE.Vector2(0, 0) },
    uImpactState: { value: new THREE.Vector2(1.0, 0.0) },
    uBlackHolePos: { value: new THREE.Vector2(0, 0) },
    uBlackHoleRadius: { value: 0.0 },
    uBlackHoleDir: { value: -1.0 },
    uBlackHoleAge: { value: 0.0 },
    uClosedColor: { value: new THREE.Color('#00ccff') },
    uWarnColor: { value: new THREE.Color('#ffaa00') },
    uOpenColor: { value: new THREE.Color('#ff3b00') },
  };
}

const WALL_MASK_UNPACK_GLSL = `
  float wm = floor( aWallMask + 0.5 );
  float wN  = mod( wm, 2.0 ); wm = floor( wm * 0.5 );
  float wS  = mod( wm, 2.0 ); wm = floor( wm * 0.5 );
  float wW  = mod( wm, 2.0 ); wm = floor( wm * 0.5 );
  float wE  = mod( wm, 2.0 ); wm = floor( wm * 0.5 );
  float wNW = mod( wm, 2.0 ); wm = floor( wm * 0.5 );
  float wNE = mod( wm, 2.0 ); wm = floor( wm * 0.5 );
  float wSW = mod( wm, 2.0 ); wm = floor( wm * 0.5 );
  float wSE = mod( wm, 2.0 );
  vWallEdges = vec4( wN, wS, wW, wE );
  vWallCorners = vec4( wNW, wNE, wSW, wSE );
`;

const SURFACE_NOISE_GLSL = `
  float mazeSurfaceHash( vec2 p ) {
    vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
    p3 += dot( p3, p3.yzx + 33.33 );
    return fract( ( p3.x + p3.y ) * p3.z );
  }
  float mazeSurfaceValueNoise( vec2 p ) {
    vec2 i = floor( p );
    vec2 f = fract( p );
    vec2 u = f * f * ( 3.0 - 2.0 * f );
    float a = mazeSurfaceHash( i );
    float b = mazeSurfaceHash( i + vec2( 1.0, 0.0 ) );
    float c = mazeSurfaceHash( i + vec2( 0.0, 1.0 ) );
    float d = mazeSurfaceHash( i + vec2( 1.0, 1.0 ) );
    return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
  }
`;

function patchSlotMaterial<
  T extends THREE.MeshStandardMaterial | THREE.MeshLambertMaterial | THREE.MeshBasicMaterial,
>(
  material: T,
  uniforms: SlotRevealUniforms,
  options: SlotMaterialOptions,
): T {
  const { cacheKey, kind = 'standard', hdrBoost = 1.0, labelLocalXZ } = options;

  material.customProgramCacheKey = () => cacheKey;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    if (kind === 'label' && labelLocalXZ) {
      shader.uniforms.uLabelLocalXZ = labelLocalXZ;
    }

    const needsLocalPos =
      kind === 'floor' ||
      kind === 'wall' ||
      kind === 'bevel' ||
      kind === 'portalPit' ||
      kind === 'trapPit' ||
      kind === 'portalRing' ||
      kind === 'trapRing' ||
      kind === 'trapDoor' ||
      kind === 'blackHolePit' ||
      kind === 'blackHoleRing';

    let vertExtraDecl = 'varying vec2 vRevealCellXZ;\n';
    if (needsLocalPos) {
      vertExtraDecl += 'varying vec3 vLocalPos;\n';
    }
    if (kind === 'floor') {
      vertExtraDecl += 'attribute float aWallMask;\nvarying vec4 vWallEdges;\nvarying vec4 vWallCorners;\n';
    } else if (kind === 'wall') {
      vertExtraDecl +=
        'attribute float aWallMask;\nvarying vec4 vWallEdges;\nvarying vec4 vWallCorners;\nvarying vec3 vLocalNormal;\nvarying vec3 vWallRightView;\nvarying vec3 vWallUpView;\nvarying vec3 vWallFwdView;\n';
    } else if (kind === 'trapDoor') {
      vertExtraDecl += 'attribute vec2 aSlideDir;\nvarying vec2 vSlideDir;\nuniform float uTrapProgress;\n';
    } else if (kind === 'trapRing') {
      vertExtraDecl += 'uniform float uTrapProgress;\nuniform float uTrapPulse;\n';
    } else if (kind === 'label') {
      vertExtraDecl += 'uniform vec2 uLabelLocalXZ;\nuniform float uTime;\nuniform vec2 uBallPos;\nuniform float uBallActive;\n';
    }

    let vert = shader.vertexShader.replace('#include <common>', `#include <common>\n${vertExtraDecl}`);

    if (kind === 'trapDoor') {
      vert = vert.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vLocalPos = position;
        vSlideDir = aSlideDir;
        transformed.x += aSlideDir.x * uTrapProgress * 0.9;
        transformed.z += aSlideDir.y * uTrapProgress * 0.9;
        transformed.y -= uTrapProgress * 0.055;`,
      );
    } else if (kind === 'trapRing') {
      vert = vert.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vLocalPos = position;
        transformed.xz *= mix( 1.0, uTrapPulse, uTrapProgress );`,
      );
    } else if (kind === 'floor') {
      vert = vert.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vLocalPos = position;
        ${WALL_MASK_UNPACK_GLSL}`,
      );
    } else if (kind === 'wall') {
      vert = vert.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vLocalPos = position;
        vLocalNormal = normal;
        vWallRightView = normalize( normalMatrix * vec3( 1.0, 0.0, 0.0 ) );
        vWallUpView = normalize( normalMatrix * vec3( 0.0, 1.0, 0.0 ) );
        vWallFwdView = normalize( normalMatrix * vec3( 0.0, 0.0, 1.0 ) );
        ${WALL_MASK_UNPACK_GLSL}`,
      );
    } else if (kind === 'label') {
      vert = vert.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float labelDist = distance( uLabelLocalXZ, uBallPos );
        float labelProx = ( 1.0 - smoothstep( 0.30, 3.20, labelDist ) ) * uBallActive;
        float labelPop = labelProx * ( 1.45 - 0.45 * labelProx );
        transformed.xz *= 1.0 + 0.42 * labelPop;
        transformed.y += sin( uTime * 2.2 + uLabelLocalXZ.x * 1.3 + uLabelLocalXZ.y * 0.9 ) * 0.045 + 0.55 * labelPop;`,
      );
    } else if (needsLocalPos) {
      vert = vert.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vLocalPos = position;`,
      );
    }

    const cellXZExpr =
      kind === 'label'
        ? 'vRevealCellXZ = uLabelLocalXZ;'
        : `#ifdef USE_INSTANCING
          vRevealCellXZ = ( instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xz;
        #else
          vRevealCellXZ = vec2( 0.0 );
        #endif`;

    vert = vert.replace('#include <project_vertex>', `#include <project_vertex>\n${cellXZExpr}`);
    shader.vertexShader = vert;

    let fragUniformDecl = `
      uniform float uSlotOpacity;
      uniform float uRevealEnabled;
      uniform vec2 uRevealCenter;
      uniform float uRevealRadius;
      uniform float uRevealSoftness;
      varying vec2 vRevealCellXZ;
    `;
    if (needsLocalPos) {
      fragUniformDecl += 'varying vec3 vLocalPos;\n';
    }
    if (kind === 'floor') {
      fragUniformDecl += `
        uniform float uTime;
        uniform vec2 uBallPos;
        uniform float uBallActive;
        uniform float uBallHeightFade;
        uniform vec4 uTrailPoints[${TRAIL_POINT_COUNT}];
        uniform vec4 uTrailBounds;
        uniform vec2 uImpactPos;
        uniform vec2 uImpactState;
        uniform vec2 uBlackHolePos;
        uniform float uBlackHoleRadius;
        uniform float uBlackHoleDir;
        uniform float uBlackHoleAge;
        varying vec4 vWallEdges;
        varying vec4 vWallCorners;
        ${SURFACE_NOISE_GLSL}
        float mazeWallAoFalloff( float dist ) {
          float t = clamp( 1.0 - dist / 0.30, 0.0, 1.0 );
          return t * t * ( 0.7 + 0.3 * t );
        }
        float mazePlinthGlowFalloff( float dist ) {
          float t = clamp( 1.0 - dist / 0.16, 0.0, 1.0 );
          return t * t * t;
        }
      `;
    } else if (kind === 'wall') {
      fragUniformDecl += `
        uniform float uTime;
        uniform vec2 uBallPos;
        uniform float uBallActive;
        uniform vec2 uImpactPos;
        uniform vec2 uImpactState;
        uniform vec2 uBlackHolePos;
        uniform float uBlackHoleRadius;
        uniform float uBlackHoleDir;
        uniform float uBlackHoleAge;
        varying vec4 vWallEdges;
        varying vec4 vWallCorners;
        varying vec3 vLocalNormal;
        varying vec3 vWallRightView;
        varying vec3 vWallUpView;
        varying vec3 vWallFwdView;
        ${SURFACE_NOISE_GLSL}
      `;
    } else if (kind === 'portalPit' || kind === 'portalRing') {
      fragUniformDecl += 'uniform float uTime;\nuniform vec2 uBallPos;\nuniform float uBallActive;\n';
    } else if (kind === 'bevel') {
      fragUniformDecl +=
        'uniform vec2 uBlackHolePos;\nuniform float uBlackHoleRadius;\nuniform float uBlackHoleDir;\n';
    } else if (kind === 'blackHolePit' || kind === 'blackHoleRing') {
      fragUniformDecl +=
        'uniform float uTime;\nuniform vec2 uBlackHolePos;\nuniform float uBlackHoleRadius;\nuniform float uBlackHoleDir;\nuniform float uBlackHoleAge;\n';
    } else if (kind === 'trapPit') {
      fragUniformDecl +=
        'uniform float uTime;\nuniform vec2 uBallPos;\nuniform float uBallActive;\nuniform float uTrapProgress;\nuniform vec3 uOpenColor;\n';
    } else if (kind === 'trapDoor') {
      fragUniformDecl +=
        'uniform float uTime;\nuniform vec2 uBallPos;\nuniform float uBallActive;\nuniform float uTrapProgress;\nuniform float uTrapWarning;\nuniform vec2 uBlackHolePos;\nuniform float uBlackHoleRadius;\nuniform float uBlackHoleDir;\nuniform vec3 uClosedColor;\nuniform vec3 uWarnColor;\nuniform vec3 uOpenColor;\nvarying vec2 vSlideDir;\n';
    } else if (kind === 'trapRing') {
      fragUniformDecl +=
        'uniform float uTime;\nuniform float uTrapAngle;\nuniform vec2 uBallPos;\nuniform float uBallActive;\nuniform float uTrapProgress;\nuniform float uTrapWarning;\nuniform vec3 uClosedColor;\nuniform vec3 uWarnColor;\nuniform vec3 uOpenColor;\n';
    } else if (kind === 'label') {
      fragUniformDecl += 'uniform vec2 uBallPos;\nuniform float uBallActive;\n';
    }

    let frag = shader.fragmentShader.replace('#include <common>', `#include <common>\n${fragUniformDecl}`);

    if (kind === 'floor') {
      frag = frag
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float floorDN = vLocalPos.z + 0.5;
          float floorDS = 0.5 - vLocalPos.z;
          float floorDW = vLocalPos.x + 0.5;
          float floorDE = 0.5 - vLocalPos.x;
          float floorGrout = 0.0;
          {
            vec2 tileId = floor( vRevealCellXZ * 2.0 + 0.5 );
            float tileHash = mazeSurfaceHash( tileId );
            float tileTone = 1.0 + ( tileHash - 0.5 ) * 0.048;

            vec2 fp = ( vRevealCellXZ + vLocalPos.xz ) * 5.5;
            float stoneGrain = mazeSurfaceValueNoise( fp );
            float grainTone = 1.0 + ( stoneGrain - 0.5 ) * 0.036;

            float edgeDist = min( min( floorDN, floorDS ), min( floorDW, floorDE ) );
            float seamFw = clamp( fwidth( edgeDist ) * 1.15, 0.004, 0.024 );
            float grout = 1.0 - smoothstep( 0.012, 0.012 + seamFw, edgeDist );
            floorGrout = grout;
            float groutShade = mix( 1.0, 0.78, grout );

            float bevelBandW = smoothstep( 0.012, 0.024, floorDW ) * ( 1.0 - smoothstep( 0.024, 0.055, floorDW ) ) * ( 1.0 - vWallEdges.z );
            float bevelBandN = smoothstep( 0.012, 0.024, floorDN ) * ( 1.0 - smoothstep( 0.024, 0.055, floorDN ) ) * ( 1.0 - vWallEdges.x );
            float bevelBandE = smoothstep( 0.012, 0.024, floorDE ) * ( 1.0 - smoothstep( 0.024, 0.055, floorDE ) ) * ( 1.0 - vWallEdges.w );
            float bevelBandS = smoothstep( 0.012, 0.024, floorDS ) * ( 1.0 - smoothstep( 0.024, 0.055, floorDS ) ) * ( 1.0 - vWallEdges.y );
            float chamferLift = 1.0 + ( max( bevelBandE, bevelBandS ) * 0.045 ) - ( max( bevelBandW, bevelBandN ) * 0.035 );

            float centerLift = 1.0 + 0.015 * ( 1.0 - smoothstep( 0.0, 0.45, length( vLocalPos.xz ) ) );
            diffuseColor.rgb *= tileTone * grainTone * groutShade * chamferLift * centerLift;

            if ( uBlackHoleRadius > 0.001 ) {
              float bhDist = distance( vRevealCellXZ + vLocalPos.xz, uBlackHolePos );
              float warpZone = smoothstep( uBlackHoleRadius, uBlackHoleRadius + 0.72, bhDist );
              diffuseColor.rgb *= mix( 0.02, 1.0, warpZone > 0.0001 ? pow( warpZone, 1.4 ) : 0.0 );
            }
          }`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          vec2 floorBoardXZ = vRevealCellXZ + vLocalPos.xz;
          float floorBallDist = distance( floorBoardXZ, uBallPos );
          {
            float gN = vWallEdges.x * mazePlinthGlowFalloff( floorDN );
            float gS = vWallEdges.y * mazePlinthGlowFalloff( floorDS );
            float gW = vWallEdges.z * mazePlinthGlowFalloff( floorDW );
            float gE = vWallEdges.w * mazePlinthGlowFalloff( floorDE );

            float gNW = vWallCorners.x * ( 1.0 - vWallEdges.x ) * ( 1.0 - vWallEdges.z ) *
              mazePlinthGlowFalloff( length( vec2( floorDW, floorDN ) ) );
            float gNE = vWallCorners.y * ( 1.0 - vWallEdges.x ) * ( 1.0 - vWallEdges.w ) *
              mazePlinthGlowFalloff( length( vec2( floorDE, floorDN ) ) );
            float gSW = vWallCorners.z * ( 1.0 - vWallEdges.y ) * ( 1.0 - vWallEdges.z ) *
              mazePlinthGlowFalloff( length( vec2( floorDW, floorDS ) ) );
            float gSE = vWallCorners.w * ( 1.0 - vWallEdges.y ) * ( 1.0 - vWallEdges.w ) *
              mazePlinthGlowFalloff( length( vec2( floorDE, floorDS ) ) );

            float plinthSpill = clamp( gN + gS + gW + gE + gNW + gNE + gSW + gSE, 0.0, 1.35 );

            float proxWide = ( 1.0 - smoothstep( 0.45, 2.75, floorBallDist ) ) * uBallActive;
            float proxCore = ( 1.0 - smoothstep( 0.40, 1.35, floorBallDist ) ) * uBallActive;
            float techPulse = 0.94 + 0.06 * sin( ( floorBoardXZ.x - floorBoardXZ.y ) * 2.2 - uTime * 2.6 );

            vec3 plinthCol = vec3( 0.14, 0.72, 1.0 );
            float spillIntensity = ( 0.058 + proxWide * 0.14 + proxCore * 0.13 ) * techPulse;
            totalEmissiveRadiance += plinthCol * ( plinthSpill * spillIntensity );

            if (
              floorBoardXZ.x >= uTrailBounds.x && floorBoardXZ.x <= uTrailBounds.z &&
              floorBoardXZ.y >= uTrailBounds.y && floorBoardXZ.y <= uTrailBounds.w
            ) {
              float trailEnergy = 0.0;
              float trailCore = 0.0;
              float headClear = mix( 1.0, smoothstep( 0.14, 0.34, floorBallDist ), uBallHeightFade );
              for ( int i = 0; i < ${TRAIL_POINT_COUNT - 1}; i ++ ) {
                vec4 p0 = uTrailPoints[ i ];
                vec4 p1 = uTrailPoints[ i + 1 ];
                if ( p0.w > 0.001 || p1.w > 0.001 ) {
                  vec2 ab = p1.xy - p0.xy;
                  float abLenSq = dot( ab, ab );
                  float h = abLenSq > 0.00001
                    ? clamp( dot( floorBoardXZ - p0.xy, ab ) / abLenSq, 0.0, 1.0 )
                    : 0.0;
                  vec2 closest = p0.xy + ab * h;
                  float dist = length( floorBoardXZ - closest );
                  float segAge = mix( p0.z, p1.z, h );
                  float segStrength = mix( p0.w, p1.w, h );
                  float life = clamp( 1.0 - segAge / ${TRAIL_LIFETIME.toFixed(2)}, 0.0, 1.0 );
                  float lifeCurve = life * ( 0.35 + 0.65 * life );
                  float width = mix( 0.05, 0.26, life );
                  float crossMask = 1.0 - smoothstep( 0.0, width, dist );
                  float segEnergy = crossMask * crossMask * lifeCurve * segStrength * headClear;
                  float coreMask = 1.0 - smoothstep( 0.0, width * 0.48, dist );
                  float segCore = coreMask * coreMask * life * life * segStrength * headClear;
                  trailEnergy = max( trailEnergy, segEnergy );
                  trailCore = max( trailCore, segCore );
                }
              }
              if ( trailEnergy > 0.001 ) {
                float wakeBoost = trailEnergy * ( 0.19 + 0.22 * floorGrout ) + trailCore * ( 0.14 + 0.16 * floorGrout );
                vec3 trailCol = mix( vec3( 0.14, 0.78, 1.0 ), vec3( 0.62, 0.94, 1.0 ), clamp( trailCore * 0.85, 0.0, 1.0 ) );
                totalEmissiveRadiance += trailCol * wakeBoost;
              }
            }

            if ( uImpactState.y > 0.001 ) {
              float impAge = uImpactState.x;
              float impStrength = uImpactState.y;
              float impDur = mix( 0.22, 0.52, impStrength );
              float impNorm = clamp( impAge / impDur, 0.0, 1.0 );
              float impInv = 1.0 - impNorm;
              float impFade = impInv * impInv * impStrength;
              float easeOut = 1.0 - impInv * impInv;
              float ringR = 0.08 + easeOut * mix( 0.45, 1.85, impStrength );
              float impDist = distance( floorBoardXZ, uImpactPos );
              float ringDelta = abs( impDist - ringR );
              float bandW = mix( 0.09, 0.17, impStrength );
              float coreW = mix( 0.035, 0.065, impStrength );
              float ringBand = 1.0 - smoothstep( 0.015, bandW, ringDelta );
              float ringCore = 1.0 - smoothstep( 0.0, coreW, ringDelta );
              float floorRipple = ( ringBand * ( 0.10 + 0.34 * floorGrout ) + ringCore * ( 0.14 + 0.42 * floorGrout ) ) * impFade;
              vec3 rippleCol = mix( vec3( 0.14, 0.78, 1.0 ), vec3( 0.80, 0.96, 1.0 ), ringCore * 0.65 );
              totalEmissiveRadiance += rippleCol * floorRipple;
            }

            if ( uBlackHoleRadius > 0.001 ) {
              vec2 bhRel = floorBoardXZ - uBlackHolePos;
              float bhDist = length( bhRel );
              float bhSpan = 1.0 - smoothstep( uBlackHoleRadius, uBlackHoleRadius + 1.35, bhDist );
              float bhRim = 1.0 - smoothstep( 0.0, 0.28, max( bhDist - uBlackHoleRadius, 0.0 ) );
              float bhAngle = atan( bhRel.y, bhRel.x );
              float swirlDir = uBlackHoleDir < 0.0 ? -1.0 : 1.0;
              float bhSwirl = 0.5 + 0.5 * sin( bhAngle * 3.0 + swirlDir * ( bhDist * 10.5 - uTime * 6.4 ) );
              float bhFine = 0.5 + 0.5 * sin( bhAngle * 5.0 + swirlDir * ( bhDist * 16.0 - uTime * 4.2 ) );
              float bhBand = bhSpan * bhSpan * ( 0.40 + 0.42 * bhSwirl + 0.18 * bhFine );

              vec3 bhBackCol = mix( vec3( 0.32, 0.06, 1.05 ), vec3( 0.95, 0.16, 1.15 ), bhSwirl * 0.72 + bhFine * 0.28 );
              vec3 bhFwdCol = mix( vec3( 0.04, 0.28, 1.15 ), vec3( 0.08, 1.05, 1.35 ), bhSwirl * 0.72 + bhFine * 0.28 );
              vec3 bhCol = uBlackHoleDir < 0.0 ? bhBackCol : bhFwdCol;
              vec3 bhHotCore = uBlackHoleDir < 0.0 ? vec3( 3.4, 2.5, 4.2 ) : vec3( 2.4, 3.7, 4.3 );

              float bhGlow = bhBand * ( 0.62 + 1.08 * floorGrout ) + bhRim * ( 0.58 + 0.85 * floorGrout );
              totalEmissiveRadiance += mix( bhCol, bhHotCore, bhRim * 0.38 ) * bhGlow;

              if ( uBlackHoleAge < 0.55 ) {
                float shockNorm = clamp( uBlackHoleAge / 0.55, 0.0, 1.0 );
                float shockInv = 1.0 - shockNorm;
                float shockEase = 1.0 - shockInv * shockInv * shockInv;
                float shockR = uBlackHoleRadius * 0.65 + shockEase * 2.55;
                float shockDelta = abs( bhDist - shockR );
                float shockBand = 1.0 - smoothstep( 0.02, 0.26, shockDelta );
                float shockCore = 1.0 - smoothstep( 0.0, 0.075, shockDelta );
                float shockFade = shockInv * shockInv;
                float shockEnergy = ( shockBand * ( 0.34 + 0.78 * floorGrout ) + shockCore * ( 0.62 + 1.15 * floorGrout ) ) * shockFade;
                vec3 shockCol = mix( bhCol * 1.45, bhHotCore, shockCore * 0.62 );
                totalEmissiveRadiance += shockCol * shockEnergy;
              }
            }
          }`,
        )
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
          {
            float kEdge = 0.44;
            float oN = vWallEdges.x * mazeWallAoFalloff( floorDN );
            float oS = vWallEdges.y * mazeWallAoFalloff( floorDS );
            float oW = vWallEdges.z * mazeWallAoFalloff( floorDW );
            float oE = vWallEdges.w * mazeWallAoFalloff( floorDE );

            float cNW = vWallCorners.x * ( 1.0 - vWallEdges.x ) * ( 1.0 - vWallEdges.z ) *
              mazeWallAoFalloff( length( vec2( floorDW, floorDN ) ) );
            float cNE = vWallCorners.y * ( 1.0 - vWallEdges.x ) * ( 1.0 - vWallEdges.w ) *
              mazeWallAoFalloff( length( vec2( floorDE, floorDN ) ) );
            float cSW = vWallCorners.z * ( 1.0 - vWallEdges.y ) * ( 1.0 - vWallEdges.z ) *
              mazeWallAoFalloff( length( vec2( floorDW, floorDS ) ) );
            float cSE = vWallCorners.w * ( 1.0 - vWallEdges.y ) * ( 1.0 - vWallEdges.w ) *
              mazeWallAoFalloff( length( vec2( floorDE, floorDS ) ) );

            float wallAO =
              ( 1.0 - kEdge * oN ) *
              ( 1.0 - kEdge * oS ) *
              ( 1.0 - kEdge * oW ) *
              ( 1.0 - kEdge * oE ) *
              ( 1.0 - kEdge * cNW ) *
              ( 1.0 - kEdge * cNE ) *
              ( 1.0 - kEdge * cSW ) *
              ( 1.0 - kEdge * cSE );

            reflectedLight.indirectDiffuse *= mix( vec3( 0.92, 0.95, 1.0 ), vec3( 1.0 ), wallAO ) * wallAO;
            reflectedLight.directDiffuse *= mix( 1.0, wallAO, 0.58 );

            float ballContactAO = mix( 1.0, mix( 0.42, 1.0, smoothstep( 0.07, 0.38, floorBallDist ) ), uBallHeightFade );
            reflectedLight.indirectDiffuse *= ballContactAO;
            reflectedLight.directDiffuse *= mix( 1.0, ballContactAO, 0.62 );
          }`,
        );
    } else if (kind === 'wall') {
      frag = frag
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float wallDN = vLocalPos.z + 0.5;
          float wallDS = 0.5 - vLocalPos.z;
          float wallDW = vLocalPos.x + 0.5;
          float wallDE = 0.5 - vLocalPos.x;
          float wallIsTop = step( 0.5, vLocalNormal.y );
          float wallIsSide = 1.0 - step( 0.5, abs( vLocalNormal.y ) );
          float wallBevelMask = 0.0;
          float wallCrestMask = 0.0;
          float wallRimFilament = 0.0;
          float wallCornerNode = 0.0;
          float wallPillarRing = 0.0;
          float wallBrushStreak = 0.5;
          float wallPlinthGap = 0.0;
          vec2 wallBevelDir = vec2( 0.0 );
          {
            vec2 fragWorldXZ = vRevealCellXZ + vLocalPos.xz;
            float brushFw = max( fwidth( fragWorldXZ.x ), fwidth( fragWorldXZ.y ) );
            float fineBrushFade = 1.0 - smoothstep( 0.012, 0.038, brushFw );

            float openN = 1.0 - vWallEdges.x;
            float openS = 1.0 - vWallEdges.y;
            float openW = 1.0 - vWallEdges.z;
            float openE = 1.0 - vWallEdges.w;

            float openInnerNW = vWallEdges.x * vWallEdges.z * ( 1.0 - vWallCorners.x );
            float openInnerNE = vWallEdges.x * vWallEdges.w * ( 1.0 - vWallCorners.y );
            float openInnerSW = vWallEdges.y * vWallEdges.z * ( 1.0 - vWallCorners.z );
            float openInnerSE = vWallEdges.y * vWallEdges.w * ( 1.0 - vWallCorners.w );

            float eN = mix( 10.0, wallDN, openN );
            float eS = mix( 10.0, wallDS, openS );
            float eW = mix( 10.0, wallDW, openW );
            float eE = mix( 10.0, wallDE, openE );

            float cNW = mix( 10.0, max( wallDW, wallDN ), openInnerNW );
            float cNE = mix( 10.0, max( wallDE, wallDN ), openInnerNE );
            float cSW = mix( 10.0, max( wallDW, wallDS ), openInnerSW );
            float cSE = mix( 10.0, max( wallDE, wallDS ), openInnerSE );

            float dOpen = min( min( min( eN, eS ), min( eW, eE ) ), min( min( cNW, cNE ), min( cSW, cSE ) ) );
            float bevelFw = clamp( fwidth( dOpen ) * 1.15, 0.006, 0.024 );
            float bevelB = 0.115;
            float panelShade = 1.0;

            if ( wallIsTop > 0.5 ) {
              float mWidth = 0.014;
              vec2 dir = vec2( 0.0 );
              dir += vec2(  0.0, -1.0 ) * ( 1.0 - smoothstep( 0.0, mWidth, eN - dOpen ) );
              dir += vec2(  0.0,  1.0 ) * ( 1.0 - smoothstep( 0.0, mWidth, eS - dOpen ) );
              dir += vec2( -1.0,  0.0 ) * ( 1.0 - smoothstep( 0.0, mWidth, eW - dOpen ) );
              dir += vec2(  1.0,  0.0 ) * ( 1.0 - smoothstep( 0.0, mWidth, eE - dOpen ) );

              dir += mix( vec2( -1.0, 0.0 ), vec2( 0.0, -1.0 ), smoothstep( -mWidth, mWidth, wallDN - wallDW ) ) *
                ( 1.0 - smoothstep( 0.0, mWidth, cNW - dOpen ) );
              dir += mix( vec2(  1.0, 0.0 ), vec2( 0.0, -1.0 ), smoothstep( -mWidth, mWidth, wallDN - wallDE ) ) *
                ( 1.0 - smoothstep( 0.0, mWidth, cNE - dOpen ) );
              dir += mix( vec2( -1.0, 0.0 ), vec2( 0.0,  1.0 ), smoothstep( -mWidth, mWidth, wallDS - wallDW ) ) *
                ( 1.0 - smoothstep( 0.0, mWidth, cSW - dOpen ) );
              dir += mix( vec2(  1.0, 0.0 ), vec2( 0.0,  1.0 ), smoothstep( -mWidth, mWidth, wallDS - wallDE ) ) *
                ( 1.0 - smoothstep( 0.0, mWidth, cSE - dOpen ) );

              float dirLen = length( dir );
              wallBevelDir = dirLen > 0.001 ? dir / dirLen : vec2( 0.0 );

              wallBevelMask = 1.0 - smoothstep( bevelB - bevelFw, bevelB + bevelFw * 0.5, dOpen );
              wallCrestMask = smoothstep( bevelB - 0.026, bevelB - 0.004, dOpen ) *
                ( 1.0 - smoothstep( bevelB - 0.004, bevelB + 0.020, dOpen ) );

              float rimHalf = max( bevelFw * 0.85, 0.011 );
              wallRimFilament = 1.0 - smoothstep( 0.004, 0.004 + rimHalf, abs( dOpen - bevelB ) );

              float nNW = openN * openW * ( 1.0 - smoothstep( 0.022, 0.038, length( vec2( wallDW - 0.195, wallDN - 0.195 ) ) ) );
              float nNE = openN * openE * ( 1.0 - smoothstep( 0.022, 0.038, length( vec2( wallDE - 0.195, wallDN - 0.195 ) ) ) );
              float nSW = openS * openW * ( 1.0 - smoothstep( 0.022, 0.038, length( vec2( wallDW - 0.195, wallDS - 0.195 ) ) ) );
              float nSE = openS * openE * ( 1.0 - smoothstep( 0.022, 0.038, length( vec2( wallDE - 0.195, wallDS - 0.195 ) ) ) );
              wallCornerNode = clamp( nNW + nNE + nSW + nSE, 0.0, 1.0 );

              float isPillar = openN * openS * openW * openE;
              float pillarR = length( vLocalPos.xz );
              wallPillarRing = isPillar * smoothstep( 0.155, 0.172, pillarR ) * ( 1.0 - smoothstep( 0.196, 0.214, pillarR ) );
              float pillarPad = 1.0 - 0.24 * isPillar * ( 1.0 - smoothstep( 0.165, 0.190, pillarR ) );

              float innerTrack = ( 1.0 - smoothstep( 0.004, 0.004 + rimHalf, abs( dOpen - 0.225 ) ) ) * ( 1.0 - isPillar );
              float insideDeck = smoothstep( bevelB + 0.025, bevelB + 0.055, dOpen );
              float isStraightH = vWallEdges.z * vWallEdges.w * openN * openS;
              float isStraightV = vWallEdges.x * vWallEdges.y * openW * openE;
              float seamX = 1.0 - smoothstep( 0.008, 0.022, abs( fract( ( vRevealCellXZ.x + vLocalPos.x ) * 0.5 + 0.25 ) - 0.5 ) * 2.0 );
              float seamZ = 1.0 - smoothstep( 0.008, 0.022, abs( fract( ( vRevealCellXZ.y + vLocalPos.z ) * 0.5 + 0.25 ) - 0.5 ) * 2.0 );
              float hullSeam = clamp( innerTrack * 0.65 + insideDeck * ( isStraightH * seamX + isStraightV * seamZ ), 0.0, 1.0 );
              panelShade = pillarPad * ( 1.0 - 0.22 * hullSeam );

              float coarseBrush = mazeSurfaceValueNoise( vec2( fragWorldXZ.x * 1.8, fragWorldXZ.y * 13.0 ) );
              float fineBrush = mazeSurfaceValueNoise( vec2( fragWorldXZ.x * 4.5, fragWorldXZ.y * 28.0 ) );
              wallBrushStreak = mix( coarseBrush, coarseBrush * 0.55 + fineBrush * 0.45, fineBrushFade );
            } else if ( wallIsSide > 0.5 ) {
              float sideU = abs( vLocalNormal.x ) > 0.5 ? fragWorldXZ.y : fragWorldXZ.x;
              float coarseBrush = mazeSurfaceValueNoise( vec2( sideU * 2.0, vLocalPos.y * 16.0 ) );
              float fineBrush = mazeSurfaceValueNoise( vec2( sideU * 4.5, vLocalPos.y * 32.0 ) );
              wallBrushStreak = mix( coarseBrush, coarseBrush * 0.55 + fineBrush * 0.45, fineBrushFade );

              wallPlinthGap = 1.0 - smoothstep( -0.435, -0.395, vLocalPos.y );
              float lipDz = ( vLocalPos.y + 0.40 ) / 0.015;
              float lipShadow = 1.0 - 0.35 * exp( -( lipDz * lipDz ) );
              panelShade = mix( lipShadow, 0.22, wallPlinthGap );
            }

            float brushTone = 1.0 + ( wallBrushStreak - 0.5 ) * 0.16;
            float deckTone = wallIsTop > 0.5 ? mix( 0.58, 0.78, wallBevelMask ) : 0.68;

            diffuseColor.rgb *= vec3( 0.88, 0.94, 1.04 ) * brushTone * deckTone * panelShade;

            if ( uBlackHoleRadius > 0.001 ) {
              float bhWallDist = distance( fragWorldXZ, uBlackHolePos );
              float bhWellDark = smoothstep( uBlackHoleRadius, uBlackHoleRadius + 0.95, bhWallDist );
              diffuseColor.rgb *= mix( 0.45, 1.0, bhWellDark );
            }
          }`,
        )
        .replace(
          '#include <normal_fragment_begin>',
          `#include <normal_fragment_begin>
          {
            vec3 nLocal = normalize( vLocalNormal );
            if ( wallIsTop > 0.5 ) {
              nLocal = normalize( vec3( wallBevelDir.x * 0.58 * wallBevelMask, 1.0, wallBevelDir.y * 0.58 * wallBevelMask ) );
            } else if ( wallIsSide > 0.5 ) {
              nLocal.y += 0.62 * smoothstep( 0.42, 0.54, vLocalPos.y );
              float lowerLip = smoothstep( -0.355, -0.405, vLocalPos.y ) * ( 1.0 - wallPlinthGap * 0.65 );
              nLocal.y -= 0.52 * lowerLip;
              float openN = 1.0 - vWallEdges.x;
              float openS = 1.0 - vWallEdges.y;
              float openW = 1.0 - vWallEdges.z;
              float openE = 1.0 - vWallEdges.w;
              if ( abs( vLocalNormal.x ) > 0.5 ) {
                nLocal.z -= openN * ( 1.0 - smoothstep( 0.0, 0.075, wallDN ) ) * 0.42;
                nLocal.z += openS * ( 1.0 - smoothstep( 0.0, 0.075, wallDS ) ) * 0.42;
              } else {
                nLocal.x -= openW * ( 1.0 - smoothstep( 0.0, 0.075, wallDW ) ) * 0.42;
                nLocal.x += openE * ( 1.0 - smoothstep( 0.0, 0.075, wallDE ) ) * 0.42;
              }
              nLocal = normalize( nLocal );
            }
            normal = normalize( vWallRightView * nLocal.x + vWallUpView * nLocal.y + vWallFwdView * nLocal.z );
          }`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          {
            vec2 fragBoardXZ = vRevealCellXZ + vLocalPos.xz;
            float ballDist = distance( fragBoardXZ, uBallPos );
            float proxWide = ( 1.0 - smoothstep( 0.45, 2.75, ballDist ) ) * uBallActive;
            float proxCore = ( 1.0 - smoothstep( 0.40, 1.35, ballDist ) ) * uBallActive;
            float techPulse = 0.92 + 0.08 * sin( ( fragBoardXZ.x - fragBoardXZ.y ) * 2.2 - uTime * 2.6 );
            vec3 cyberCyan = vec3( 0.16, 0.78, 1.0 );

            if ( wallIsTop > 0.5 ) {
              float rimEnergy = ( 0.055 + proxWide * 0.58 + proxCore * 0.92 ) * techPulse;
              float bevelSpill = wallBevelMask * proxCore * 0.14;
              float nodeEnergy =
                ( 0.13 + proxWide * 0.68 ) * techPulse * wallCornerNode +
                ( 0.16 + proxWide * 0.80 ) * techPulse * wallPillarRing;
              totalEmissiveRadiance += cyberCyan * ( wallRimFilament * rimEnergy + bevelSpill + nodeEnergy );
            } else if ( wallIsSide > 0.5 ) {
              float sideRim = smoothstep( 0.47, 0.54, vLocalPos.y ) *
                ( 0.03 + proxWide * 0.32 + proxCore * 0.42 ) * techPulse;
              float plinthStrip = ( 1.0 - smoothstep( -0.495, -0.420, vLocalPos.y ) ) * wallPlinthGap;
              float plinthEnergy = ( 0.28 + proxWide * 0.52 + proxCore * 0.65 ) * techPulse;
              totalEmissiveRadiance +=
                cyberCyan * sideRim +
                vec3( 0.14, 0.74, 1.0 ) * ( plinthStrip * plinthEnergy );
            }

            if ( uRevealEnabled > 0.5 ) {
              float fragRevealDist = distance( fragBoardXZ, uRevealCenter );
              float scanCenter = max( 0.0, uRevealRadius - uRevealSoftness * 0.45 );
              float scanDelta = abs( fragRevealDist - scanCenter );
              float scanBand = 1.0 - smoothstep( 0.05, 0.55, scanDelta );
              float scanEdge = 1.0 - smoothstep( 0.0, 0.16, scanDelta );
              float scanFade = smoothstep( 0.02, 0.18, uSlotOpacity ) * ( 1.0 - smoothstep( 0.88, 0.995, uSlotOpacity ) );
              vec3 scanCol = mix( vec3( 0.14, 0.84, 1.0 ), vec3( 0.85, 0.97, 1.0 ), scanEdge );
              float scanBoost = ( scanBand * 0.30 + scanEdge * ( 0.60 + 1.10 * max( wallBevelMask, wallRimFilament ) ) ) * scanFade;
              totalEmissiveRadiance += scanCol * scanBoost;
            }

            if ( uImpactState.y > 0.001 ) {
              float impAge = uImpactState.x;
              float impStrength = uImpactState.y;
              float impDur = mix( 0.22, 0.52, impStrength );
              float impNorm = clamp( impAge / impDur, 0.0, 1.0 );
              float impInv = 1.0 - impNorm;
              float impFade = impInv * impInv * impStrength;
              float easeOut = 1.0 - impInv * impInv;
              float ringR = 0.08 + easeOut * mix( 0.45, 1.85, impStrength );
              float impDist = distance( fragBoardXZ, uImpactPos );
              float ringDelta = abs( impDist - ringR );
              float bandW = mix( 0.11, 0.22, impStrength );
              float coreW = mix( 0.04, 0.08, impStrength );
              float ringBand = 1.0 - smoothstep( 0.02, bandW, ringDelta );
              float ringCore = 1.0 - smoothstep( 0.0, coreW, ringDelta );
              float flashR = mix( 0.18, 0.42, impStrength );
              float pointFlash = ( 1.0 - smoothstep( 0.03, flashR, impDist ) ) *
                ( 1.0 - smoothstep( 0.0, impDur * 0.38, impAge ) ) * impStrength;
              float wallSurfaceWeight = wallIsTop > 0.5
                ? ( 0.14 + 0.85 * wallBevelMask + 1.35 * wallRimFilament )
                : ( 0.25 + 0.85 * smoothstep( 0.42, 0.54, vLocalPos.y ) + 0.70 * wallPlinthGap );
              float wallImpEnergy = ( ringBand * 0.42 + ringCore * 0.90 + pointFlash * 0.85 ) * impFade * wallSurfaceWeight;
              vec3 impCol = mix( vec3( 0.16, 0.82, 1.0 ), vec3( 0.88, 0.98, 1.0 ), clamp( ringCore + pointFlash, 0.0, 1.0 ) * 0.72 );
              totalEmissiveRadiance += impCol * wallImpEnergy;
            }

            if ( uBlackHoleRadius > 0.001 ) {
              vec2 bhWallRel = fragBoardXZ - uBlackHolePos;
              float bhWallDist = length( bhWallRel );
              float bhWallSpan = 1.0 - smoothstep( uBlackHoleRadius * 0.6, uBlackHoleRadius + 2.35, bhWallDist );
              float bhWallAngle = atan( bhWallRel.y, bhWallRel.x );
              float bhSwirlDir = uBlackHoleDir < 0.0 ? -1.0 : 1.0;
              float bhWallPulse = 0.68 + 0.32 * sin( bhWallAngle * 3.0 + bhSwirlDir * ( bhWallDist * 5.0 - uTime * 6.8 ) );
              vec3 bhWallBackCol = mix( vec3( 0.32, 0.06, 1.05 ), vec3( 0.95, 0.16, 1.15 ), bhWallPulse );
              vec3 bhWallFwdCol = mix( vec3( 0.04, 0.28, 1.15 ), vec3( 0.08, 1.05, 1.35 ), bhWallPulse );
              vec3 bhWallCol = uBlackHoleDir < 0.0 ? bhWallBackCol : bhWallFwdCol;
              vec3 bhWallCore = uBlackHoleDir < 0.0 ? vec3( 3.4, 2.5, 4.2 ) : vec3( 2.4, 3.7, 4.3 );
              float wallFeatureMask = wallIsTop > 0.5
                ? ( 0.16 + 0.85 * wallBevelMask + 1.55 * wallRimFilament + 1.25 * wallCornerNode + 1.35 * wallPillarRing )
                : ( 0.22 + 0.95 * smoothstep( 0.42, 0.54, vLocalPos.y ) + 1.15 * wallPlinthGap );
              float wallBhEnergy = bhWallSpan * bhWallSpan * bhWallPulse * wallFeatureMask * 1.18;

              float bhShockEnergy = 0.0;
              if ( uBlackHoleAge < 0.55 ) {
                float wShockNorm = clamp( uBlackHoleAge / 0.55, 0.0, 1.0 );
                float wShockInv = 1.0 - wShockNorm;
                float wShockEase = 1.0 - wShockInv * wShockInv * wShockInv;
                float wShockR = uBlackHoleRadius * 0.65 + wShockEase * 2.55;
                float wShockDelta = abs( bhWallDist - wShockR );
                float wShockEdge = 1.0 - smoothstep( 0.0, 0.24, wShockDelta );
                bhShockEnergy = wShockEdge * wShockInv * wShockInv * wallFeatureMask * 1.35;
              }

              totalEmissiveRadiance += mix( bhWallCol, bhWallCore, clamp( bhShockEnergy * 0.45, 0.0, 0.72 ) ) * ( wallBhEnergy + bhShockEnergy );
            }
          }`,
        )
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
          {
            if ( wallIsSide > 0.5 ) {
              float baseAO = mix( 0.58, 1.0, smoothstep( -0.54, -0.14, vLocalPos.y ) );
              reflectedLight.indirectDiffuse *= baseAO;
              reflectedLight.directDiffuse *= mix( 1.0, baseAO, 0.5 );
            } else if ( wallIsTop > 0.5 ) {
              float innerSeamShade = 1.0 - 0.08 * wallCrestMask;
              reflectedLight.indirectDiffuse *= innerSeamShade;
              reflectedLight.directDiffuse *= mix( 1.0, innerSeamShade, 0.5 );
            }
            #if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
              vec3 halfSum = directLight.direction + geometryViewDir;
              float halfLen = length( halfSum );
              vec3 halfDir = halfLen > 0.0001 ? halfSum / halfLen : geometryNormal;
              float ndh = max( dot( geometryNormal, halfDir ), 0.0 );
              float ndh2 = ndh * ndh;
              float ndh4 = ndh2 * ndh2;
              float ndh8 = ndh4 * ndh4;
              float spec16 = ndh8 * ndh8;
              vec3 titaniumTint = vec3( 0.78, 0.85, 0.96 );
              float ndv = clamp( dot( geometryNormal, geometryViewDir ), 0.0, 1.0 );
              float fres = 1.0 - ndv;
              float fres3 = fres * fres * fres;
              float brushSpecMod = 0.76 + 0.48 * wallBrushStreak;
              if ( wallIsTop > 0.5 ) {
                float tdh = dot( vWallRightView, halfDir );
                float bdh = dot( vWallFwdView, halfDir );
                float anisoDenom = ( tdh * tdh ) / ( 0.24 * 0.24 ) + ( bdh * bdh ) / ( 0.58 * 0.58 );
                float anisoSheen = exp( -anisoDenom * 0.55 ) * ndh;
                float deckSheen = ( 1.0 - wallBevelMask * 0.45 ) * anisoSheen * 0.046 * brushSpecMod;
                float rimDirFactor = max( dot( wallBevelDir, vec2( 0.7071, 0.7071 ) ), 0.0 );
                float bevelGlint = ( 0.038 * wallBevelMask + 0.036 * wallCrestMask ) * spec16 * brushSpecMod +
                  0.013 * wallCrestMask * rimDirFactor;
                reflectedLight.directDiffuse += directLight.color * titaniumTint * ( deckSheen + bevelGlint );
                reflectedLight.indirectDiffuse += titaniumTint * ( fres3 * 0.018 + anisoSheen * 0.008 ) * brushSpecMod;
              } else if ( wallIsSide > 0.5 ) {
                float gapSpecMask = 1.0 - wallPlinthGap * 0.85;
                float sideSpec = ( 0.016 + 0.026 * smoothstep( 0.44, 0.54, vLocalPos.y ) ) * spec16 * brushSpecMod * gapSpecMask;
                reflectedLight.directDiffuse += directLight.color * titaniumTint * sideSpec;
                reflectedLight.indirectDiffuse += titaniumTint * ( fres3 * 0.013 ) * brushSpecMod * gapSpecMask;
              }
            #endif
          }`,
        );
    } else if (kind === 'bevel') {
      frag = frag
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          {
            float r = length( vLocalPos.xz );
            float rFw = fwidth( r );
            float latheFade = 1.0 - smoothstep( 0.008, 0.026, rFw );
            float ringGrain = sin( r * 260.0 ) * 0.055 * latheFade;
            float rimLightness = 0.86 + 0.24 * smoothstep( -0.02, 0.02, vLocalPos.y );
            diffuseColor.rgb *= vec3( 0.90, 0.95, 1.05 ) * rimLightness * ( 1.0 + ringGrain );
          }`,
        )
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
          {
            #if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
              vec3 halfSum = directLight.direction + geometryViewDir;
              float halfLen = length( halfSum );
              vec3 halfDir = halfLen > 0.0001 ? halfSum / halfLen : geometryNormal;
              float ndh = max( dot( geometryNormal, halfDir ), 0.0 );
              float ndh2 = ndh * ndh;
              float ndh4 = ndh2 * ndh2;
              float ndh8 = ndh4 * ndh4;
              float spec16 = ndh8 * ndh8;
              float ndv = clamp( dot( geometryNormal, geometryViewDir ), 0.0, 1.0 );
              float fres = 1.0 - ndv;
              float fres3 = fres * fres * fres;
              vec3 titaniumTint = vec3( 0.78, 0.85, 0.96 );
              float metallicSpec = ( 0.055 * spec16 + 0.028 * ndh8 ) * smoothstep( -0.025, 0.020, vLocalPos.y );
              reflectedLight.directDiffuse += directLight.color * titaniumTint * metallicSpec;
              reflectedLight.indirectDiffuse += titaniumTint * ( fres3 * 0.028 );
            #endif
          }`,
        );
    } else if (kind === 'portalPit') {
      frag = frag.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 portalColor = diffuseColor.rgb;
          float depth = clamp( -vLocalPos.y / 1.60, 0.0, 1.0 );
          float isBottom = step( 0.992, depth );
          float portalDist = distance( vRevealCellXZ, uBallPos );
          float portalProx = ( 1.0 - smoothstep( 0.35, 2.80, portalDist ) ) * uBallActive;
          float portalLock = ( 1.0 - smoothstep( 0.25, 0.95, portalDist ) ) * uBallActive;

          vec3 base = mix( vec3( 0.028, 0.030, 0.038 ), vec3( 0.002, 0.002, 0.004 ), pow( max( depth, 0.0001 ), 0.65 ) );
          float rimGlow = exp( -depth * 7.5 ) * ( 0.42 + portalProx * 0.52 + portalLock * 0.48 );
          float ringPhase = fract( depth * 3.6 - uTime * 0.52 );
          float ringBand = smoothstep( 0.0, 0.07, ringPhase ) * ( 1.0 - smoothstep( 0.07, 0.22, ringPhase ) );
          float fastPhase = fract( depth * 5.2 - uTime * 1.35 );
          float fastBand = smoothstep( 0.0, 0.08, fastPhase ) * ( 1.0 - smoothstep( 0.08, 0.24, fastPhase ) );
          float ringFade = smoothstep( 0.02, 0.14, depth ) * pow( max( 1.0 - depth, 0.0001 ), 1.8 );
          float angle = atan( vLocalPos.z, vLocalPos.x );
          float swirl = 0.82 + 0.18 * sin( angle * 2.0 + depth * 5.0 - uTime * 2.0 );
          float ringSignal = ( ringBand * swirl + fastBand * portalProx * 0.72 ) * ringFade * ( 0.90 + portalProx * 0.65 );
          vec3 shaftCol = base + portalColor * ( rimGlow + ringSignal );
          diffuseColor.rgb = mix( shaftCol, vec3( 0.002, 0.002, 0.004 ), isBottom );
        }`,
      );
    } else if (kind === 'portalRing') {
      frag = frag.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float r = length( vLocalPos.xz );
          vec2 toBallVec = uBallPos - vRevealCellXZ;
          float toBallDist = length( toBallVec );
          float portalProx = ( 1.0 - smoothstep( 0.35, 2.80, toBallDist ) ) * uBallActive;
          float portalLock = ( 1.0 - smoothstep( 0.25, 0.95, toBallDist ) ) * uBallActive;

          vec2 localDir = r > 0.0001 ? vLocalPos.xz / r : vec2( 1.0, 0.0 );
          vec2 toBallDir = toBallDist > 0.0001 ? toBallVec / toBallDist : vec2( 1.0, 0.0 );
          float faceBall = smoothstep( 0.10, 0.98, dot( localDir, toBallDir ) ) * smoothstep( 0.18, 0.55, toBallDist );

          float core = smoothstep( 0.392, 0.404, r ) * ( 1.0 - smoothstep( 0.424, 0.440, r ) );
          float halo = smoothstep( 0.388, 0.410, r ) * ( 1.0 - smoothstep( 0.415, 0.478, r ) ) * mix( 0.42, 0.78, portalProx );
          float outerLine = smoothstep( 0.452, 0.458, r ) * ( 1.0 - smoothstep( 0.464, 0.472, r ) ) * mix( 0.55, 0.95, portalProx );
          float angle = atan( vLocalPos.z, vLocalPos.x );
          float idleWave = 0.88 + 0.16 * sin( angle * 2.0 - uTime * 1.8 );
          float activeWave = 0.90 + 0.22 * sin( angle * 4.0 - uTime * 5.2 );
          float wave = mix( idleWave, activeWave, portalProx );
          float shapeAlpha = clamp( core + halo + outerLine, 0.0, 1.0 );
          float portalBoost = ( 1.25 + core * 0.95 + portalProx * 0.55 + portalLock * 0.50 + faceBall * portalProx * 0.65 ) * wave;
          diffuseColor.rgb *= portalBoost;
          diffuseColor.a *= shapeAlpha;
        }`,
      );
    } else if (kind === 'trapPit') {
      frag = frag.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float depth = clamp( -vLocalPos.y / 1.40, 0.0, 1.0 );
          float isBottom = step( 0.992, depth );
          float trapDist = distance( vRevealCellXZ, uBallPos );
          float trapProx = ( 1.0 - smoothstep( 0.40, 2.60, trapDist ) ) * uBallActive;
          float trapDangerProx = ( 1.0 - smoothstep( 0.35, 1.30, trapDist ) ) * uBallActive;

          float rib = 0.84 + 0.16 * sin( depth * 42.0 );
          vec3 base = mix( vec3( 0.032, 0.034, 0.038 ), vec3( 0.003, 0.003, 0.004 ), pow( max( depth, 0.0001 ), 0.7 ) ) * rib;
          float glowPulse = 0.28 + 0.12 * sin( uTime * 6.0 );
          float danger = ( exp( -depth * 4.0 ) * glowPulse + smoothstep( 0.30, 0.95, depth ) * ( 1.0 - isBottom ) * 0.16 ) *
            uTrapProgress * ( 1.0 + 0.65 * trapProx + 0.55 * trapDangerProx );
          diffuseColor.rgb = mix( base + uOpenColor * danger, vec3( 0.003, 0.002, 0.002 ), isBottom );
        }`,
      );
    } else if (kind === 'trapDoor') {
      frag = frag
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          {
            float r = length( vLocalPos.xz );
            float edgeShade = 1.0 - 0.32 * smoothstep( 0.395, 0.440, r );
            float seam = 1.0 - 0.38 * exp( -pow( ( r - 0.315 ) / 0.011, 2.0 ) );
            float along = dot( vLocalPos.xz, vSlideDir );
            float across = abs( dot( vLocalPos.xz, vec2( -vSlideDir.y, vSlideDir.x ) ) );
            float chev = smoothstep( 0.018, 0.004, abs( ( along - 0.19 ) + across * 0.7 ) ) * step( across, 0.095 );
            float led = smoothstep( 0.105, 0.116, r ) * ( 1.0 - smoothstep( 0.136, 0.148, r ) );
            vec3 ledCol = mix( mix( uClosedColor, uWarnColor, uTrapWarning ), uOpenColor, uTrapProgress );
            diffuseColor.rgb *= edgeShade * seam * ( 1.0 - 0.40 * chev );
            diffuseColor.rgb = mix( diffuseColor.rgb, ledCol, led * 0.7 );
          }`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          {
            float trapDist = distance( vRevealCellXZ, uBallPos );
            float trapProx = ( 1.0 - smoothstep( 0.40, 2.60, trapDist ) ) * uBallActive;
            float hatchR = length( vLocalPos.xz );
            float hatchLed = smoothstep( 0.105, 0.116, hatchR ) * ( 1.0 - smoothstep( 0.136, 0.148, hatchR ) );
            vec3 hatchLedCol = mix( mix( uClosedColor, uWarnColor, uTrapWarning ), uOpenColor, uTrapProgress );
            float hatchPulse = 0.94 + 0.06 * sin( uTime * 5.0 );
            totalEmissiveRadiance += hatchLedCol * ( hatchLed * ( 1.15 + 0.75 * trapProx ) * hatchPulse * ( 1.0 - uTrapProgress ) );
          }`,
        );
    } else if (kind === 'trapRing') {
      frag = frag.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float r = length( vLocalPos.xz );
          vec2 toBallVec = uBallPos - vRevealCellXZ;
          float toBallDist = length( toBallVec );
          float trapProx = ( 1.0 - smoothstep( 0.40, 2.60, toBallDist ) ) * uBallActive;
          float trapDangerProx = ( 1.0 - smoothstep( 0.35, 1.30, toBallDist ) ) * uBallActive;
          vec2 localDir = r > 0.0001 ? vLocalPos.xz / r : vec2( 1.0, 0.0 );
          vec2 toBallDir = toBallDist > 0.0001 ? toBallVec / toBallDist : vec2( 1.0, 0.0 );
          float faceBall = smoothstep( 0.15, 0.98, dot( localDir, toBallDir ) ) * smoothstep( 0.18, 0.55, toBallDist );

          float angle = atan( vLocalPos.z, vLocalPos.x ) + uTrapAngle;
          float seg = fract( angle * ( 8.0 / 6.2831853 ) );
          float segMask = smoothstep( 0.04, 0.10, seg ) * ( 1.0 - smoothstep( 0.84, 0.90, seg ) );
          float innerR = mix( 0.450, 0.436, uTrapProgress );
          float outerR = mix( 0.478, 0.492, uTrapProgress );
          float radialMask = smoothstep( innerR - 0.007, innerR + 0.004, r ) * ( 1.0 - smoothstep( outerR - 0.004, outerR + 0.008, r ) );
          vec3 stateCol = mix( mix( uClosedColor, uWarnColor, uTrapWarning ), uOpenColor, uTrapProgress );
          float warnFlash = 1.0 + uTrapWarning * ( 1.0 - uTrapProgress ) * ( 0.35 * sin( uTime * 18.0 ) );
          float dangerWeight = max( uTrapWarning, uTrapProgress );
          float tensionFlicker = 1.0 + 0.16 * trapDangerProx * dangerWeight * sin( uTime * 16.0 );
          float boost = mix( 1.45, 2.05, max( uTrapWarning * 0.65, uTrapProgress ) ) * warnFlash *
            ( 1.0 + 0.35 * trapProx + 0.40 * trapDangerProx * dangerWeight + faceBall * trapProx * 0.55 ) *
            tensionFlicker;
          diffuseColor.rgb = stateCol * boost;
          diffuseColor.a *= segMask * radialMask;
        }`,
      );
    } else if (kind === 'blackHolePit') {
      frag = frag.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float depth = clamp( -vLocalPos.y / 2.60, 0.0, 1.0 );
          float pupilFade = 1.0 - smoothstep( 0.58, 0.76, depth );
          float angle = atan( vLocalPos.z, vLocalPos.x );
          float swirlDir = uBlackHoleDir < 0.0 ? -1.0 : 1.0;

          float spiralA = 0.5 + 0.5 * sin( angle * 3.0 + swirlDir * ( depth * 12.5 - uTime * 6.2 ) );
          float spiralB = 0.5 + 0.5 * sin( angle * 5.0 - swirlDir * ( depth * 16.0 - uTime * 4.5 ) );
          float wellRings = 0.5 + 0.5 * sin( depth * 22.0 - uTime * 9.0 );
          float ringLines = pow( max( wellRings, 0.0001 ), 4.0 );

          float lipGlow = 1.0 - smoothstep( 0.0, 0.22, depth );
          float igniteBoost = 1.0 + exp( -max( uBlackHoleAge, 0.0 ) * 11.0 ) * 1.55;
          float wallDecay = exp( -depth * 3.4 ) * pupilFade;

          vec3 backCol = mix( vec3( 0.32, 0.06, 1.05 ), vec3( 0.95, 0.16, 1.15 ), spiralB * 0.72 + spiralA * 0.28 );
          vec3 fwdCol = mix( vec3( 0.04, 0.28, 1.15 ), vec3( 0.08, 1.05, 1.35 ), spiralB * 0.72 + spiralA * 0.28 );
          vec3 horizonCol = uBlackHoleDir < 0.0 ? backCol : fwdCol;
          vec3 hotCore = uBlackHoleDir < 0.0 ? vec3( 3.4, 2.5, 4.2 ) : vec3( 2.4, 3.7, 4.3 );

          float ribbonEnergy = wallDecay * ( 0.38 + 0.92 * spiralA * spiralA + 0.45 * spiralB * spiralB + 0.65 * ringLines );
          vec3 col = horizonCol * ribbonEnergy + mix( horizonCol * 1.6, hotCore, 0.65 ) * ( lipGlow * lipGlow * igniteBoost * 0.95 );
          diffuseColor.rgb = col * pupilFade;
        }`,
      );
    } else if (kind === 'blackHoleRing') {
      frag = frag.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float r = length( vLocalPos.xz );
          float angle = atan( vLocalPos.z, vLocalPos.x );
          float swirlDir = uBlackHoleDir < 0.0 ? -1.0 : 1.0;
          float logR = log( max( r, 0.01 ) );

          float innerCut = smoothstep( 0.432, 0.452, r );
          float outerFade = 1.0 - smoothstep( 0.62, 1.65, r );

          // Primary photon sphere + orbiting relativistic Doppler beaming crescent
          float photonDist = abs( r - 0.456 );
          float photonCore = 1.0 - smoothstep( 0.0, 0.018, photonDist );
          float photonHalo = 1.0 - smoothstep( 0.0, 0.085, photonDist );
          float doppler = 0.72 + 0.42 * sin( angle - swirlDir * uTime * 4.4 );

          // Secondary warped Einstein-lensing arc ring
          float arcDist = abs( r - 0.57 );
          float arcProfile = 1.0 - smoothstep( 0.0, 0.032, arcDist );
          float arcBreak = smoothstep( 0.18, 0.82, 0.5 + 0.5 * sin( angle * 2.0 - swirlDir * uTime * 3.1 + logR * 3.0 ) );
          float einsteinArc = arcProfile * arcBreak * ( 0.65 + 0.35 * sin( angle * 4.0 + uTime * 5.2 ) );

          // Keplerian differentially-sheared accretion spiral arms + infalling plasma knots
          float shearA = 0.5 + 0.5 * sin( angle * 2.0 + swirlDir * ( logR * 13.5 - uTime * 7.4 ) );
          float shearB = 0.5 + 0.5 * sin( angle * 5.0 + swirlDir * ( logR * 22.0 - uTime * 5.2 ) );
          float knotField = max( 0.0, 0.5 + 0.5 * sin( angle * 3.0 + swirlDir * ( logR * 18.0 - uTime * 9.5 ) ) ) *
            max( 0.0, 0.5 + 0.5 * cos( angle * 7.0 - swirlDir * ( logR * 26.0 + uTime * 4.1 ) ) );
          float knots = knotField > 0.0001 ? pow( knotField, 7.0 ) : 0.0;

          float diskBand = smoothstep( 0.440, 0.505, r ) * outerFade;
          float diskGlow = diskBand * ( 0.16 + 0.68 * shearA * shearA + 0.42 * shearB * shearB + 1.85 * knots ) * doppler;

          // Opening ignition flare flash ring (t = 0..0.18s)
          float igniteAge = max( uBlackHoleAge, 0.0 );
          float igniteEnv = exp( -igniteAge * 10.0 );
          float flareR = 0.46 + clamp( igniteAge / 0.22, 0.0, 1.0 ) * 0.92;
          float flareRing = ( 1.0 - smoothstep( 0.0, 0.14, abs( r - flareR ) ) ) * igniteEnv * outerFade;

          vec3 backDeep = vec3( 0.32, 0.06, 1.05 );
          vec3 backHot = vec3( 0.95, 0.16, 1.15 );
          vec3 fwdDeep = vec3( 0.04, 0.28, 1.15 );
          vec3 fwdHot = vec3( 0.08, 1.05, 1.35 );
          vec3 deepCol = uBlackHoleDir < 0.0 ? backDeep : fwdDeep;
          vec3 hotCol = uBlackHoleDir < 0.0 ? backHot : fwdHot;
          vec3 photonCol = uBlackHoleDir < 0.0 ? vec3( 3.4, 2.5, 4.2 ) : vec3( 2.4, 3.7, 4.3 );

          vec3 diskCol = mix( deepCol, hotCol, clamp( shearB * 0.65 + knots * 0.85, 0.0, 1.0 ) );
          vec3 col =
            diskCol * ( diskGlow * 1.45 + einsteinArc * 1.65 ) +
            mix( hotCol, photonCol, 0.65 ) * ( photonHalo * doppler * 1.35 ) +
            photonCol * ( photonCore * doppler * ( 0.92 + igniteEnv * 0.55 ) ) +
            photonCol * ( flareRing * 0.92 );

          float alpha = clamp(
            ( photonCore * 1.0 + photonHalo * 0.85 + einsteinArc * 0.82 + diskGlow * 0.95 + flareRing * 0.90 ) * innerCut,
            0.0,
            1.0
          );

          diffuseColor.rgb = col;
          diffuseColor.a *= alpha;
        }`,
      );
    } else if (kind === 'label') {
      frag = frag.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float labelDist = distance( vRevealCellXZ, uBallPos );
          float labelProx = ( 1.0 - smoothstep( 0.30, 3.20, labelDist ) ) * uBallActive;
          float labelLock = ( 1.0 - smoothstep( 0.25, 0.95, labelDist ) ) * uBallActive;
          diffuseColor.rgb *= 1.65 + 0.75 * labelProx + 0.35 * labelLock;
        }`,
      );
    } else if (hdrBoost !== 1.0) {
      frag = frag.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb *= ${hdrBoost.toFixed(3)};`,
      );
    }

    const alphaExpr =
      kind === 'trapDoor'
        ? 'diffuseColor.a *= ( 1.0 - uTrapProgress ) * uSlotOpacity * slotRevealMask;'
        : 'diffuseColor.a *= uSlotOpacity * slotRevealMask;';

    const alwaysDiscard =
      kind === 'trapDoor' ||
      kind === 'portalRing' ||
      kind === 'trapRing' ||
      kind === 'blackHoleRing';
    const blackHoleCutoutGuard =
      kind === 'floor' || kind === 'bevel'
        ? 'if ( uBlackHoleRadius > 0.001 && distance( vRevealCellXZ + vLocalPos.xz, uBlackHolePos ) < uBlackHoleRadius ) discard;'
        : kind === 'trapDoor'
          ? 'if ( uBlackHoleRadius > 0.001 && distance( vRevealCellXZ + vLocalPos.xz + vSlideDir * uTrapProgress * 0.9, uBlackHolePos ) < uBlackHoleRadius ) discard;'
          : '';
    const discardGuard = alwaysDiscard
      ? 'if ( diffuseColor.a < 0.004 ) discard;'
      : 'if ( ( uRevealEnabled > 0.5 || uSlotOpacity < 0.999 ) && diffuseColor.a < 0.004 ) discard;';

    frag = frag.replace(
      '#include <opaque_fragment>',
      `{
        ${blackHoleCutoutGuard}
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
    { cacheKey: 'maze-slot-lambert-wall', kind: 'wall' },
  );

  const wallDepthMat = createWallDepthMaterial(uniforms);

  const floorMat = patchSlotMaterial(
    new THREE.MeshLambertMaterial({
      color: '#e8e8e8',
      transparent: false,
    }),
    uniforms,
    { cacheKey: 'maze-slot-lambert-floor', kind: 'floor' },
  );

  const bevelMat = patchSlotMaterial(
    new THREE.MeshLambertMaterial({
      color: '#2b2e34',
      transparent: false,
    }),
    uniforms,
    { cacheKey: 'maze-slot-lambert-bevel', kind: 'bevel' },
  );

  const portalPitMat = patchSlotMaterial(
    new THREE.MeshBasicMaterial({
      color: '#ffffff',
      toneMapped: false,
      transparent: false,
    }),
    uniforms,
    { cacheKey: 'maze-slot-basic-portal-pit', kind: 'portalPit' },
  );

  const trapPitMat = patchSlotMaterial(
    new THREE.MeshBasicMaterial({
      color: '#ffffff',
      toneMapped: false,
      transparent: false,
    }),
    uniforms,
    { cacheKey: 'maze-slot-basic-trap-pit', kind: 'trapPit' },
  );

  const trapDoorMat = patchSlotMaterial(
    new THREE.MeshLambertMaterial({
      color: '#dfe3e8',
      transparent: true,
    }),
    uniforms,
    { cacheKey: 'maze-slot-lambert-trap-door', kind: 'trapDoor' },
  );

  const portalRingMat = patchSlotMaterial(
    new THREE.MeshBasicMaterial({
      color: '#ffffff',
      toneMapped: false,
      transparent: true,
      depthWrite: false,
    }),
    uniforms,
    { cacheKey: 'maze-slot-basic-portal-ring', kind: 'portalRing' },
  );

  const trapRingMat = patchSlotMaterial(
    new THREE.MeshBasicMaterial({
      color: '#ffffff',
      toneMapped: false,
      transparent: true,
      depthWrite: false,
    }),
    uniforms,
    { cacheKey: 'maze-slot-basic-trap-ring', kind: 'trapRing' },
  );

  const blackHolePitMat = patchSlotMaterial(
    new THREE.MeshBasicMaterial({
      color: '#ffffff',
      toneMapped: false,
      transparent: false,
    }),
    uniforms,
    { cacheKey: 'maze-slot-basic-blackhole-pit', kind: 'blackHolePit' },
  );

  const blackHoleRingMat = patchSlotMaterial(
    new THREE.MeshBasicMaterial({
      color: '#ffffff',
      toneMapped: false,
      transparent: true,
      depthWrite: false,
    }),
    uniforms,
    { cacheKey: 'maze-slot-basic-blackhole-ring', kind: 'blackHoleRing' },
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
        kind: 'label',
        labelLocalXZ: localXZ,
      },
    );
    labelMats.push(mat);
  }

  return {
    wallMat,
    wallDepthMat,
    floorMat,
    bevelMat,
    portalPitMat,
    trapPitMat,
    trapDoorMat,
    portalRingMat,
    trapRingMat,
    blackHolePitMat,
    blackHoleRingMat,
    labelMats,
    labelLocalXZUniforms,
  };
}

export function disposeSlotMaterials(materials: SlotMaterials): void {
  materials.wallMat.dispose();
  materials.wallDepthMat.dispose();
  materials.floorMat.dispose();
  materials.bevelMat.dispose();
  materials.portalPitMat.dispose();
  materials.trapPitMat.dispose();
  materials.trapDoorMat.dispose();
  materials.portalRingMat.dispose();
  materials.trapRingMat.dispose();
  materials.blackHolePitMat.dispose();
  materials.blackHoleRingMat.dispose();
  for (const mat of materials.labelMats) {
    mat.dispose();
  }
}
