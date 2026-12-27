import * as THREE from 'three';
import { facadeMaps, finishMaps } from './SurfaceMaps.js';

// Keep batches local so Three can frustum-cull blocks behind the camera.
export class CityInstances {
  constructor() {
    this.box = new THREE.BoxGeometry();
    this.cylinder = new THREE.CylinderGeometry(0.46, 0.5, 1, 10);
    this.plane = new THREE.PlaneGeometry();
    this.metal = new THREE.MeshStandardMaterial({
      ...finishMaps, normalScale: new THREE.Vector2(0.32, 0.32), roughness: 0.56, metalness: 0.72,
    });
    // Pure light strips use HDR instance colors directly, without a lighting pass.
    this.neon = new THREE.MeshBasicMaterial();
    this.batches = new Map();
    this.detailMeshes = [];
    this.transform = new THREE.Object3D();
  }

  add(material, color, x, y, z, width, height, depth, yaw = 0, geometry = this.box) {
    const key = `${Math.floor(x / 350)},${Math.floor(z / 350)},${geometry.id},${material.id}`;
    if (!this.batches.has(key)) this.batches.set(key, { geometry, material, instances: [] });
    const transform = this.transform;
    transform.position.set(x, y, z);
    transform.scale.set(width, height, depth);
    transform.rotation.y = yaw;
    transform.updateMatrix();
    this.batches.get(key).instances.push({ matrix: transform.matrix.clone(), color: new THREE.Color(color) });
  }

  flush(group) {
    for (const { geometry, material, instances } of this.batches.values()) {
      const mesh = new THREE.InstancedMesh(geometry, material, instances.length);
      instances.forEach(({ matrix, color }, index) => {
        mesh.setMatrixAt(index, matrix);
        mesh.setColorAt(index, color);
      });
      mesh.computeBoundingSphere();
      if (material === this.metal || material === this.neon || geometry === this.plane) {
        this.detailMeshes.push(mesh);
      }
      group.add(mesh);
    }
    this.batches.clear();
  }

  updateVisibility(position) {
    // Beyond this distance the city's exponential fog is almost opaque.
    for (const mesh of this.detailMeshes) {
      const { center, radius } = mesh.boundingSphere;
      mesh.visible = center.distanceToSquared(position) < (radius + 650) ** 2;
    }
  }
}

export function createFacadeMaterial(random, district) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 512, 512);
  const industrial = district.name === 'Industrial Sector';
  const corporate = district.name === 'Corporate Spires';
  for (let row = 0; row < 32; row++) {
    const occupancy = random() < 0.14 ? 0.08 : 0.38 + random() * 0.54;
    const gap = industrial ? 7 : corporate ? 2 : 4;
    for (let col = 0; col < 32; col++) {
      const x = col * 16 + 2;
      const y = row * 16 + gap;
      const brightness = random() < occupancy ? Math.floor(110 + random() * 145) : 0;
      const temperature = 0.95 + 0.05 * Math.sin(row * 3.1 + col * 1.7);
      ctx.fillStyle = `rgb(${brightness * temperature},${brightness},${brightness * (1.9 - temperature)})`;
      ctx.fillRect(x, y, industrial ? 14 : 12, 15 - gap);
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      ctx.fillRect(x, y, 12, random() < 0.25 ? 5 : 1);
      if (col % 4 === 0) ctx.fillRect(x - 2, row * 16, 2, 16);
      if (corporate) {
        ctx.fillStyle = '#000';
        ctx.fillRect(x + 5, y, 1, 15 - gap);
      }
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const material = new THREE.MeshStandardMaterial({
    ...facadeMaps(industrial ? 'industrial' : corporate ? 'glass' : 'concrete'),
    metalness: 1, roughness: 1, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 1.35,
    normalScale: new THREE.Vector2(0.72, 0.72),
  });
  // Sample whole floors at architectural scale rather than stretching the same
  // grid over a short podium and a 170-unit spire. Roofs sample solid cladding.
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vec3 size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      float pitch = 1.5 + mod(float(gl_InstanceID), 4.0) * 0.32;
      float span = abs(normal.x) > 0.5 ? size.z : size.x;
      vec2 cells = max(vec2(1.0), floor(vec2(span / pitch, size.y / 3.1)));
      vec2 offset = floor(instanceMatrix[3].xz + normal.xz * 7.0);
      // Four structural bays repeat under a larger 32-bay occupancy mask.
      vec2 bay = abs(normal.y) > 0.5 ? vec2(0.03125, 0.84375) : uv * cells + offset;
      vMapUv = vNormalMapUv = vRoughnessMapUv = vMetalnessMapUv = bay / 4.0;
      vEmissiveMapUv = bay / 32.0;
    `);
    // Instance color controls the lights, not the concrete and metal.
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', 'totalEmissiveRadiance *= vColor.rgb;')
      .replace('#include <emissivemap_fragment>', `
        // Only the brightest occupied windows contribute a halo.
        vec3 windowLight = texture2D(emissiveMap, vEmissiveMapUv).rgb;
        totalEmissiveRadiance *= windowLight * (1.0 + 0.85 * smoothstep(0.67, 1.0, windowLight.g));
      `);
  };
  return material;
}

export function createSignMaterial(time) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#070917';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = 'center';
  ctx.font = 'bold italic 62px monospace';
  ctx.lineWidth = 5;
  ctx.shadowColor = '#fff';
  ctx.shadowBlur = 4;
  ctx.strokeStyle = ctx.fillStyle = '#fff';
  ['NOVA', 'K-09', 'ORBIT', '24/7', 'VOLT', 'RAMEN', 'AXIS', 'ECHO'].forEach((word, i) => {
    const y = i * 128;
    ctx.strokeRect(10, y + 10, 236, 108);
    ctx.fillText(word, 128, y + 82, 208);
    ctx.fillRect(36, y + 96, 184, 3);
  });
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({ map });
  // Atlas selection and flicker require only a shared time uniform per frame.
  material.onBeforeCompile = (shader) => {
    shader.uniforms.cityTime = time;
    shader.vertexShader = `uniform float cityTime;\n${shader.vertexShader}`.replace('#include <color_vertex>', `
      #include <color_vertex>
      float phase = dot(instanceMatrix[3].xz, vec2(0.73, 1.31));
      vMapUv.y = (uv.y + mod(floor(phase), 8.0)) / 8.0;
      float t = cityTime * (2.4 + 2.8 * fract(phase));
      vColor.rgb *= 0.96 + 0.06 * sin(t + phase) - 0.15 * step(0.94, sin(2.7 * t + phase));
    `);
  };
  return material;
}
