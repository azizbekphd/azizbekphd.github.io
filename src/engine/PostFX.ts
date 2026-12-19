import * as THREE from 'three';

const FULLSCREEN_VERT = `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BRIGHT_EXTRACT_FRAG = `
precision highp float;
uniform sampler2D tInput;
uniform vec2 uTexelSize;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;

vec3 extractBright(vec3 c) {
  float br = max(max(c.r, c.g), c.b);
  float soft = br - uThreshold + uKnee;
  soft = clamp(soft, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 0.00001);
  float contrib = max(soft, br - uThreshold) / max(br, 0.00001);
  return c * max(contrib, 0.0);
}

void main() {
  vec2 o = uTexelSize;
  vec3 c0 = texture2D(tInput, vUv + vec2(-o.x, -o.y)).rgb;
  vec3 c1 = texture2D(tInput, vUv + vec2( o.x, -o.y)).rgb;
  vec3 c2 = texture2D(tInput, vUv + vec2(-o.x,  o.y)).rgb;
  vec3 c3 = texture2D(tInput, vUv + vec2( o.x,  o.y)).rgb;
  vec3 avg = (extractBright(c0) + extractBright(c1) + extractBright(c2) + extractBright(c3)) * 0.25;
  gl_FragColor = vec4(avg, 1.0);
}
`;

const KAWASE_DOWN_FRAG = `
precision highp float;
uniform sampler2D tInput;
uniform vec2 uTexelSize;
varying vec2 vUv;

void main() {
  vec2 halfPixel = uTexelSize;
  vec3 sum = texture2D(tInput, vUv).rgb * 4.0;
  sum += texture2D(tInput, vUv - halfPixel).rgb;
  sum += texture2D(tInput, vUv + halfPixel).rgb;
  sum += texture2D(tInput, vUv + vec2(halfPixel.x, -halfPixel.y)).rgb;
  sum += texture2D(tInput, vUv - vec2(halfPixel.x, -halfPixel.y)).rgb;
  gl_FragColor = vec4(sum / 8.0, 1.0);
}
`;

const KAWASE_UP_FRAG = `
precision highp float;
uniform sampler2D tInput;
uniform sampler2D tHigherMip;
uniform vec2 uTexelSize;
varying vec2 vUv;

void main() {
  vec2 hp = uTexelSize;
  vec3 sum = texture2D(tInput, vUv + vec2(-hp.x * 2.0, 0.0)).rgb;
  sum += texture2D(tInput, vUv + vec2(-hp.x, hp.y)).rgb * 2.0;
  sum += texture2D(tInput, vUv + vec2(0.0, hp.y * 2.0)).rgb;
  sum += texture2D(tInput, vUv + vec2(hp.x, hp.y)).rgb * 2.0;
  sum += texture2D(tInput, vUv + vec2(hp.x * 2.0, 0.0)).rgb;
  sum += texture2D(tInput, vUv + vec2(hp.x, -hp.y)).rgb * 2.0;
  sum += texture2D(tInput, vUv + vec2(0.0, -hp.y * 2.0)).rgb;
  sum += texture2D(tInput, vUv + vec2(-hp.x, -hp.y)).rgb * 2.0;
  vec3 up = sum / 12.0;
  vec3 higher = texture2D(tHigherMip, vUv).rgb;
  gl_FragColor = vec4(up * 0.7 + higher * 0.65, 1.0);
}
`;

const COMPOSITE_FRAG = `
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloomIntensity;
uniform float uChromaticOffset;
uniform float uVignetteOffset;
uniform float uVignetteDarkness;
uniform float uNoiseOpacity;
uniform float uTime;
uniform vec2 uBlackHoleScreenUV;
uniform float uBlackHoleStrength;
uniform float uBlackHoleDir;
uniform float uAspect;
varying vec2 vUv;

vec3 acesFilmic(vec3 x) {
  x *= 0.6;
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 linearToSRGB(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) * 1.055 - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 centered = vUv - 0.5;
  vec2 sampleUv = vUv;
  float chromaOffset = uChromaticOffset;

  if (uBlackHoleStrength > 0.001) {
    vec2 aspectScale = vec2(uAspect, 1.0);
    vec2 bhDelta = (vUv - uBlackHoleScreenUV) * aspectScale;
    float bhDist = length(bhDelta);
    float centerGuard = smoothstep(0.014, 0.052, bhDist);
    float lensEnv = centerGuard * exp(-bhDist * 9.0) * uBlackHoleStrength;
    float radialWarp = -0.042 * lensEnv;
    float swirlAngle = uBlackHoleDir * 0.26 * lensEnv;
    float cS = cos(swirlAngle);
    float sS = sin(swirlAngle);
    vec2 rotated = vec2(
      bhDelta.x * cS - bhDelta.y * sS,
      bhDelta.x * sS + bhDelta.y * cS
    );
    vec2 radialDir = bhDist > 0.0001 ? bhDelta / bhDist : vec2(0.0);
    vec2 warpedDelta = rotated + radialDir * radialWarp;
    sampleUv = clamp(uBlackHoleScreenUV + warpedDelta / aspectScale, 0.0, 1.0);
    chromaOffset += 0.015 * lensEnv;
  }

  vec3 color;
  if (chromaOffset > 0.0001) {
    float dist = length(centered);
    float modWeight = uBlackHoleStrength > 0.001 ? max(smoothstep(0.12, 0.85, dist), 0.35 * uBlackHoleStrength) : smoothstep(0.12, 0.85, dist);
    vec2 dir = dist > 0.0001 ? centered / dist : vec2(0.0);
    vec2 shift = dir * (chromaOffset * modWeight);
    color.r = texture2D(tScene, clamp(sampleUv + shift, 0.0, 1.0)).r;
    color.g = texture2D(tScene, sampleUv).g;
    color.b = texture2D(tScene, clamp(sampleUv - shift, 0.0, 1.0)).b;
  } else {
    color = texture2D(tScene, sampleUv).rgb;
  }

  vec3 bloom = texture2D(tBloom, sampleUv).rgb;
  color += bloom * uBloomIntensity;

  color = linearToSRGB(acesFilmic(color));

  // Radial vignette matching postprocessing VignetteEffect aesthetic
  float vigDist = length(centered);
  float vig = smoothstep(0.85, uVignetteOffset, vigDist * uVignetteDarkness);
  color *= mix(0.15, 1.0, vig);

  // Subtle animated film grain
  float grain = hash12(gl_FragCoord.xy + fract(uTime * 17.3) * 100.0) - 0.5;
  color += grain * uNoiseOpacity;

  gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;

const IDLE_BLOOM = 0.75;
const PEAK_BLOOM = 1.65;
const IDLE_VIGNETTE_DARKNESS = 1.1;
const PEAK_VIGNETTE_DARKNESS = 1.62;
const PEAK_CHROMATIC_OFFSET = 0.03;
const IDLE_NOISE_OPACITY = 0.02;
const PEAK_NOISE_OPACITY = 0.034;

export class PostFX {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quadScene = new THREE.Scene();
  private readonly quadGeo: THREE.BufferGeometry;
  private readonly quadMesh: THREE.Mesh;

  private readonly brightMat: THREE.ShaderMaterial;
  private readonly downMat: THREE.ShaderMaterial;
  private readonly upMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;

  private readonly sceneTarget: THREE.WebGLRenderTarget;
  private readonly down0: THREE.WebGLRenderTarget;
  private readonly down1: THREE.WebGLRenderTarget;
  private readonly down2: THREE.WebGLRenderTarget;
  private readonly up1: THREE.WebGLRenderTarget;
  private readonly up0: THREE.WebGLRenderTarget;

  private pixelWidth = 1;
  private pixelHeight = 1;

  constructor(renderer: THREE.WebGLRenderer, width: number, height: number, dpr: number) {
    this.renderer = renderer;

    const isWebGL2 = renderer.capabilities.isWebGL2;
    const hasHalfFloatRender =
      isWebGL2 &&
      (renderer.extensions.has('EXT_color_buffer_float') ||
        renderer.extensions.has('EXT_color_buffer_half_float'));

    const targetType = hasHalfFloatRender ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const samples = isWebGL2 ? Math.min(2, renderer.capabilities.maxSamples || 0) : 0;

    this.sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
      type: targetType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      samples,
    });

    const bloomOpts: THREE.RenderTargetOptions = {
      type: targetType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };

    this.down0 = new THREE.WebGLRenderTarget(1, 1, bloomOpts);
    this.down1 = new THREE.WebGLRenderTarget(1, 1, bloomOpts);
    this.down2 = new THREE.WebGLRenderTarget(1, 1, bloomOpts);
    this.up1 = new THREE.WebGLRenderTarget(1, 1, bloomOpts);
    this.up0 = new THREE.WebGLRenderTarget(1, 1, bloomOpts);

    this.quadGeo = new THREE.BufferGeometry();
    this.quadGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );

    this.brightMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BRIGHT_EXTRACT_FRAG,
      uniforms: {
        tInput: { value: null },
        uTexelSize: { value: new THREE.Vector2() },
        uThreshold: { value: hasHalfFloatRender ? 1.05 : 0.88 },
        uKnee: { value: 0.5 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.downMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: KAWASE_DOWN_FRAG,
      uniforms: {
        tInput: { value: null },
        uTexelSize: { value: new THREE.Vector2() },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.upMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: KAWASE_UP_FRAG,
      uniforms: {
        tInput: { value: null },
        tHigherMip: { value: null },
        uTexelSize: { value: new THREE.Vector2() },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_FRAG,
      uniforms: {
        tScene: { value: null },
        tBloom: { value: null },
        uBloomIntensity: { value: IDLE_BLOOM },
        uChromaticOffset: { value: 0 },
        uVignetteOffset: { value: 0.1 },
        uVignetteDarkness: { value: IDLE_VIGNETTE_DARKNESS },
        uNoiseOpacity: { value: IDLE_NOISE_OPACITY },
        uTime: { value: 0 },
        uBlackHoleScreenUV: { value: new THREE.Vector2(0.5, 0.5) },
        uBlackHoleStrength: { value: 0 },
        uBlackHoleDir: { value: -1 },
        uAspect: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.quadMesh = new THREE.Mesh(this.quadGeo, this.compositeMat);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);

    this.setSize(width, height, dpr);
  }

  warmup(): void {
    const prevTarget = this.renderer.getRenderTarget();
    const materials = [this.brightMat, this.downMat, this.upMat, this.compositeMat];
    for (const mat of materials) {
      this.quadMesh.material = mat;
      this.renderer.compile(this.quadScene, this.quadCamera);
    }
    this.renderer.setRenderTarget(prevTarget);
  }

  setSize(width: number, height: number, dpr: number): void {
    const pw = Math.max(1, Math.floor(width * dpr));
    const ph = Math.max(1, Math.floor(height * dpr));
    if (pw === this.pixelWidth && ph === this.pixelHeight) return;

    this.pixelWidth = pw;
    this.pixelHeight = ph;
    this.compositeMat.uniforms.uAspect.value = pw / ph;

    this.sceneTarget.setSize(pw, ph);
    this.down0.setSize(Math.max(1, pw >> 2), Math.max(1, ph >> 2));
    this.down1.setSize(Math.max(1, pw >> 3), Math.max(1, ph >> 3));
    this.down2.setSize(Math.max(1, pw >> 4), Math.max(1, ph >> 4));
    this.up1.setSize(Math.max(1, pw >> 3), Math.max(1, ph >> 3));
    this.up0.setSize(Math.max(1, pw >> 2), Math.max(1, ph >> 2));
  }

  render(
    scene: THREE.Scene,
    camera: THREE.Camera,
    fxIntensity: number,
    elapsedTime: number,
    bhScreenX = 0.5,
    bhScreenY = 0.5,
    bhStrength = 0,
    bhDir = -1,
  ): void {
    const t = fxIntensity < 0 ? 0 : fxIntensity > 1 ? 1 : fxIntensity;
    const bhS = bhStrength < 0 ? 0 : bhStrength > 1 ? 1 : bhStrength;

    // 1. Render scene into MSAA linear HDR target
    this.renderer.setRenderTarget(this.sceneTarget);
    this.renderer.clear();
    this.renderer.render(scene, camera);

    // 2. Bright extract + 4-tap downsample -> down0 (1/4 res)
    this.brightMat.uniforms.tInput.value = this.sceneTarget.texture;
    this.brightMat.uniforms.uTexelSize.value.set(1 / this.pixelWidth, 1 / this.pixelHeight);
    this.runQuadPass(this.brightMat, this.down0);

    // 3. Kawase downsample chain -> down1 (1/8), down2 (1/16)
    this.downMat.uniforms.tInput.value = this.down0.texture;
    this.downMat.uniforms.uTexelSize.value.set(1 / this.down0.width, 1 / this.down0.height);
    this.runQuadPass(this.downMat, this.down1);

    this.downMat.uniforms.tInput.value = this.down1.texture;
    this.downMat.uniforms.uTexelSize.value.set(1 / this.down1.width, 1 / this.down1.height);
    this.runQuadPass(this.downMat, this.down2);

    // 4. Kawase upsample + combine chain -> up1 (1/8), up0 (1/4)
    this.upMat.uniforms.tInput.value = this.down2.texture;
    this.upMat.uniforms.tHigherMip.value = this.down1.texture;
    this.upMat.uniforms.uTexelSize.value.set(1 / this.down2.width, 1 / this.down2.height);
    this.runQuadPass(this.upMat, this.up1);

    this.upMat.uniforms.tInput.value = this.up1.texture;
    this.upMat.uniforms.tHigherMip.value = this.down0.texture;
    this.upMat.uniforms.uTexelSize.value.set(1 / this.up1.width, 1 / this.up1.height);
    this.runQuadPass(this.upMat, this.up0);

    // 5. Composite + ACES + sRGB + Chromatic + Vignette + Grain -> screen
    const cu = this.compositeMat.uniforms;
    cu.tScene.value = this.sceneTarget.texture;
    cu.tBloom.value = this.up0.texture;
    cu.uBloomIntensity.value = IDLE_BLOOM + (PEAK_BLOOM - IDLE_BLOOM) * t + 0.55 * bhS;
    cu.uChromaticOffset.value = PEAK_CHROMATIC_OFFSET * t;
    cu.uVignetteDarkness.value =
      IDLE_VIGNETTE_DARKNESS + (PEAK_VIGNETTE_DARKNESS - IDLE_VIGNETTE_DARKNESS) * t + 0.30 * bhS;
    cu.uNoiseOpacity.value = IDLE_NOISE_OPACITY + (PEAK_NOISE_OPACITY - IDLE_NOISE_OPACITY) * t;
    cu.uTime.value = elapsedTime;
    cu.uBlackHoleScreenUV.value.set(bhScreenX, bhScreenY);
    cu.uBlackHoleStrength.value = bhS;
    cu.uBlackHoleDir.value = bhDir < 0 ? -1 : 1;
    this.runQuadPass(this.compositeMat, null);
  }

  private runQuadPass(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quadMesh.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  dispose(): void {
    this.sceneTarget.dispose();
    this.down0.dispose();
    this.down1.dispose();
    this.down2.dispose();
    this.up1.dispose();
    this.up0.dispose();
    this.quadGeo.dispose();
    this.brightMat.dispose();
    this.downMat.dispose();
    this.upMat.dispose();
    this.compositeMat.dispose();
  }
}
