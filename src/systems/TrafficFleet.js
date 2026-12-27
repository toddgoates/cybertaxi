import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { neonColor } from './Neon.js';

const trim = new THREE.Color(0x233044);
const glass = new THREE.Color(0x235178);
const head = neonColor(0xb6faff, 3.4);
const tail = neonColor(0xff264c, 1.5);
const engine = neonColor(0x44ceff, 1.55);
const amber = neonColor(0xffbf32, 1.8);
const green = neonColor(0x2fffa3, 1.6);

// One mesh per silhouette, including its lamps. The fourth channel marks
// paint (0), fixed trim (1), or a scene-linear emissive part (2).
function vehicleGeometry(type) {
  const parts = [];
  function box(x, y, z, w, h, d, color, lit = false, taper = 0) {
    const g = new THREE.BoxGeometry(w, h, d);
    if (taper) {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        if (p.getY(i) <= 0) continue;
        p.setX(i, p.getX(i) * (1 - taper * 0.45));
        p.setZ(i, p.getZ(i) * (1 - taper));
      }
      g.computeVertexNormals();
    }
    g.translate(x, y, z);
    const finish = new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 4), 4);
    for (let i = 0; i < finish.count; i++) {
      finish.setXYZW(i, color?.r ?? 0, color?.g ?? 0, color?.b ?? 0, lit ? 2 : color ? 1 : 0);
    }
    g.setAttribute('finish', finish);
    parts.push(g);
  }
  const drone = type === 'drone';
  const freight = type === 'transport';
  const far = type === 'distant';
  const width = freight ? 3.5 : drone ? 1.55 : 2.65;
  const length = freight ? 8.2 : drone ? 2.1 : 5.5;
  box(0, 0, 0, width, 0.82, length);
  if (!far) box(0, -0.42, 0, width * 0.76, 0.22, length * 0.83, trim);
  if (far) box(0, 0.7, 0, width * 0.86, 0.68, length * 0.71, glass, false, 0.36);
  if (freight) {
    box(0, 1.12, 1.12, 3.42, 1.95, 5.87, trim, false, 0.05);
    box(0, 0.83, -3.01, 3.22, 1.03, 2.1, glass, false, 0.25);
    box(0, 1.41, -2.99, 3.13, 0.22, 1.83);
    box(0, 1.85, 4, 2.8, 0.12, 0.14, amber, true);
    for (let i = 0; i < 4; i++) box(0, 1.18, -1.4 + i * 1.65, 3.55, 1.91, 0.18);
  } else if (drone) {
    box(0, -0.7, 0, 1.25, 0.72, 1.65, trim);
    box(0, 0.1, 0, 3.25, 0.18, 0.82, trim);
  } else if (!far) {
    box(0, 0.68, 0.04, 2.48, 0.77, 4.12, glass, false, 0.42);
    box(0, 1.09, 0.07, 2.09, 0.16, 2.52, undefined, false, 0.14);
    if (type === 'taxi') box(0, 1.3, 0.03, 1.26, 0.4, 0.54, amber, true);
  }
  for (const s of [-1, 1]) {
    const x = s * width * 0.32;
    const size = far ? 0.85 : drone ? 0.32 : 0.57;
    box(x, 0.13, -length / 2, size, size * 0.57, 0.16, head, true);
    box(x, 0.13, length / 2, size, size * 0.57, 0.16, tail, true);
    if (far) continue;
    if (drone) {
      box(s * 1.51, 0.14, 0, 0.52, 0.52, 1.7);
      box(s * 1.51, -0.15, 0, 0.35, 0.12, 1.37, engine, true);
    } else {
      box(s * width * 0.5, -0.14, 0, 0.2, 0.37, length * 0.85, trim);
      for (const end of [-1, 1]) {
        const z = end * length * 0.31;
        box(x, -0.51, z, 0.66, 0.33, 1.17, trim, false, 0.15);
        box(x, -0.68, z, 0.34, 0.07, 0.8, engine, true);
      }
      if (type === 'taxi') box(s * width * 0.5, 0.21, 0, 0.05, 0.14, 3.5, trim);
    }
    box(s * (drone ? 1.78 : width / 2 + 0.11), 0, 0, 0.11, 0.18, 0.48, s > 0 ? green : tail, true);
    box(x, -0.32, length / 2, size, 0.36, 0.5, trim);
    box(x, -0.32, length / 2 + 0.4, size * 0.6, 0.18, 0.44, engine, true);
  }
  return mergeGeometries(parts);
}

export function fleetMaterial(playerPosition) {
  const material = new THREE.MeshStandardMaterial({ metalness: 0.48, roughness: 0.35 });
  material.onBeforeCompile = shader => {
    shader.vertexShader = `attribute vec4 finish; varying vec4 vFinish;\n${shader.vertexShader}`
      .replace('#include <color_vertex>', '#include <color_vertex>\nvFinish = finish;');
    // Dither very close passes instead of shrinking a vehicle in full view.
    // Use the active camera so reflected views also have correct clearance.
    shader.uniforms.trafficPlayer = { value: playerPosition };
    shader.fragmentShader = `uniform vec3 trafficPlayer; varying vec4 vFinish;\n${shader.fragmentShader}`
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        if (dot(vViewPosition, vViewPosition) < 2500.0) {
          vec3 playerView = (viewMatrix * vec4(trafficPlayer, 1.0)).xyz;
          float nearDistance = min(length(vViewPosition), length(vViewPosition + playerView));
          float coverage = smoothstep(5.0, 12.0, nearDistance);
          float noise = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584))));
          if (coverage <= noise) discard;
        }
        if (vFinish.a > 1.5) {
          totalEmissiveRadiance = vFinish.rgb;
          diffuseColor.rgb = vec3(0.015);
        } else {
          if (vFinish.a > 0.5) diffuseColor.rgb = vFinish.rgb;
          totalEmissiveRadiance = diffuseColor.rgb * 0.17;
        }
      `);
  };
  return material;
}

export function fleetBatch(type, capacity, material) {
  const mesh = new THREE.InstancedMesh(vehicleGeometry(type), material, capacity);
  mesh.name = `Ambient ${type}`;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0, trim);
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  // Instances are already culled against the active lane cells every frame.
  mesh.frustumCulled = false;
  mesh.count = 0;
  return mesh;
}
