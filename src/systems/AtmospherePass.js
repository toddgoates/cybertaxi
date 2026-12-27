import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const SAMPLES = { off: 0, medium: 3, high: 6 };
const GRID = 160;
const LEVELS = 20;
const CEILING = 240;

// Bake the tint of static signs and architectural strips once. Each voxel
// covers roughly one storefront; hardware trilinear filtering joins the pools.
function bakeHaze(city, span) {
  const bytes = new Uint8Array(GRID * LEVELS * GRID * 4);
  let seed = 4871;
  for (let i = 3; i < bytes.length; i += 4) {
    seed = seed * 16807 % 2147483647;
    bytes[i] = seed % 256;
  }
  const transform = new THREE.Matrix4();
  const tint = new THREE.Color();
  const position = new THREE.Vector3();
  city.scene.traverse((mesh) => {
    if (!mesh.isInstancedMesh) return;
    const sign = mesh.material.userData.citySign;
    if (!sign && mesh.material !== city.instances.neon) return;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, transform);
      mesh.getColorAt(i, tint);
      position.setFromMatrixPosition(transform);
      const cx = (position.x / span + 0.5) * GRID - 0.5;
      const cy = position.y / CEILING * LEVELS - 0.5;
      const cz = (position.z / span + 0.5) * GRID - 0.5;
      const power = (sign ? 185 : 70) / Math.max(tint.r, tint.g, tint.b, 1);
      for (let z = Math.ceil(cz - 2); z <= cz + 2; z++) {
        for (let y = Math.ceil(cy - 2); y <= cy + 2; y++) {
          for (let x = Math.ceil(cx - 2); x <= cx + 2; x++) {
            if (x < 1 || z < 1 || y < 0 || x >= GRID - 1 || z >= GRID - 1 || y >= LEVELS - 1) continue;
            const d2 = (cx - x) ** 2 + (cy - y) ** 2 + (cz - z) ** 2;
            const weight = power * Math.max(0, 1 - d2 / 5) ** 2;
            const j = ((z * LEVELS + y) * GRID + x) * 4;
            bytes[j] = Math.min(255, bytes[j] + tint.r * weight);
            bytes[j + 1] = Math.min(255, bytes[j + 1] + tint.g * weight);
            bytes[j + 2] = Math.min(255, bytes[j + 2] + tint.b * weight);
          }
        }
      }
    }
  });
  const field = new THREE.Data3DTexture(bytes, GRID, LEVELS, GRID);
  field.minFilter = field.magFilter = THREE.LinearFilter;
  field.wrapS = field.wrapT = field.wrapR = THREE.RepeatWrapping;
  field.needsUpdate = true;
  return field;
}

const fragmentShader = `
  precision highp sampler3D;
  uniform sampler2D tDiffuse, sceneDepth;
  uniform sampler3D haze;
  uniform mat4 inverseProjection, cameraWorld;
  uniform float density, elapsed, storm, flash;
  uniform int samples;
  uniform vec3 fieldScale, districtHaze;
  varying vec2 vUv;

  void main() {
    vec4 scene = texture2D(tDiffuse, vUv);
    float depth = texture2D(sceneDepth, vUv).x;
    vec4 view = inverseProjection * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    vec3 ray = mat3(cameraWorld) * (view.xyz / view.w);
    float distanceToSurface = length(ray);
    vec3 direction = ray / distanceToSurface;
    // Stop at opaque geometry and leave a clear envelope around the taxi.
    float path = max(0.0, min(distanceToSurface, 520.0) - 18.0);
    if (path <= 0.0) {
      gl_FragColor = scene;
      return;
    }
    float stepLength = path / float(samples);
    float opticalDepth = 0.0;
    vec3 light = vec3(0.0);
    vec3 wind = vec3(1.0, 0.0, 0.58) * elapsed;
    for (int i = 0; i < 6; i++) {
      if (i >= samples) break;
      vec3 p = cameraWorld[3].xyz + direction * (18.0 + (float(i) + 0.5) * stepLength);
      float low = 1.0 - smoothstep(5.0, 115.0, p.y);
      float layer = 1.0 - smoothstep(0.0, 35.0, abs(p.y - 68.0));
      float cloud = 1.0 - smoothstep(0.0, 45.0, abs(p.y - 166.0));
      // RGB stays fixed to the streets. The noise in alpha moves faster aloft.
      vec3 uvw = p * fieldScale + vec3(0.5, 0.0, 0.5);
      // Keep tint within the city; only the noise channel should wrap.
      vec3 margin = 0.5 / vec3(textureSize(haze, 0));
      vec3 neon = texture(haze, clamp(uvw, margin, 1.0 - margin)).rgb;
      vec3 drift = (p - wind * (2.0 + cloud * 2.8)) * vec3(0.00010, 0.0025, 0.00010);
      float mist = smoothstep(0.2, 0.86, texture(haze, drift).a);
      float air = 0.13 + low * 0.68 + mist * (0.32 * low + layer * 0.9 + cloud * 1.2);
      float weight = air * (1.0 - smoothstep(280.0, 540.0, p.y));
      opticalDepth += weight;
      light += weight * (mix(vec3(0.085, 0.097, 0.24), districtHaze, 0.52 + 0.48 * low)
        + neon * vec3(0.62, 0.48, 0.64));
    }
    vec3 scatter = light / max(opticalDepth, 0.001);
    scatter *= vec3(1.0 - 0.16 * storm, 1.0 - 0.08 * storm, 1.0 + 0.12 * storm);
    scatter += vec3(0.21, 0.31, 0.52) * flash;
    float extinction = density * stepLength * opticalDepth * (0.00155 + 0.00063 * storm);
    // Cap the veil over transparent cues, and keep nearby traffic high contrast.
    float blend = min(1.0 - exp(-extinction), mix(0.12, 0.40, smoothstep(60.0, 340.0, path)));
    gl_FragColor = vec4(mix(scene.rgb, scatter, blend), scene.a);
  }
`;

export class AtmospherePass extends ShaderPass {
  constructor(camera, city, composer) {
    const span = city.config.districtSpacing * 4 + 120;
    const uniforms = {
      tDiffuse: { value: null }, sceneDepth: { value: null },
      inverseProjection: { value: camera.projectionMatrixInverse },
      cameraWorld: { value: camera.matrixWorld },
      haze: { value: bakeHaze(city, span) },
      districtHaze: { value: city.environment.haze },
      fieldScale: { value: new THREE.Vector3(1 / span, 1 / CEILING, 1 / span) },
      samples: { value: 3 }, density: { value: 1 }, elapsed: { value: 0 },
      storm: { value: 0 }, flash: { value: 0 },
    };
    super(new THREE.ShaderMaterial({
      name: 'CityAtmosphere', uniforms, depthTest: false, depthWrite: false,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader,
    }));
    // Either composer buffer can receive the next RenderPass after toggling effects.
    for (const target of [composer.renderTarget1, composer.renderTarget2]) {
      target.depthTexture = new THREE.DepthTexture(target.width, target.height);
    }
    this.fog = city.scene.fog;
    this.baseDensity = this.fog.density;
    this.city = city;
  }

  configure({ density, quality }) {
    this.uniforms.samples.value = SAMPLES[quality];
    this.density = density;
    this.enabled = density > 0 && quality !== 'off';
    this.update(0, false, this.uniforms.flash.value);
  }

  update(delta, stormActive, flash) {
    const u = this.uniforms;
    u.elapsed.value += delta;
    u.storm.value = THREE.MathUtils.damp(u.storm.value, stormActive ? 1 : 0, 0.55, delta);
    u.flash.value = flash;
    const weather = u.storm.value * (1 + 0.09 * Math.sin(u.elapsed.value * 0.73));
    const { environment } = this.city;
    const density = this.density;
    u.density.value = density * environment.hazeStrength;
    this.fog.density = this.baseDensity * environment.density * (this.enabled ? 0.82 : 1)
      * Math.sqrt(density) * (1 + weather * 0.12);
    this.city.setShaftDensity(this.enabled ? density * (1 + weather * 0.28 + flash * 0.32) : 0);
  }

  render(renderer, writeBuffer, readBuffer) {
    this.uniforms.sceneDepth.value = readBuffer.depthTexture;
    super.render(renderer, writeBuffer, readBuffer);
  }

  dispose() {
    this.uniforms.haze.value.dispose();
    super.dispose();
  }
}
