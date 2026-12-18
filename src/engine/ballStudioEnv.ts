import * as THREE from 'three';

/**
 * Generates a prefiltered studio reflection environment map (PMREM) for the
 * steel bearing ball.
 *
 * Uses a single seamless inward-facing spherical cyclorama shader instead of
 * discrete light cards or a flat bright floor plane:
 * - Upper dome: dark satin-steel gradient so chrome reads as sleek metal
 * - Horizon band: rich deep charcoal so outer grazing normals read cleanly
 *   against the light board floor without a white rim
 * - Lower hemisphere: subtle gunmetal bounce with no hard circular step
 * - Focused overhead softbox key aligned with directional light + cool fill
 */
export function createBallStudioEnv(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const studioScene = new THREE.Scene();

  const domeGeo = new THREE.SphereGeometry(20, 32, 24);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    toneMapped: false,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec3 d = normalize(vWorldDir);
        float y = d.y;

        // Vertical cyclorama gradient calibrated in linear space for dark polished steel
        vec3 horizon = vec3(0.035, 0.040, 0.052);
        vec3 upper = mix(vec3(0.065, 0.072, 0.090), vec3(0.15, 0.17, 0.21), smoothstep(0.18, 0.95, y));
        vec3 lower = vec3(0.085, 0.095, 0.115);

        vec3 col = horizon;
        col = mix(col, upper, smoothstep(0.08, 0.42, y));
        col = mix(col, lower, smoothstep(-0.32, -0.92, y));

        // Focused overhead softbox key aligned with directional light (15, 25, 15)
        vec3 keyDir = normalize(vec3(15.0, 25.0, 15.0));
        float keyDot = max(dot(d, keyDir), 0.0);
        col += vec3(1.15, 1.13, 1.10) * smoothstep(0.84, 0.985, keyDot);
        col += vec3(0.95, 0.96, 1.0) * pow(keyDot, 48.0);

        // Cool-steel opposite fill lobe
        vec3 fillDir = normalize(vec3(-16.0, 15.0, -12.0));
        float fillDot = max(dot(d, fillDir), 0.0);
        col += vec3(0.45, 0.56, 0.72) * smoothstep(0.76, 0.96, fillDot);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const domeMesh = new THREE.Mesh(domeGeo, domeMat);
  studioScene.add(domeMesh);

  const envRT = pmrem.fromScene(studioScene, 0.015);

  domeGeo.dispose();
  domeMat.dispose();
  pmrem.dispose();

  return envRT;
}
