import * as THREE from 'three';
import type { HistoryDirection } from '../app/router';
import type { MazeDescriptor } from '../maze/types';
import { mazeFromPath, resolveFailDestination, resolvePortalDestination } from '../maze/routing';
import { markDuration, updateRuntimeStats } from '../utils/perf';
import { createBallStudioEnv } from './ballStudioEnv';
import { BoardSlot } from './BoardSlot';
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
  MAX_FRAME_DT,
  MOBILE_BOARD_LERP_60,
  NEXT_BOARD_LERP_60,
  SHADOW_HANDOFF_ACTIVE_OPACITY,
  TRANSITION_CAMERA_HEIGHT_BOOST,
  TRANSITION_FOV_BOOST,
  expLerpFactor,
} from './constants';
import { InputController, type InputTiltAndGravity } from './InputController';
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
  computeTrapDoorProgress,
  computeTrapRingAngle,
  computeTrapRingPulse,
  computeTrapWarning,
  updateTrapPhysicsOpen,
} from './trapTiming';

export interface MazeEngineOptions {
  canvas: HTMLCanvasElement;
  initialDescriptor: MazeDescriptor;
  isMobile: boolean;
  initialReady: boolean;
  onNavigate: (path: string, fromPath: string) => void;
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
  private readonly onNavigate: (path: string, fromPath: string) => void;

  private rafId = 0;
  private disposed = false;
  private lastFrameTimeMs = 0;
  private elapsedTime = 0;
  private trapPhysicsOpen = false;
  private transitionStartMs = 0;
  private shadowFocusLowerBoard = false;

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
    this.input = new InputController(this.isMobile);

    this.runStartupWarmup();
    this.mountInitialMaze(this.activeDescriptor);

    if (this.isMobile && this.isReady) {
      this.input.attachMobileMotion();
    }

    this.onResizeBound = () => this.handleResize();
    this.onVisibilityBound = () => {
      if (document.visibilityState === 'visible') {
        this.lastFrameTimeMs = performance.now();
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
    this.activeSlot.setOpacityAndReveal(1.0, false);
    this.nextSlot.setOpacityAndReveal(1.0, false);
    this.nextSlot.hide();
    this.renderer.debug.checkShaderErrors = false;

    const compileMs = performance.now() - start;
    updateRuntimeStats({ lastCompileMs: compileMs });
    markDuration('engine.startupWarmup', compileMs);
  }

  private mountInitialMaze(descriptor: MazeDescriptor): void {
    this.activeDescriptor = descriptor;
    this.activeSlot.loadMaze(descriptor.compiled);
    this.activeSlot.group.position.set(0, 0, 0);
    this.activeSlot.group.rotation.set(0, 0, 0);
    this.activeSlot.setOpacityAndReveal(1.0, false);
    this.activeSlot.setCastsStaticShadows(true);
    this.activeSlot.group.add(this.ballMesh);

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
    await this.input.requestMobilePermission();
    this.isReady = true;
    this.ballMesh.visible = true;
    this.activeSlot.triggerImpact(this.physics.x, this.physics.z, 0.72);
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
  }

  pause(): void {
    if (this.rafId !== 0) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.input.resetDesktopInput();
  }

  resume(): void {
    if (this.disposed || this.rafId !== 0) return;
    this.handleResize();
    this.lastFrameTimeMs = performance.now();
    this.rafId = window.requestAnimationFrame(this.frameLoop);
  }

  private startTransition(
    destination: MazeDescriptor,
    entryX: number,
    entryY: number,
    entryZ: number,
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
    this.onNavigate(destination.path, prevPath);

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
    newActiveSlot.clearTrail();
    newActiveSlot.clearBlackHole();
    newActiveSlot.triggerImpact(this.physics.x, this.physics.z, 1.0);

    this.activeDescriptor = this.nextDescriptor;
    this.nextDescriptor = null;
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

    const trapProgress = computeTrapDoorProgress(this.elapsedTime);
    this.trapPhysicsOpen = updateTrapPhysicsOpen(trapProgress, this.trapPhysicsOpen);
    const trapPulse = computeTrapRingPulse(this.elapsedTime);
    const trapWarning = computeTrapWarning(this.elapsedTime);
    const trapAngle = computeTrapRingAngle(this.elapsedTime);

    this.activeSlot.setAnimationUniforms(
      trapProgress,
      trapPulse,
      trapWarning,
      trapAngle,
      this.elapsedTime,
    );
    this.activeSlot.stepImpact(dt);
    if (this.nextDescriptor) {
      this.nextSlot.setAnimationUniforms(
        trapProgress,
        trapPulse,
        trapWarning,
        trapAngle,
        this.elapsedTime,
      );
      this.nextSlot.stepImpact(dt);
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
      maze: this.activeDescriptor.compiled,
      phase: this.transitionPhase,
      controlsEnabled,
      isMobile: this.isMobile,
      targetGravityX: this.inputSample.gx,
      targetGravityY: this.inputSample.gy,
      targetGravityZ: this.inputSample.gz,
      trapProgress,
      trapPhysicsOpen: this.trapPhysicsOpen,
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

    const hadWallImpact = this.transitionPhase === 'idle' && this.physics.lastImpactSpeed > 0.8;
    if (this.transitionPhase === 'idle' && this.physics.lastImpactSpeed > 2.1) {
      const impactStrength = Math.max(
        0.12,
        Math.min(0.85, (this.physics.lastImpactSpeed - 2.0) / 8.5),
      );
      this.activeSlot.triggerImpact(
        this.physics.lastImpactX,
        this.physics.lastImpactZ,
        impactStrength,
      );
    }

    if (stepRes.enteredHandoff && this.transitionPhase === 'falling') {
      this.transitionPhase = 'handoff';
    }

    if (this.transitionPhase === 'idle' && stepRes.trigger) {
      const trig = stepRes.trigger;
      if (trig.kind === 'portal' && trig.destination) {
        const dest = resolvePortalDestination(trig.destination, this.activeDescriptor.path);
        this.startTransition(dest, trig.x, trig.y, trig.z);
      } else if (trig.kind === 'trap') {
        const dest = resolveFailDestination(this.activeDescriptor.path);
        if (dest) {
          this.startTransition(dest, trig.x, trig.y, trig.z);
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
      hadWallImpact,
    );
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

    const height = CAMERA_HEIGHT + this.fallVisualIntensity * TRANSITION_CAMERA_HEIGHT_BOOST;
    this.camera.position.set(
      this.ballWorldPos.x,
      this.ballWorldPos.y + height,
      this.ballWorldPos.z,
    );
    this.camera.lookAt(this.ballWorldPos);

    const targetFov =
      DEFAULT_CAMERA_FOV +
      this.fallVisualIntensity * TRANSITION_FOV_BOOST +
      BLACK_HOLE_CAMERA_FOV_PULL * bhPullStrength;
    if (Math.abs(targetFov - this.lastAppliedFov) > FOV_APPLY_EPSILON) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
      this.lastAppliedFov = targetFov;
    }

    const lightTargetY = this.shadowFocusLowerBoard ? -DROP_DISTANCE : this.ballWorldPos.y;
    this.dirLight.position.set(
      this.ballWorldPos.x + 15,
      lightTargetY + 25,
      this.ballWorldPos.z + 15,
    );
    this.dirLight.target.position.set(this.ballWorldPos.x, lightTargetY, this.ballWorldPos.z);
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
