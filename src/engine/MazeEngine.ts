import * as THREE from 'three';
import type { HistoryDirection } from '../app/router';
import type { CompiledMaze } from '../maze/compiledMaze';
import type { MazeDescriptor } from '../maze/types';
import { mazeFromPath, resolveFailDestination, resolvePortalDestination } from '../maze/routing';
import { markDuration, updateRuntimeStats } from '../utils/perf';
import { AudioEngine, type ContinuousAudioState } from './AudioEngine';
import { createBallStudioEnv } from './ballStudioEnv';
import { BoardSlot, type RelayGuideTarget } from './BoardSlot';
import {
  BALL_RADIUS,
  BLACK_HOLE_CAMERA_FOV_PULL,
  BLACK_HOLE_MAX_CAPTURE_SECONDS,
  BLACK_HOLE_MAX_RADIUS,
  BOARD_RETURN_LERP_60,
  CAMERA_HEIGHT,
  DEFAULT_CAMERA_FOV,
  DESKTOP_BOARD_LERP_60,
  DROP_DISTANCE,
  FRAGILE_COLLAPSE_SECONDS,
  FRAGILE_REGEN_SECONDS,
  FRAGILE_RESPAWN_SECONDS,
  MAX_FRAME_DT,
  MOBILE_BOARD_LERP_60,
  NEXT_BOARD_LERP_60,
  RELAY_COLLECT_ANIM_SECONDS,
  SHADOW_HANDOFF_ACTIVE_OPACITY,
  SLOT_MAX_BUMPERS,
  SLOT_MAX_FRAGILE,
  SLOT_MAX_LASERS,
  SLOT_MAX_RELAYS,
  SLOT_MAX_TELEPORTERS,
  SLOT_MAX_TRAPS,
  TELEPORT_CAMERA_GLIDE_60,
  TELEPORT_COOLDOWN_SECONDS,
  TELEPORT_REARM_RADIUS,
  TRANSITION_CAMERA_HEIGHT_BOOST,
  TRANSITION_FOV_BOOST,
  expLerpFactor,
} from './constants';
import { HapticsController } from './haptics';
import {
  InputController,
  type InputTiltAndGravity,
  type MobileControlMode,
} from './InputController';
import { KNOWN_PORTAL_LABELS, LabelTextureCache } from './LabelTextureCache';
import { computeBlackHoleCenter, MazePhysics } from './physics';
import { PostFX } from './PostFX';
import { SharedGeometries } from './sharedGeometries';
import {
  computeActiveOpacity,
  computeBlackHoleRadius,
  computeNextOpacity,
  computeRevealRadius,
  stepFallVisualIntensity,
  type TransitionPhase,
} from './transition';
import {
  TRAP_CYCLE_S,
  computeTrapDoorProgress,
  computeTrapRingAngle,
  computeTrapRingPulse,
  computeTrapWarning,
  updateTrapPhysicsOpen,
} from './trapTiming';
import {
  LASER_CYCLE_S,
  computeLaserActive,
  computeLaserPulse,
  computeLaserWarning,
  isLaserPhysicsActive,
} from './laserTiming';

export interface MazeEngineOptions {
  canvas: HTMLCanvasElement;
  initialDescriptor: MazeDescriptor;
  isMobile: boolean;
  initialReady: boolean;
  onNavigate: (path: string, fromPath: string, reason?: 'portal' | 'fail') => void;
  onKeyProgress?: (collected: number, total: number, justCollected: boolean) => void;
  getNextEndlessTier?: () => number;
  onRunTimerTick?: (elapsedMs: number) => void;
  onMobileModeChange?: (mode: MobileControlMode) => void;
}

const FOV_APPLY_EPSILON = 0.02;

export class MazeEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly dirLight: THREE.DirectionalLight;
  private readonly geometries = new SharedGeometries();
  private readonly labelCache = new LabelTextureCache();
  private readonly postFx: PostFX;
  private readonly input: InputController;
  private readonly haptics: HapticsController;
  private readonly audio = new AudioEngine();
  private readonly audioState: ContinuousAudioState = {
    speed: 0,
    grounded: false,
    onCryo: false,
    onBoost: false,
    fallIntensity: 0,
    active: false,
  };
  private readonly physics = new MazePhysics();

  private readonly ballMesh: THREE.Mesh;
  private readonly ballMaterial: THREE.MeshStandardMaterial;
  private readonly ballEnvRenderTarget: THREE.WebGLRenderTarget;

  private activeSlot: BoardSlot;
  private nextSlot: BoardSlot;

  private activeDescriptor: MazeDescriptor;
  private nextDescriptor: MazeDescriptor | null = null;
  private transitionPhase: TransitionPhase = 'idle';
  private nextOffsetX = 0;
  private nextOffsetZ = 0;
  private transitionTargetX = 0;
  private transitionTargetZ = 0;
  private transitionTargetY = -DROP_DISTANCE + BALL_RADIUS;
  private nextRevealCenterX = 0;
  private nextRevealCenterZ = 0;
  private fallStartY: number | null = null;
  private fallVisualIntensity = 0;
  private blackHoleX = 0;
  private blackHoleZ = 0;
  private blackHoleElapsed = 0;
  private blackHoleDir = -1;
  private activeBlackHole = false;
  private lastAppliedFov = DEFAULT_CAMERA_FOV;

  private isReady: boolean;
  private readonly isMobile: boolean;
  private readonly onNavigate: (path: string, fromPath: string, reason?: 'portal' | 'fail') => void;
  private readonly onKeyProgress?: (collected: number, total: number, justCollected: boolean) => void;
  private readonly getNextEndlessTier?: () => number;
  private readonly onRunTimerTick?: (elapsedMs: number) => void;

  private rafId = 0;
  private disposed = false;
  private lastFrameTimeMs = 0;
  private elapsedTime = 0;
  private transitionStartMs = 0;
  private shadowFocusLowerBoard = false;

  private readonly activeTrapStates = new Float32Array(SLOT_MAX_TRAPS * 4);
  private readonly nextTrapStates = new Float32Array(SLOT_MAX_TRAPS * 4);
  private readonly activeTrapProgress = new Float32Array(SLOT_MAX_TRAPS);
  private readonly activeTrapOpen = new Uint8Array(SLOT_MAX_TRAPS);
  private readonly activeRelayCollected = new Uint8Array(SLOT_MAX_RELAYS);
  private readonly activeRelayVisual = new Float32Array(SLOT_MAX_RELAYS);
  private readonly activeOrbActive = new Uint8Array(SLOT_MAX_RELAYS);
  private readonly activeOrbIsFinal = new Uint8Array(SLOT_MAX_RELAYS);
  private readonly activeOrbProgress = new Float32Array(SLOT_MAX_RELAYS);
  private readonly activeOrbDuration = new Float32Array(SLOT_MAX_RELAYS);
  private readonly activeOrbStartX = new Float32Array(SLOT_MAX_RELAYS);
  private readonly activeOrbStartZ = new Float32Array(SLOT_MAX_RELAYS);
  private readonly activeOrbCtrlX = new Float32Array(SLOT_MAX_RELAYS);
  private readonly activeOrbCtrlZ = new Float32Array(SLOT_MAX_RELAYS);
  private readonly activeOrbEndX = new Float32Array(SLOT_MAX_RELAYS);
  private readonly activeOrbEndZ = new Float32Array(SLOT_MAX_RELAYS);
  private readonly activeOrbPosDirScratch = new Float32Array(SLOT_MAX_RELAYS * 4);
  private readonly activeOrbStateScratch = new Float32Array(SLOT_MAX_RELAYS * 4);
  private readonly activeFragileTimer = new Float32Array(SLOT_MAX_FRAGILE);
  private readonly activeFragilePhase = new Uint8Array(SLOT_MAX_FRAGILE);
  private readonly activeFragileCollapsed = new Uint8Array(SLOT_MAX_FRAGILE);
  private readonly activeFragileVisual = new Float32Array(SLOT_MAX_FRAGILE * 2);
  private readonly activeBumperHits = new Float32Array(SLOT_MAX_BUMPERS);
  private readonly activeLaserStates = new Float32Array(SLOT_MAX_LASERS * 3);
  private readonly nextLaserStates = new Float32Array(SLOT_MAX_LASERS * 3);
  private readonly activeLaserActive = new Uint8Array(SLOT_MAX_LASERS);
  private readonly activeTeleportStates = new Float32Array(SLOT_MAX_TELEPORTERS * 2);
  private activeTeleportCooldown = 0;
  private activeTeleportBlockedIdx = -1;
  private cameraGlideOffsetX = 0;
  private cameraGlideOffsetZ = 0;
  private levelElapsedMs = 0;
  private lastEmittedTimerTenths = -1;
  private activePortalUnlocked = true;
  private activePortalUnlockAnim = 1;
  private activeRelaysCollectedCount = 0;
  private readonly relayGuideScratch: RelayGuideTarget[] = Array.from({ length: 4 }, () => ({
    x: 0,
    z: 0,
    active: false,
  }));

  private statsFrames = 0;
  private statsElapsedMs = 0;
  private statsPhysicsMs = 0;

  private readonly inputSample: InputTiltAndGravity = {
    gx: 0,
    gy: -30,
    gz: 0,
    tiltX: 0,
    tiltZ: 0,
  };
  private readonly interpPos = { x: 0, y: 0.5, z: 0 };
  private readonly interpQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly ballWorldPos = new THREE.Vector3();
  private readonly blackHoleWorldPos = new THREE.Vector3();

  private readonly onResizeBound: () => void;
  private readonly onVisibilityBound: () => void;

  constructor(options: MazeEngineOptions) {
    this.canvas = options.canvas;
    this.isMobile = options.isMobile;
    this.isReady = options.initialReady;
    this.onNavigate = options.onNavigate;
    this.onKeyProgress = options.onKeyProgress;
    this.getNextEndlessTier = options.getNextEndlessTier;
    this.onRunTimerTick = options.onRunTimerTick;
    this.activeDescriptor = options.initialDescriptor;

    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.25 : 1.5);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);

    this.scene.background = new THREE.Color('#1a1a1a');

    this.camera = new THREE.PerspectiveCamera(DEFAULT_CAMERA_FOV, width / height, 0.1, 150);
    this.camera.up.set(0, 0, -1);
    this.camera.position.set(0, CAMERA_HEIGHT, 0);

    const ambientLight = new THREE.AmbientLight(0xffffff, 0.98);
    this.dirLight = new THREE.DirectionalLight(0xffffff, 1.45);
    this.dirLight.position.set(15, 25, 15);
    this.dirLight.castShadow = true;
    const shadowRes = this.isMobile ? 1024 : 2048;
    this.dirLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.dirLight.shadow.radius = 1;
    this.dirLight.shadow.camera.left = -12;
    this.dirLight.shadow.camera.right = 12;
    this.dirLight.shadow.camera.top = 12;
    this.dirLight.shadow.camera.bottom = -12;
    this.dirLight.shadow.camera.near = 5;
    this.dirLight.shadow.camera.far = 65;
    this.dirLight.shadow.bias = -0.00005;
    this.dirLight.shadow.normalBias = this.isMobile ? 0.035 : 0.025;

    this.scene.add(ambientLight, this.dirLight, this.dirLight.target);

    this.ballEnvRenderTarget = createBallStudioEnv(this.renderer);
    this.ballMaterial = new THREE.MeshStandardMaterial({
      color: '#cfd6e0',
      metalness: 0.93,
      roughness: 0.14,
      envMap: this.ballEnvRenderTarget.texture,
      envMapIntensity: 1.0,
    });
    this.ballMaterial.customProgramCacheKey = () => 'maze-chrome-ball';
    this.ballMaterial.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vBallLocalDir;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vBallLocalDir = normalize( position );`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vBallLocalDir;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec3 ballDir = normalize( vBallLocalDir );
          float minAxis = min( abs( ballDir.x ), min( abs( ballDir.y ), abs( ballDir.z ) ) );
          float grooveFw = clamp( fwidth( minAxis ) * 0.85, 0.008, 0.018 );
          float ballGroove = 1.0 - smoothstep( 0.011, 0.011 + grooveFw, minAxis );
          diffuseColor.rgb *= mix( 1.0, 0.65, ballGroove );`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float microGrain =
            sin( ballDir.x * 48.0 + ballDir.y * 48.0 + ballDir.z * 48.0 ) * 0.012 +
            sin( ballDir.x * 110.0 - ballDir.z * 95.0 ) * 0.008;
          roughnessFactor = clamp( mix( roughnessFactor + microGrain, 0.45, ballGroove ), 0.08, 0.85 );`,
        )
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
          float grooveCavity = mix( 1.0, 0.58, ballGroove );
          reflectedLight.indirectSpecular *= grooveCavity;
          reflectedLight.directSpecular *= mix( 1.0, 0.65, ballGroove );
          reflectedLight.indirectDiffuse *= grooveCavity;
          reflectedLight.directDiffuse *= grooveCavity;`,
        );
    };
    this.ballMesh = new THREE.Mesh(this.geometries.ballSphere, this.ballMaterial);
    this.ballMesh.castShadow = true;
    this.ballMesh.receiveShadow = true;
    this.ballMesh.visible = this.isReady;

    const maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.activeSlot = new BoardSlot(this.geometries, this.labelCache, maxAnisotropy);
    this.nextSlot = new BoardSlot(this.geometries, this.labelCache, maxAnisotropy);
    this.scene.add(this.activeSlot.group, this.nextSlot.group);

    this.postFx = new PostFX(this.renderer, width, height, dpr);
    this.input = new InputController(this.isMobile, {
      onMobileModeChange: options.onMobileModeChange,
    });
    this.haptics = new HapticsController({ enabled: this.isMobile });

    this.runStartupWarmup();
    this.mountInitialMaze(this.activeDescriptor);

    if (this.isMobile && this.isReady) {
      this.input.attachMobileMotion();
    }

    this.onResizeBound = () => this.handleResize();
    this.onVisibilityBound = () => {
      if (document.visibilityState === 'visible') {
        this.lastFrameTimeMs = performance.now();
        if (this.rafId !== 0) {
          this.audio.setPaused(false);
        }
      } else {
        this.audio.setPaused(true);
      }
    };
    window.addEventListener('resize', this.onResizeBound, { passive: true });
    document.addEventListener('visibilitychange', this.onVisibilityBound);

    this.lastFrameTimeMs = performance.now();
    this.rafId = window.requestAnimationFrame(this.frameLoop);
  }

  private runStartupWarmup(): void {
    const start = performance.now();

    const maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.labelCache.prewarm(KNOWN_PORTAL_LABELS, maxAnisotropy, (tex) => {
      this.renderer.initTexture(tex);
    });

    this.activeSlot.group.add(this.ballMesh);
    this.activeSlot.populateWarmupData();
    this.nextSlot.populateWarmupData();
    this.ballMesh.visible = true;
    this.ballMesh.position.set(0, BALL_RADIUS, 0);

    this.camera.position.set(0, CAMERA_HEIGHT, 0);
    this.camera.lookAt(0, 0, 0);
    this.dirLight.position.set(15, 25, 15);
    this.dirLight.target.position.set(0, 0, 0);
    this.dirLight.target.updateMatrixWorld();

    // Execute real offscreen + composite draw passes so Three.js runs onFirstUse()
    // (shader linking + programInfoLog) before frame 1 for both opaque and transparent states.
    this.activeSlot.setOpacityAndReveal(1.0, false);
    this.nextSlot.setOpacityAndReveal(1.0, false);
    this.activeSlot.setBallKinematics(0, 0, 1.0, 1.0);
    this.activeSlot.seedTrailWarmup();
    this.activeSlot.triggerImpact(0, 0, 0.6);
    this.nextSlot.setBallKinematics(0, 0, 0.0, 0.0);
    this.postFx.render(this.scene, this.camera, 0.0, 0.0);

    this.activeSlot.setOpacityAndReveal(0.5, true, 0, 0, 5);
    this.nextSlot.setOpacityAndReveal(0.5, true, 0, 0, 5);
    this.postFx.render(this.scene, this.camera, 0.5, 0.1, 0.5, 0.5, 0.5, -1);

    this.ballMesh.visible = this.isReady;
    this.activeSlot.clearImpact();
    this.nextSlot.clearImpact();
    this.activeSlot.clearTrail();
    this.nextSlot.clearTrail();
    this.activeSlot.clearBlackHole();
    this.nextSlot.clearBlackHole();
    this.activeSlot.clearRelayOrbs();
    this.nextSlot.clearRelayOrbs();
    this.activeSlot.clearKeyPickupPulse();
    this.nextSlot.clearKeyPickupPulse();
    this.activeSlot.setOpacityAndReveal(1.0, false);
    this.nextSlot.setOpacityAndReveal(1.0, false);
    this.nextSlot.hide();
    this.renderer.debug.checkShaderErrors = false;

    const compileMs = performance.now() - start;
    updateRuntimeStats({ lastCompileMs: compileMs });
    markDuration('engine.startupWarmup', compileMs);
  }

  private evaluateTrapStates(
    compiled: CompiledMaze,
    statesOut: Float32Array,
    progressOut?: Float32Array,
    openOut?: Uint8Array,
  ): void {
    const count = Math.min(compiled.traps.length, SLOT_MAX_TRAPS);
    for (let i = 0; i < count; i++) {
      const trap = compiled.traps[i];
      const localT =
        trap.phase > 0
          ? this.elapsedTime + TRAP_CYCLE_S + trap.phase * TRAP_CYCLE_S
          : this.elapsedTime;
      const progress = computeTrapDoorProgress(localT);
      const warning = computeTrapWarning(localT);
      const pulse = computeTrapRingPulse(localT);
      const angle = computeTrapRingAngle(localT);
      if (progressOut && openOut) {
        progressOut[i] = progress;
        openOut[i] = updateTrapPhysicsOpen(progress, openOut[i] !== 0) ? 1 : 0;
      }
      const base = i * 4;
      statesOut[base] = progress;
      statesOut[base + 1] = warning;
      statesOut[base + 2] = pulse;
      statesOut[base + 3] = angle;
    }
  }

  private evaluateLaserStates(
    compiled: CompiledMaze,
    statesOut: Float32Array,
    activeOut?: Uint8Array,
  ): void {
    const count = Math.min(compiled.lasers.length, SLOT_MAX_LASERS);
    for (let i = 0; i < count; i++) {
      const laser = compiled.lasers[i];
      const localT =
        laser.phase > 0
          ? this.elapsedTime + LASER_CYCLE_S + laser.phase * LASER_CYCLE_S
          : this.elapsedTime;
      const activeLevel = computeLaserActive(localT);
      const warning = computeLaserWarning(localT);
      const pulse = computeLaserPulse(localT);
      if (activeOut) {
        activeOut[i] = isLaserPhysicsActive(activeLevel) ? 1 : 0;
      }
      const base = i * 3;
      statesOut[base] = activeLevel;
      statesOut[base + 1] = warning;
      statesOut[base + 2] = pulse;
    }
  }

  private findNextPortal(compiled: CompiledMaze) {
    return (
      compiled.portals.find((p) => p.destination === 'endless') ??
      compiled.portals.find((p) => p.locked) ??
      null
    );
  }

  private uploadRelayStates(compiled: CompiledMaze): void {
    const relayCount = Math.min(compiled.relays.length, SLOT_MAX_RELAYS);
    for (let i = 0; i < 4; i++) {
      const target = this.relayGuideScratch[i];
      if (i < relayCount) {
        target.x = compiled.relays[i].x;
        target.z = compiled.relays[i].z;
        target.active = this.activeRelayCollected[i] === 0;
      } else {
        target.x = 0;
        target.z = 0;
        target.active = false;
      }
    }
    const nextPortal = this.findNextPortal(compiled);
    this.activeSlot.updateRelayStates(
      relayCount,
      this.activeRelayVisual,
      this.relayGuideScratch,
      nextPortal ? nextPortal.x : 0,
      nextPortal ? nextPortal.z : 0,
      nextPortal !== null,
      this.activePortalUnlocked,
      this.activeRelaysCollectedCount,
      relayCount,
      this.activePortalUnlockAnim,
    );
  }

  private resetActiveMechanics(compiled: CompiledMaze): void {
    this.activeTrapOpen.fill(0);
    this.activeTrapProgress.fill(0);
    this.activeRelayCollected.fill(0);
    this.activeRelayVisual.fill(0);
    this.activeOrbActive.fill(0);
    this.activeOrbIsFinal.fill(0);
    this.activeOrbProgress.fill(0);
    this.activeFragileTimer.fill(0);
    this.activeFragilePhase.fill(0);
    this.activeFragileCollapsed.fill(0);
    this.activeFragileVisual.fill(0);
    this.activeBumperHits.fill(0);
    this.activeLaserActive.fill(0);
    this.activeTeleportStates.fill(0);
    this.activeTeleportCooldown = 0;
    this.activeTeleportBlockedIdx = -1;
    this.cameraGlideOffsetX = 0;
    this.cameraGlideOffsetZ = 0;
    this.levelElapsedMs = 0;
    this.lastEmittedTimerTenths = -1;
    this.activeRelaysCollectedCount = 0;
    this.activeSlot.clearRelayOrbs();
    this.activeSlot.clearKeyPickupPulse();

    const hasLockedPortal = compiled.portals.some((p) => p.locked);
    this.activePortalUnlocked = compiled.relays.length === 0 || !hasLockedPortal;
    this.activePortalUnlockAnim = this.activePortalUnlocked ? 1 : 0;

    this.evaluateTrapStates(
      compiled,
      this.activeTrapStates,
      this.activeTrapProgress,
      this.activeTrapOpen,
    );
    this.evaluateLaserStates(compiled, this.activeLaserStates, this.activeLaserActive);
    this.activeSlot.updateTrapStates(compiled.traps.length, this.activeTrapStates);
    this.activeSlot.updateLaserStates(compiled.lasers.length, this.activeLaserStates);
    this.activeSlot.updateTeleportStates(compiled.teleporters.length, this.activeTeleportStates);
    this.uploadRelayStates(compiled);
    this.activeSlot.updateFragileStates(compiled.fragiles.length, this.activeFragileVisual);
    this.activeSlot.updateBumperHits(compiled.bumpers.length, this.activeBumperHits);
    this.onKeyProgress?.(0, Math.min(compiled.relays.length, SLOT_MAX_RELAYS), false);
  }

  private mountInitialMaze(descriptor: MazeDescriptor): void {
    this.activeDescriptor = descriptor;
    this.activeSlot.loadMaze(descriptor.compiled);
    this.activeSlot.group.position.set(0, 0, 0);
    this.activeSlot.group.rotation.set(0, 0, 0);
    this.activeSlot.setOpacityAndReveal(1.0, false);
    this.activeSlot.setCastsStaticShadows(true);
    this.activeSlot.group.add(this.ballMesh);
    this.resetActiveMechanics(descriptor.compiled);

    const [sx, sy, sz] = descriptor.startPosition;
    this.physics.resetAt(sx, sy, sz);
    this.ballMesh.position.set(sx, sy, sz);
    this.ballMesh.quaternion.set(0, 0, 0, 1);
    this.activeSlot.clearImpact();
    this.nextSlot.clearImpact();
    this.activeSlot.clearTrail();
    this.nextSlot.clearTrail();
    this.activeSlot.clearBlackHole();
    this.nextSlot.clearBlackHole();
    this.nextSlot.clearRelayOrbs();
    this.nextSlot.clearKeyPickupPulse();
    const readyFactor = this.isReady ? 1.0 : 0.0;
    this.activeSlot.setBallKinematics(sx, sz, readyFactor, readyFactor);
    this.nextSlot.setBallKinematics(0, 0, 0, 0);

    this.nextSlot.hide();
    this.nextSlot.setOpacityAndReveal(1.0, false);
    this.nextSlot.setCastsStaticShadows(false);
    this.ballMesh.visible = this.isReady;
    this.nextDescriptor = null;
    this.transitionPhase = 'idle';
    this.fallStartY = null;
    this.fallVisualIntensity = 0;
    this.blackHoleElapsed = 0;
    this.activeBlackHole = false;
    this.transitionStartMs = 0;
    this.shadowFocusLowerBoard = false;
    this.dirLight.shadow.intensity = 1.0;

    this.activeSlot.group.updateMatrixWorld(true);
    this.syncCameraAndLight();
  }

  async setReady(): Promise<void> {
    if (this.isReady) return;
    this.audio.unlock();
    await this.input.requestMobilePermission();
    this.isReady = true;
    this.ballMesh.visible = true;
    this.activeSlot.triggerImpact(this.physics.x, this.physics.z, 0.72);
    this.haptics.enter();
    this.audio.playEnter();
  }

  unlockAudio(): void {
    this.audio.unlock();
  }

  isAudioMuted(): boolean {
    return this.audio.isMuted();
  }

  setAudioMuted(muted: boolean): void {
    this.audio.setMuted(muted);
  }

  toggleAudioMuted(): boolean {
    return this.audio.toggleMuted();
  }

  getMobileControlMode(): MobileControlMode {
    return this.input.getMobileControlMode();
  }

  setMobileJoystick(nx: number, ny: number): void {
    this.input.setMobileJoystick(nx, ny);
  }

  navigateToPath(target: string | MazeDescriptor): void {
    const descriptor = typeof target === 'string' ? mazeFromPath(target) : target;
    if (descriptor.path === this.activeDescriptor.path && this.transitionPhase === 'idle') return;
    this.input.resetDesktopInput();
    this.mountInitialMaze(descriptor);
  }

  navigateFromHistory(
    target: string | MazeDescriptor,
    direction: HistoryDirection = 'back',
  ): void {
    const descriptor = typeof target === 'string' ? mazeFromPath(target) : target;

    if (!this.isReady) {
      this.navigateToPath(descriptor);
      return;
    }

    if (this.transitionPhase === 'idle') {
      if (descriptor.path === this.activeDescriptor.path) return;
      this.startBlackHoleTransition(descriptor, direction);
    } else if (this.transitionPhase === 'blackhole') {
      this.blackHoleDir = direction === 'forward' ? 1 : -1;
      this.retargetIncomingMaze(descriptor, this.blackHoleX, this.blackHoleZ, false);
    } else {
      this.retargetIncomingMaze(descriptor, this.transitionTargetX, this.transitionTargetZ, true);
    }
  }

  private retargetIncomingMaze(
    destination: MazeDescriptor,
    anchorX: number,
    anchorZ: number,
    revealNow: boolean,
  ): void {
    const offsetX = anchorX - destination.compiled.startX;
    const offsetZ = anchorZ - destination.compiled.startZ;

    this.nextDescriptor = destination;
    this.nextOffsetX = offsetX;
    this.nextOffsetZ = offsetZ;
    this.nextRevealCenterX = destination.compiled.startX;
    this.nextRevealCenterZ = destination.compiled.startZ;

    this.nextSlot.loadMaze(destination.compiled);
    this.evaluateTrapStates(destination.compiled, this.nextTrapStates);
    this.evaluateLaserStates(destination.compiled, this.nextLaserStates);
    this.nextSlot.updateTrapStates(destination.compiled.traps.length, this.nextTrapStates);
    this.nextSlot.updateLaserStates(destination.compiled.lasers.length, this.nextLaserStates);
    this.nextSlot.group.position.set(offsetX, -DROP_DISTANCE, offsetZ);
    this.nextSlot.group.rotation.copy(this.activeSlot.group.rotation);
    this.nextSlot.clearImpact();
    this.nextSlot.clearTrail();
    this.nextSlot.clearBlackHole();

    if (revealNow) {
      const nextOpacity = computeNextOpacity(this.physics.y, this.transitionTargetY);
      this.nextSlot.setOpacityAndReveal(
        nextOpacity,
        true,
        this.nextRevealCenterX,
        this.nextRevealCenterZ,
        computeRevealRadius(nextOpacity),
      );
      this.nextSlot.setCastsStaticShadows(this.shadowFocusLowerBoard);
      this.nextSlot.group.visible = true;
    } else {
      this.nextSlot.setOpacityAndReveal(1.0, false);
      this.nextSlot.setCastsStaticShadows(false);
      this.nextSlot.hide();
    }
  }

  private startBlackHoleTransition(
    destination: MazeDescriptor,
    direction: HistoryDirection,
  ): void {
    this.input.resetDesktopInput();
    const [bhX, bhZ] = computeBlackHoleCenter(
      this.activeDescriptor.compiled,
      this.physics.x,
      this.physics.z,
    );
    this.blackHoleX = bhX;
    this.blackHoleZ = bhZ;
    this.blackHoleElapsed = 0;
    this.blackHoleDir = direction === 'forward' ? 1 : -1;
    this.activeBlackHole = true;
    this.physics.triggered = true;

    this.retargetIncomingMaze(destination, bhX, bhZ, false);
    this.activeSlot.setBlackHole(bhX, bhZ, 0.02, this.blackHoleDir, 0);
    this.activeSlot.triggerImpact(bhX, bhZ, 0.82);

    this.shadowFocusLowerBoard = false;
    this.transitionPhase = 'blackhole';
    this.transitionStartMs = performance.now();
    this.haptics.blackHole();
    this.audio.playBlackHole(direction);
  }

  pause(): void {
    if (this.rafId !== 0) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.input.resetDesktopInput();
    this.input.resetMobileJoystick();
    this.haptics.cancel();
    this.audio.setPaused(true);
  }

  resume(): void {
    if (this.disposed || this.rafId !== 0) return;
    this.handleResize();
    this.lastFrameTimeMs = performance.now();
    this.audio.setPaused(false);
    this.rafId = window.requestAnimationFrame(this.frameLoop);
  }

  private startTransition(
    destination: MazeDescriptor,
    entryX: number,
    entryY: number,
    entryZ: number,
    reason: 'portal' | 'fail' = 'portal',
  ): void {
    if (this.transitionPhase !== 'idle') return;
    const setupStart = performance.now();
    const prevPath = this.activeDescriptor.path;

    const offsetX = entryX - destination.compiled.startX;
    const offsetZ = entryZ - destination.compiled.startZ;

    this.nextDescriptor = destination;
    this.nextOffsetX = offsetX;
    this.nextOffsetZ = offsetZ;
    this.transitionTargetX = entryX;
    this.transitionTargetZ = entryZ;
    this.transitionTargetY = -DROP_DISTANCE + BALL_RADIUS;
    this.nextRevealCenterX = destination.compiled.startX;
    this.nextRevealCenterZ = destination.compiled.startZ;
    this.fallStartY = entryY;

    this.nextSlot.loadMaze(destination.compiled);
    this.evaluateTrapStates(destination.compiled, this.nextTrapStates);
    this.evaluateLaserStates(destination.compiled, this.nextLaserStates);
    this.nextSlot.updateTrapStates(destination.compiled.traps.length, this.nextTrapStates);
    this.nextSlot.updateLaserStates(destination.compiled.lasers.length, this.nextLaserStates);
    this.nextSlot.group.position.set(offsetX, -DROP_DISTANCE, offsetZ);
    this.nextSlot.group.rotation.copy(this.activeSlot.group.rotation);
    this.nextSlot.setOpacityAndReveal(
      0,
      true,
      this.nextRevealCenterX,
      this.nextRevealCenterZ,
      computeRevealRadius(0),
    );
    this.nextSlot.setCastsStaticShadows(false);

    this.shadowFocusLowerBoard = false;
    this.activeBlackHole = false;
    this.transitionPhase = 'falling';
    this.transitionStartMs = setupStart;
    this.onNavigate(destination.path, prevPath, reason);

    const setupMs = performance.now() - setupStart;
    updateRuntimeStats({ lastTransitionSetupMs: setupMs });
    markDuration('transition.setup', setupMs);
  }

  private completeTransition(): void {
    if (!this.nextDescriptor) return;
    const swapStart = performance.now();

    // Zero-allocation ping-pong pointer swap between Slot A and Slot B
    const oldSlot = this.activeSlot;
    const newActiveSlot = this.nextSlot;
    this.activeSlot = newActiveSlot;
    this.nextSlot = oldSlot;

    oldSlot.hide();
    oldSlot.setOpacityAndReveal(1.0, false);

    newActiveSlot.group.position.set(0, 0, 0);
    newActiveSlot.group.rotation.set(0, 0, 0);
    newActiveSlot.setOpacityAndReveal(1.0, false);
    newActiveSlot.setCastsStaticShadows(true);
    newActiveSlot.group.add(this.ballMesh);

    this.physics.shiftPosition(-this.nextOffsetX, DROP_DISTANCE, -this.nextOffsetZ);
    this.ballMesh.position.set(this.physics.x, this.physics.y, this.physics.z);
    oldSlot.clearImpact();
    oldSlot.clearTrail();
    oldSlot.clearBlackHole();
    oldSlot.clearRelayOrbs();
    oldSlot.clearKeyPickupPulse();
    newActiveSlot.clearTrail();
    newActiveSlot.clearBlackHole();
    newActiveSlot.clearRelayOrbs();
    newActiveSlot.clearKeyPickupPulse();
    newActiveSlot.triggerImpact(this.physics.x, this.physics.z, 1.0);
    this.haptics.land();
    this.audio.playLand();

    this.activeDescriptor = this.nextDescriptor;
    this.nextDescriptor = null;
    this.resetActiveMechanics(this.activeDescriptor.compiled);
    this.transitionPhase = 'idle';
    this.fallStartY = null;
    this.blackHoleElapsed = 0;
    this.activeBlackHole = false;
    this.shadowFocusLowerBoard = false;
    this.dirLight.shadow.intensity = 1.0;

    const swapMs = performance.now() - swapStart;
    updateRuntimeStats({ lastTransitionSwapMs: swapMs });
    markDuration('transition.swap', swapMs);
    if (this.transitionStartMs > 0) {
      markDuration('transition.totalDropDuration', performance.now() - this.transitionStartMs);
      this.transitionStartMs = 0;
    }
  }

  private readonly frameLoop = (nowMs: number): void => {
    if (this.disposed) return;

    const rawDt = (nowMs - this.lastFrameTimeMs) * 0.001;
    this.lastFrameTimeMs = nowMs;
    const dt = rawDt < 0 ? 0 : rawDt > MAX_FRAME_DT ? MAX_FRAME_DT : rawDt;

    this.elapsedTime += dt;

    const activeCompiled = this.activeDescriptor.compiled;
    this.evaluateTrapStates(
      activeCompiled,
      this.activeTrapStates,
      this.activeTrapProgress,
      this.activeTrapOpen,
    );
    this.evaluateLaserStates(activeCompiled, this.activeLaserStates, this.activeLaserActive);
    this.activeSlot.setTimeUniform(this.elapsedTime);
    this.activeSlot.updateTrapStates(activeCompiled.traps.length, this.activeTrapStates);
    this.activeSlot.updateLaserStates(activeCompiled.lasers.length, this.activeLaserStates);
    this.activeSlot.stepImpact(dt);
    this.activeSlot.stepKeyPickupPulse(dt);
    if (this.nextDescriptor) {
      this.evaluateTrapStates(this.nextDescriptor.compiled, this.nextTrapStates);
      this.evaluateLaserStates(this.nextDescriptor.compiled, this.nextLaserStates);
      this.nextSlot.setTimeUniform(this.elapsedTime);
      this.nextSlot.updateTrapStates(
        this.nextDescriptor.compiled.traps.length,
        this.nextTrapStates,
      );
      this.nextSlot.updateLaserStates(
        this.nextDescriptor.compiled.lasers.length,
        this.nextLaserStates,
      );
      this.nextSlot.stepImpact(dt);
      this.nextSlot.stepKeyPickupPulse(dt);
    }

    let bhRadius = 0;
    if (this.transitionPhase === 'blackhole') {
      this.blackHoleElapsed += dt;
      bhRadius = computeBlackHoleRadius(this.blackHoleElapsed);
      this.activeSlot.setBlackHole(
        this.blackHoleX,
        this.blackHoleZ,
        bhRadius,
        this.blackHoleDir,
        this.blackHoleElapsed,
      );
    } else if (
      this.activeBlackHole &&
      (this.transitionPhase === 'falling' || this.transitionPhase === 'handoff')
    ) {
      this.blackHoleElapsed += dt;
      this.activeSlot.setBlackHole(
        this.blackHoleX,
        this.blackHoleZ,
        BLACK_HOLE_MAX_RADIUS,
        this.blackHoleDir,
        this.blackHoleElapsed,
      );
    }

    const controlsEnabled = this.isReady && this.transitionPhase === 'idle';
    this.input.sample(controlsEnabled, this.inputSample);

    const physStart = performance.now();
    const stepRes = this.physics.step(dt, {
      maze: activeCompiled,
      phase: this.transitionPhase,
      controlsEnabled,
      isMobile: this.isMobile,
      targetGravityX: this.inputSample.gx,
      targetGravityY: this.inputSample.gy,
      targetGravityZ: this.inputSample.gz,
      trapProgress: this.activeTrapProgress[0] ?? 0,
      trapPhysicsOpen: (this.activeTrapOpen[0] ?? 0) !== 0,
      trapProgressByIndex: this.activeTrapProgress,
      trapOpenByIndex: this.activeTrapOpen,
      portalUnlocked: this.activePortalUnlocked,
      fragileCollapsedByIndex: this.activeFragileCollapsed,
      relayCollectedByIndex: this.activeRelayCollected,
      laserActiveByIndex: this.activeLaserActive,
      teleportCooldownActive: this.activeTeleportCooldown > 0,
      teleportBlockedIndex: this.activeTeleportBlockedIdx,
      transitionTargetX: this.transitionTargetX,
      transitionTargetZ: this.transitionTargetZ,
      blackHoleX: this.blackHoleX,
      blackHoleZ: this.blackHoleZ,
      blackHoleRadius: bhRadius,
      blackHoleDir: this.blackHoleDir,
    });
    const physMs = performance.now() - physStart;

    if (
      this.transitionPhase === 'blackhole' &&
      (stepRes.enteredFall || this.blackHoleElapsed >= BLACK_HOLE_MAX_CAPTURE_SECONDS)
    ) {
      this.activeSlot.setBlackHole(
        this.blackHoleX,
        this.blackHoleZ,
        BLACK_HOLE_MAX_RADIUS,
        this.blackHoleDir,
        this.blackHoleElapsed,
      );
      this.transitionTargetX = this.blackHoleX;
      this.transitionTargetZ = this.blackHoleZ;
      this.transitionTargetY = -DROP_DISTANCE + BALL_RADIUS;
      this.fallStartY = this.physics.y;
      this.shadowFocusLowerBoard = false;
      this.transitionPhase = 'falling';
      if (this.nextDescriptor) {
        this.nextSlot.group.position.set(this.nextOffsetX, -DROP_DISTANCE, this.nextOffsetZ);
        this.nextSlot.setOpacityAndReveal(
          0,
          true,
          this.nextRevealCenterX,
          this.nextRevealCenterZ,
          computeRevealRadius(0),
        );
        this.nextSlot.setCastsStaticShadows(false);
        this.nextSlot.group.visible = true;
      }
    }

    let hadBumperHit = false;
    if (this.transitionPhase === 'idle') {
      const relayIdx = this.physics.lastRelayActivatedIndex;
      const relayCount = Math.min(activeCompiled.relays.length, SLOT_MAX_RELAYS);
      if (relayIdx >= 0 && relayIdx < relayCount && this.activeRelayCollected[relayIdx] === 0) {
        this.activeRelayCollected[relayIdx] = 1;
        this.activeRelaysCollectedCount++;
        const relay = activeCompiled.relays[relayIdx];
        const isFinal = this.activeRelaysCollectedCount >= relayCount;
        if (isFinal) {
          this.activePortalUnlocked = true;
        }
        this.activeSlot.triggerKeyPickupPulse(isFinal);
        this.activeSlot.triggerImpact(
          relay.x,
          relay.z,
          isFinal ? 1.0 : 0.86,
          isFinal ? '#00ff88' : '#ffbe2e',
        );

        const nextPortal = this.findNextPortal(activeCompiled);
        if (nextPortal) {
          const dx = nextPortal.x - relay.x;
          const dz = nextPortal.z - relay.z;
          const dist = Math.hypot(dx, dz);
          const safeDist = Math.max(0.001, dist);
          const side = relayIdx % 2 === 0 ? 1 : -1;
          const curveOffset = Math.min(2.2, Math.max(0.75, dist * 0.22)) * side;
          this.activeOrbActive[relayIdx] = 1;
          this.activeOrbIsFinal[relayIdx] = isFinal ? 1 : 0;
          this.activeOrbProgress[relayIdx] = 0;
          this.activeOrbDuration[relayIdx] = Math.min(0.95, Math.max(0.52, dist * 0.055));
          this.activeOrbStartX[relayIdx] = relay.x;
          this.activeOrbStartZ[relayIdx] = relay.z;
          this.activeOrbCtrlX[relayIdx] =
            (relay.x + nextPortal.x) * 0.5 + (-dz / safeDist) * curveOffset;
          this.activeOrbCtrlZ[relayIdx] =
            (relay.z + nextPortal.z) * 0.5 + (dx / safeDist) * curveOffset;
          this.activeOrbEndX[relayIdx] = nextPortal.x;
          this.activeOrbEndZ[relayIdx] = nextPortal.z;
        }

        this.onKeyProgress?.(this.activeRelaysCollectedCount, relayCount, true);
        this.haptics.keyCollect(isFinal);
        this.audio.playKeyCollect(this.activeRelaysCollectedCount, relayCount, isFinal);
      }

      const bumperIdx = this.physics.lastBumperHitIndex;
      if (bumperIdx >= 0 && bumperIdx < SLOT_MAX_BUMPERS) {
        this.activeBumperHits[bumperIdx] = 1;
        this.activeSlot.triggerImpact(
          this.physics.lastBumperHitX,
          this.physics.lastBumperHitZ,
          0.88,
          '#ff3bd4',
        );
        this.haptics.bumperHit();
        this.audio.playBumperHit();
        hadBumperHit = true;
      }

      const fragileIdx = this.physics.lastFragileTouchedIndex;
      if (
        fragileIdx >= 0 &&
        fragileIdx < SLOT_MAX_FRAGILE &&
        this.activeFragilePhase[fragileIdx] === 0
      ) {
        this.activeFragilePhase[fragileIdx] = 1;
        this.activeFragileTimer[fragileIdx] = 0;
        this.haptics.fragileTouch();
        this.audio.playFragileTouch();
      }

      const tpIdx = this.physics.lastTeleporterEnteredIndex;
      const tpCount = Math.min(activeCompiled.teleporters.length, SLOT_MAX_TELEPORTERS);
      if (tpIdx >= 0 && tpIdx < tpCount) {
        const src = activeCompiled.teleporters[tpIdx];
        if (src.targetIndex >= 0 && src.targetIndex < tpCount) {
          const dst = activeCompiled.teleporters[src.targetIndex];
          this.cameraGlideOffsetX += this.physics.x - dst.x;
          this.cameraGlideOffsetZ += this.physics.z - dst.z;
          this.physics.teleportTo(dst.x, dst.z);
          this.activeTeleportCooldown = TELEPORT_COOLDOWN_SECONDS;
          this.activeTeleportBlockedIdx = src.targetIndex;
          this.activeTeleportStates[tpIdx * 2] = 1;
          this.activeTeleportStates[src.targetIndex * 2] = 1;
          this.activeSlot.clearTrail();
          this.activeSlot.triggerImpact(dst.x, dst.z, 0.92, dst.color);
          this.haptics.teleport();
          this.audio.playTeleport();
        }
      }
    }

    if (this.activeTeleportCooldown > 0) {
      this.activeTeleportCooldown = Math.max(0, this.activeTeleportCooldown - dt);
    }
    const activeTeleporters = Math.min(activeCompiled.teleporters.length, SLOT_MAX_TELEPORTERS);
    if (this.activeTeleportBlockedIdx >= 0 && this.activeTeleportCooldown <= 0) {
      if (this.activeTeleportBlockedIdx < activeTeleporters) {
        const blockedPad = activeCompiled.teleporters[this.activeTeleportBlockedIdx];
        if (
          Math.hypot(this.physics.x - blockedPad.x, this.physics.z - blockedPad.z) >
          TELEPORT_REARM_RADIUS
        ) {
          this.activeTeleportBlockedIdx = -1;
        }
      } else {
        this.activeTeleportBlockedIdx = -1;
      }
    }
    if (activeTeleporters > 0) {
      const cdNorm =
        this.activeTeleportCooldown > 0
          ? Math.min(1, this.activeTeleportCooldown / TELEPORT_COOLDOWN_SECONDS)
          : 0;
      for (let i = 0; i < activeTeleporters; i++) {
        const sBase = i * 2;
        if (this.activeTeleportStates[sBase] > 0) {
          this.activeTeleportStates[sBase] = Math.max(
            0,
            this.activeTeleportStates[sBase] - dt / 0.5,
          );
        }
        this.activeTeleportStates[sBase + 1] = cdNorm;
      }
      this.activeSlot.updateTeleportStates(activeTeleporters, this.activeTeleportStates);
    }

    if (this.cameraGlideOffsetX !== 0 || this.cameraGlideOffsetZ !== 0) {
      const glideLerp = expLerpFactor(TELEPORT_CAMERA_GLIDE_60, dt);
      this.cameraGlideOffsetX -= this.cameraGlideOffsetX * glideLerp;
      this.cameraGlideOffsetZ -= this.cameraGlideOffsetZ * glideLerp;
      if (Math.abs(this.cameraGlideOffsetX) < 0.002) this.cameraGlideOffsetX = 0;
      if (Math.abs(this.cameraGlideOffsetZ) < 0.002) this.cameraGlideOffsetZ = 0;
    }

    if (this.isReady && this.transitionPhase === 'idle' && this.activeDescriptor.id === 'endless') {
      this.levelElapsedMs += dt * 1000;
      const tenths = Math.floor(this.levelElapsedMs / 100);
      if (tenths !== this.lastEmittedTimerTenths) {
        this.lastEmittedTimerTenths = tenths;
        this.onRunTimerTick?.(this.levelElapsedMs);
      }
    }

    const hadWallImpact = this.transitionPhase === 'idle' && this.physics.lastImpactSpeed > 0.8;
    if (this.transitionPhase === 'idle' && this.physics.lastImpactSpeed > 1.2 && !hadBumperHit) {
      this.audio.playWallImpact(this.physics.lastImpactSpeed);
    }
    if (this.transitionPhase === 'idle' && this.physics.lastImpactSpeed > 2.1 && !hadBumperHit) {
      const impactStrength = Math.max(
        0.12,
        Math.min(0.85, (this.physics.lastImpactSpeed - 2.0) / 8.5),
      );
      this.activeSlot.triggerImpact(
        this.physics.lastImpactX,
        this.physics.lastImpactZ,
        impactStrength,
      );
      this.haptics.wallImpact(this.physics.lastImpactSpeed);
    }

    // Advance relay visual progression linearly, portal unlock fade, homing comets, fragile tiles, and bumper hit flashes
    const activeRelays = Math.min(activeCompiled.relays.length, SLOT_MAX_RELAYS);
    let orbDrawCount = 0;
    for (let i = 0; i < activeRelays; i++) {
      if (this.activeRelayCollected[i] !== 0 && this.activeRelayVisual[i] < 1) {
        this.activeRelayVisual[i] = Math.min(
          1,
          this.activeRelayVisual[i] + dt / RELAY_COLLECT_ANIM_SECONDS,
        );
      }
      if (this.activeOrbActive[i] !== 0) {
        const nextP = Math.min(1, this.activeOrbProgress[i] + dt / this.activeOrbDuration[i]);
        this.activeOrbProgress[i] = nextP;
        const endX = this.activeOrbEndX[i];
        const endZ = this.activeOrbEndZ[i];
        const isFinal = this.activeOrbIsFinal[i] !== 0;
        if (nextP >= 1) {
          this.activeOrbActive[i] = 0;
          this.activeSlot.triggerImpact(
            endX,
            endZ,
            isFinal ? 1.0 : 0.72,
            isFinal ? '#00ff88' : '#ffbe2e',
          );
          this.audio.playPortalUnlock(isFinal);
        } else {
          const u =
            nextP < 0.5 ? 2 * nextP * nextP : 1 - Math.pow(-2 * nextP + 2, 2) * 0.5;
          const inv = 1 - u;
          const sx = this.activeOrbStartX[i];
          const sz = this.activeOrbStartZ[i];
          const cx = this.activeOrbCtrlX[i];
          const cz = this.activeOrbCtrlZ[i];
          const x = inv * inv * sx + 2 * inv * u * cx + u * u * endX;
          const z = inv * inv * sz + 2 * inv * u * cz + u * u * endZ;
          const tx = 2 * inv * (cx - sx) + 2 * u * (endX - cx);
          const tz = 2 * inv * (cz - sz) + 2 * u * (endZ - cz);
          const tLen = Math.hypot(tx, tz) || 1;
          const base = orbDrawCount * 4;
          this.activeOrbPosDirScratch[base] = x;
          this.activeOrbPosDirScratch[base + 1] = z;
          this.activeOrbPosDirScratch[base + 2] = tx / tLen;
          this.activeOrbPosDirScratch[base + 3] = tz / tLen;
          this.activeOrbStateScratch[base] = nextP;
          this.activeOrbStateScratch[base + 1] = 0.42 + Math.sin(nextP * Math.PI) * 1.18;
          this.activeOrbStateScratch[base + 2] = isFinal ? 1 : 0;
          this.activeOrbStateScratch[base + 3] = 1;
          orbDrawCount++;
        }
      }
    }
    this.activeSlot.updateRelayOrbs(
      orbDrawCount,
      this.activeOrbPosDirScratch,
      this.activeOrbStateScratch,
    );
    if (this.activePortalUnlocked && this.activePortalUnlockAnim < 1) {
      this.activePortalUnlockAnim = Math.min(1, this.activePortalUnlockAnim + dt / 0.55);
    }
    this.uploadRelayStates(activeCompiled);

    const activeFragiles = Math.min(activeCompiled.fragiles.length, SLOT_MAX_FRAGILE);
    for (let i = 0; i < activeFragiles; i++) {
      const phase = this.activeFragilePhase[i];
      const base = i * 2;
      if (phase === 1) {
        const timer = this.activeFragileTimer[i] + dt;
        this.activeFragileTimer[i] = timer;
        if (timer >= FRAGILE_COLLAPSE_SECONDS) {
          this.activeFragilePhase[i] = 2;
          this.activeFragileTimer[i] = 0;
          this.activeFragileCollapsed[i] = 1;
          this.activeFragileVisual[base] = 1;
          this.activeFragileVisual[base + 1] = 0.05;
          const frag = activeCompiled.fragiles[i];
          this.activeSlot.triggerImpact(frag.x, frag.z, 0.55, '#ff8822');
          this.audio.playFragileCollapse();
        } else {
          this.activeFragileVisual[base] = Math.min(1, timer / FRAGILE_COLLAPSE_SECONDS);
          this.activeFragileVisual[base + 1] = 0;
        }
      } else if (phase === 2) {
        const timer = this.activeFragileTimer[i] + dt;
        this.activeFragileTimer[i] = timer;
        if (timer >= FRAGILE_RESPAWN_SECONDS) {
          this.activeFragilePhase[i] = 3;
          this.activeFragileTimer[i] = 0;
          this.activeFragileCollapsed[i] = 0;
        } else {
          this.activeFragileVisual[base] = 1;
          this.activeFragileVisual[base + 1] = Math.min(1, timer / 0.22);
        }
      } else if (phase === 3) {
        const timer = this.activeFragileTimer[i] + dt;
        this.activeFragileTimer[i] = timer;
        if (timer >= FRAGILE_REGEN_SECONDS) {
          this.activeFragilePhase[i] = 0;
          this.activeFragileTimer[i] = 0;
          this.activeFragileVisual[base] = 0;
          this.activeFragileVisual[base + 1] = 0;
        } else {
          const rem = 1 - timer / FRAGILE_REGEN_SECONDS;
          this.activeFragileVisual[base] = rem;
          this.activeFragileVisual[base + 1] = rem;
        }
      }
    }
    this.activeSlot.updateFragileStates(activeFragiles, this.activeFragileVisual);

    const activeBumpers = Math.min(activeCompiled.bumpers.length, SLOT_MAX_BUMPERS);
    for (let i = 0; i < activeBumpers; i++) {
      if (this.activeBumperHits[i] > 0) {
        this.activeBumperHits[i] = Math.max(0, this.activeBumperHits[i] - dt / 0.3);
      }
    }
    this.activeSlot.updateBumperHits(activeBumpers, this.activeBumperHits);

    if (stepRes.enteredHandoff && this.transitionPhase === 'falling') {
      this.transitionPhase = 'handoff';
    }

    if (this.transitionPhase === 'idle' && stepRes.trigger) {
      const trig = stepRes.trigger;
      if (trig.kind === 'portal' && trig.destination) {
        const nextTier =
          trig.destination === 'endless' && this.activeDescriptor.id === 'endless'
            ? (this.getNextEndlessTier?.() ?? 0)
            : 0;
        const dest = resolvePortalDestination(
          trig.destination,
          this.activeDescriptor.path,
          nextTier,
        );
        this.haptics.portalEnter();
        this.audio.playPortalEnter();
        this.startTransition(dest, trig.x, trig.y, trig.z, 'portal');
      } else if (trig.kind === 'trap' || trig.kind === 'laser') {
        if (trig.kind === 'laser') {
          this.activeSlot.triggerImpact(trig.x, trig.z, 1.0, '#ff2442');
        }
        this.haptics.fail(trig.kind);
        this.audio.playFail(trig.kind);
        const dest = resolveFailDestination(this.activeDescriptor.path);
        if (dest) {
          this.startTransition(dest, trig.x, trig.y, trig.z, 'fail');
        }
      }
    }

    if (stepRes.landed && this.transitionPhase !== 'idle') {
      this.completeTransition();
    }

    // Board tilt updates (frame-rate independent)
    const activeRot = this.activeSlot.group.rotation;
    if (controlsEnabled) {
      const tiltLerp = expLerpFactor(
        this.isMobile ? MOBILE_BOARD_LERP_60 : DESKTOP_BOARD_LERP_60,
        dt,
      );
      activeRot.x += (this.inputSample.tiltX - activeRot.x) * tiltLerp;
      activeRot.z += (this.inputSample.tiltZ - activeRot.z) * tiltLerp;
    } else {
      const returnLerp = expLerpFactor(BOARD_RETURN_LERP_60, dt);
      activeRot.x += (0 - activeRot.x) * returnLerp;
      activeRot.z += (0 - activeRot.z) * returnLerp;
    }

    const isDropping = this.transitionPhase === 'falling' || this.transitionPhase === 'handoff';
    if (this.nextDescriptor && isDropping) {
      const nextRot = this.nextSlot.group.rotation;
      const nextLerp = expLerpFactor(NEXT_BOARD_LERP_60, dt);
      nextRot.x += (0 - nextRot.x) * nextLerp;
      nextRot.z += (0 - nextRot.z) * nextLerp;

      const ballY = this.physics.y;
      const activeOpacity = computeActiveOpacity(ballY);
      const nextOpacity = computeNextOpacity(ballY, this.transitionTargetY);
      const revealRadius = computeRevealRadius(nextOpacity);

      this.activeSlot.setOpacityAndReveal(activeOpacity, false);
      this.nextSlot.setOpacityAndReveal(
        nextOpacity,
        true,
        this.nextRevealCenterX,
        this.nextRevealCenterZ,
        revealRadius,
      );

      if (activeOpacity > SHADOW_HANDOFF_ACTIVE_OPACITY) {
        this.shadowFocusLowerBoard = false;
        this.activeSlot.setCastsStaticShadows(true);
        this.nextSlot.setCastsStaticShadows(false);
        this.dirLight.shadow.intensity = activeOpacity;
      } else {
        this.shadowFocusLowerBoard = true;
        this.activeSlot.setCastsStaticShadows(false);
        this.nextSlot.setCastsStaticShadows(true);
        this.dirLight.shadow.intensity = nextOpacity;
      }
    }

    this.fallVisualIntensity = stepFallVisualIntensity(
      this.fallVisualIntensity,
      this.transitionTargetY,
      this.fallStartY,
      this.physics.y,
      isDropping,
      dt,
    );

    // Sync ball visual transform from interpolated physics state
    this.physics.getInterpolatedPosition(this.interpPos);
    this.physics.getInterpolatedQuaternion(this.interpQuat);
    this.ballMesh.position.set(this.interpPos.x, this.interpPos.y, this.interpPos.z);
    this.ballMesh.quaternion.set(
      this.interpQuat.x,
      this.interpQuat.y,
      this.interpQuat.z,
      this.interpQuat.w,
    );

    const dropFade = Math.max(0, Math.min(1, (this.interpPos.y + 0.8) / 1.1));
    const airFade = Math.max(0, Math.min(1, 1.0 - Math.max(0, this.interpPos.y - BALL_RADIUS) / 1.1));
    const activeBallFade = this.isReady ? dropFade : 0;
    const activeHeightFade = this.isReady ? dropFade * airFade : 0;
    this.activeSlot.setBallKinematics(
      this.interpPos.x,
      this.interpPos.z,
      activeBallFade,
      activeHeightFade,
    );
    const ballSpeed =
      this.transitionPhase === 'idle' ? Math.hypot(this.physics.vx, this.physics.vz) : 0;
    this.activeSlot.updateTrail(
      dt,
      this.interpPos.x,
      this.interpPos.z,
      ballSpeed,
      activeHeightFade,
      hadWallImpact || hadBumperHit,
    );
    this.audioState.speed = ballSpeed;
    this.audioState.grounded =
      this.transitionPhase === 'idle' && Math.abs(this.physics.y - BALL_RADIUS) < 0.08;
    this.audioState.onCryo = this.physics.onCryo;
    this.audioState.onBoost = this.physics.onBoost;
    this.audioState.fallIntensity = this.fallVisualIntensity;
    this.audioState.active = this.isReady && !this.disposed;
    this.audio.updateContinuous(this.audioState);
    if (this.nextDescriptor && isDropping) {
      const distToNextBoard = this.interpPos.y - this.transitionTargetY;
      const nextBallFade = Math.max(0, Math.min(1, 1.0 - distToNextBoard / 3.2));
      const nextHeightFade = Math.max(0, Math.min(1, 1.0 - distToNextBoard / 1.4));
      this.nextSlot.setBallKinematics(
        this.nextRevealCenterX,
        this.nextRevealCenterZ,
        nextBallFade,
        nextHeightFade,
      );
    }

    const bhPullStrength =
      this.transitionPhase === 'blackhole'
        ? Math.min(1, bhRadius / BLACK_HOLE_MAX_RADIUS)
        : 0;
    const bhLensStrength =
      this.transitionPhase === 'blackhole'
        ? bhPullStrength
        : this.activeBlackHole && isDropping
          ? computeActiveOpacity(this.physics.y)
          : 0;

    // Update active slot matrix BEFORE reading ball world position so camera tracks current tilt
    this.activeSlot.group.updateMatrixWorld(true);
    this.syncCameraAndLight(bhPullStrength);

    let bhScreenX = 0.5;
    let bhScreenY = 0.5;
    if (bhLensStrength > 0.001) {
      this.camera.updateMatrixWorld();
      this.blackHoleWorldPos.set(this.blackHoleX, -0.04, this.blackHoleZ);
      this.activeSlot.group.localToWorld(this.blackHoleWorldPos);
      this.blackHoleWorldPos.project(this.camera);
      bhScreenX = this.blackHoleWorldPos.x * 0.5 + 0.5;
      bhScreenY = this.blackHoleWorldPos.y * 0.5 + 0.5;
    }

    this.postFx.render(
      this.scene,
      this.camera,
      this.fallVisualIntensity,
      this.elapsedTime,
      bhScreenX,
      bhScreenY,
      bhLensStrength,
      this.blackHoleDir,
    );

    this.recordFrameStats(dt * 1000, physMs);
    this.rafId = window.requestAnimationFrame(this.frameLoop);
  };

  private syncCameraAndLight(bhPullStrength = 0): void {
    this.ballMesh.getWorldPosition(this.ballWorldPos);
    const targetX = this.ballWorldPos.x + this.cameraGlideOffsetX;
    const targetY = this.ballWorldPos.y;
    const targetZ = this.ballWorldPos.z + this.cameraGlideOffsetZ;

    const height = CAMERA_HEIGHT + this.fallVisualIntensity * TRANSITION_CAMERA_HEIGHT_BOOST;
    this.camera.position.set(targetX, targetY + height, targetZ);
    this.camera.lookAt(targetX, targetY, targetZ);

    const targetFov =
      DEFAULT_CAMERA_FOV +
      this.fallVisualIntensity * TRANSITION_FOV_BOOST +
      BLACK_HOLE_CAMERA_FOV_PULL * bhPullStrength;
    if (Math.abs(targetFov - this.lastAppliedFov) > FOV_APPLY_EPSILON) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
      this.lastAppliedFov = targetFov;
    }

    const lightTargetY = this.shadowFocusLowerBoard ? -DROP_DISTANCE : targetY;
    this.dirLight.position.set(targetX + 15, lightTargetY + 25, targetZ + 15);
    this.dirLight.target.position.set(targetX, lightTargetY, targetZ);
    this.dirLight.target.updateMatrixWorld();
  }

  private recordFrameStats(frameMs: number, physMs: number): void {
    this.statsFrames += 1;
    this.statsElapsedMs += frameMs;
    this.statsPhysicsMs += physMs;
    if (this.statsElapsedMs >= 500) {
      const fps = (this.statsFrames * 1000) / Math.max(1, this.statsElapsedMs);
      updateRuntimeStats({
        fps: Math.round(fps),
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        avgPhysicsStepMs: this.statsPhysicsMs / this.statsFrames,
      });
      this.statsFrames = 0;
      this.statsElapsedMs = 0;
      this.statsPhysicsMs = 0;
    }
  }

  private handleResize(): void {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.25 : 1.5);

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    this.postFx.setSize(width, height, dpr);
  }

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== 0) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    window.removeEventListener('resize', this.onResizeBound);
    document.removeEventListener('visibilitychange', this.onVisibilityBound);

    this.audio.dispose();
    this.haptics.cancel();
    this.input.dispose();
    this.activeSlot.dispose();
    this.nextSlot.dispose();
    this.ballMaterial.dispose();
    this.ballEnvRenderTarget.dispose();
    this.geometries.dispose();
    this.labelCache.dispose();
    this.postFx.dispose();
    this.renderer.dispose();
  }
}
