import * as THREE from 'three';
import { facadeMaps, finishMaps } from './SurfaceMaps.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const DISH_SPEED = 0.18;

// Matching CPU and GPU rates let collision tests rotate just the dish in
// contact, rather than rewriting all rooftop instance matrices every frame.
function rotorMaterial(metal, time, speed) {
  const material = metal.clone();
  material.defines = { ...material.defines, ROTOR_SPEED: speed.toFixed(2) };
  material.onBeforeCompile = shader => {
    shader.uniforms.cityTime = time;
    shader.vertexShader = `uniform float cityTime;\n${shader.vertexShader}`
      .replace('#include <beginnormal_vertex>', `
        #include <beginnormal_vertex>
        float rate = 1.0 + 0.1 * mod(abs(floor(instanceMatrix[3].x)), 11.0);
        float angle = cityTime * ROTOR_SPEED * rate;
        mat2 spin = mat2(cos(angle), -sin(angle), sin(angle), cos(angle));
        objectNormal.xz = spin * objectNormal.xz;
      `)
      .replace('#include <begin_vertex>', `
        #include <begin_vertex>
        transformed.xz = spin * transformed.xz;
      `);
  };
  return material;
}

function animatedTrim(time) {
  const material = new THREE.MeshBasicMaterial();
  material.onBeforeCompile = shader => {
    shader.uniforms.cityTime = time;
    shader.vertexShader = `uniform float cityTime; varying vec2 chase;\n${shader.vertexShader}`
      .replace('#include <color_vertex>', `
        #include <color_vertex>
        vec3 center = instanceMatrix[3].xyz;
        float seed = fract(dot(center.xz, vec2(0.311, 0.719)));
        float phase = cityTime * (0.84 + seed * 0.42) + 31.0 * seed;
        float height = length(instanceMatrix[1].xyz);
        float span = max(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz));
        chase = vec2(0.0);
        if (span < 1.0 && height < 1.0) {
          // A slow, rounded aviation beacon, never a hard on/off strobe.
          vColor.rgb *= 0.17 + 0.83 * smoothstep(0.15, 1.0, sin(phase * 1.95));
        } else {
          vColor.rgb *= 0.89 + 0.09 * sin(phase - center.y * 0.12);
          if (height > 9.0 && seed < 0.55) chase = vec2(position.y - phase * 0.15, 1.0);
        }
      `);
    shader.fragmentShader = `varying vec2 chase;\n${shader.fragmentShader}`
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        float band = 1.0 - smoothstep(0.0, 0.15, abs(fract(chase.x) - 0.5));
        diffuseColor.rgb *= 1.0 + chase.y * (0.34 * band - 0.08);
      `);
  };
  return material;
}

function towerShapes() {
  const box = new THREE.BoxGeometry();
  const tapered = new THREE.BoxGeometry();
  const vertices = tapered.attributes.position;
  for (let i = 0; i < vertices.count; i++) {
    if (vertices.getY(i) > 0) {
      vertices.setX(i, vertices.getX(i) * 0.54);
      vertices.setZ(i, vertices.getZ(i) * 0.54);
    }
  }
  tapered.computeVertexNormals();
  const round = new THREE.CylinderGeometry(0.5, 0.5, 1, 16);
  const hex = new THREE.CylinderGeometry(0.5, 0.5, 1, 6);
  for (const geometry of [box, tapered, round, hex]) {
    const wrap = new Float32Array(geometry.attributes.position.count);
    if (geometry === round || geometry === hex) wrap.fill(1);
    geometry.setAttribute('wrapFacade', new THREE.BufferAttribute(wrap, 1));
  }
  return { box, tapered, round, hex };
}

// Keep batches local so Three can frustum-cull blocks behind the camera.
export class CityInstances {
  constructor(time) {
    this.time = time;
    Object.assign(this, towerShapes());
    this.cylinder = new THREE.CylinderGeometry(0.46, 0.5, 1, 10);
    this.dish = new THREE.LatheGeometry([
      new THREE.Vector2(0, -0.2), new THREE.Vector2(0.28, -0.14),
      new THREE.Vector2(0.5, 0.08), new THREE.Vector2(0.48, 0.13),
      new THREE.Vector2(0.26, -0.06), new THREE.Vector2(0, -0.12),
    ], 12).rotateX(0.65);
    this.plane = new THREE.PlaneGeometry();
    this.metal = new THREE.MeshStandardMaterial({
      ...finishMaps, normalScale: new THREE.Vector2(0.32, 0.32), roughness: 0.56, metalness: 0.72,
    });
    // Pure light strips use HDR instance colors directly, without a lighting pass.
    this.neon = animatedTrim(time);
    this.dishMetal = rotorMaterial(this.metal, time, DISH_SPEED);
    this.fanMetal = rotorMaterial(this.metal, time, 1.6);
    this.fan = mergeGeometries([0, 1, 2].map(i =>
      new THREE.BoxGeometry(0.96, 1, 0.13).rotateY(i * Math.PI / 3)));
    this.batches = new Map();
    this.detailMeshes = [];
    this.transform = new THREE.Object3D();
  }

  // One broad-phase entry (and one impact cooldown) per structure. Keep
  // the original plot separately for missions and lightning exposure.
  structure(type, plot, build) {
    const collider = Object.assign(new THREE.Box3(), { type, plot, parts: [] });
    this.structureCollider = collider;
    try {
      build();
    } finally {
      this.structureCollider = null;
    }
    return collider;
  }

  // Decorations are projections or thin details inside existing housings.
  // Group these sparse features by district instead of one draw per roof.
  decorate(material, ...args) {
    this.addInstance(false, material, ...args);
  }

  add(...args) {
    this.addInstance(true, ...args);
  }

  addInstance(solid, material, color, x, y, z, width, height, depth, yaw = 0, geometry = this.box, pitch = 0) {
    const block = solid || material === this.neon ? 350 : 1120;
    const key = `${Math.floor(x / block)},${Math.floor(z / block)},${geometry.id},${material.id}`;
    if (!this.batches.has(key)) this.batches.set(key, { geometry, material, instances: [] });
    const transform = this.transform;
    transform.position.set(x, y, z);
    transform.scale.set(width, height, depth);
    transform.rotation.set(pitch, yaw, 0, 'YXZ');
    transform.updateMatrix();
    const matrix = transform.matrix.clone();
    this.batches.get(key).instances.push({ matrix, color: new THREE.Color(color) });
    if (solid && this.structureCollider) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const part = geometry.boundingBox.clone().applyMatrix4(matrix);
      // Axis-aligned boxes need no triangle test. Other pieces reuse the
      // instance transform and shared geometry, not a copy of its vertices.
      if (geometry !== this.box || pitch !== 0 || Math.abs(Math.sin(2 * yaw)) > 1e-6) {
        part.shape = { geometry, matrix, convex: geometry !== this.dish && geometry !== this.plane };
        if (geometry === this.dish) {
          const rate = 1 + 0.1 * (Math.abs(Math.floor(Math.fround(x))) % 11);
          part.shape.spin = { time: this.time, speed: rate * DISH_SPEED };
          const reach = width * 0.52;
          part.min.setX(x - reach).setZ(z - reach);
          part.max.setX(x + reach).setZ(z + reach);
        }
      }
      this.structureCollider.union(part);
      this.structureCollider.parts.push(part);
    }
  }

  flush(group) {
    for (const { geometry, material, instances } of this.batches.values()) {
      const mesh = new THREE.InstancedMesh(geometry, material, instances.length);
      instances.forEach(({ matrix, color }, index) => {
        mesh.setMatrixAt(index, matrix);
        mesh.setColorAt(index, color);
      });
      mesh.computeBoundingSphere();
      if (material === this.metal || material === this.neon || geometry === this.plane
        || geometry === this.dish || geometry === this.fan) {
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

export function createFacadeMaterial(random, district, time) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 512, 512);
  const { surface } = district;
  const industrial = surface.type === 'industrial';
  const glass = surface.type === 'glass';
  for (let row = 0; row < 32; row++) {
    const occupancy = random() < 0.14 ? 0.08 : 0.38 + random() * 0.54;
    const gap = industrial ? 7 : glass ? 2 : 4;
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
      if (glass) {
        ctx.fillStyle = '#000';
        ctx.fillRect(x + 5, y, 1, 15 - gap);
      }
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const material = new THREE.MeshStandardMaterial({
    ...facadeMaps(surface.type), color: surface.tint,
    metalness: surface.metalness, roughness: surface.roughness,
    emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 1.35,
    normalScale: new THREE.Vector2(0.72, 0.72),
  });
  // Sample whole floors at architectural scale rather than stretching the same
  // grid over a short podium and a 170-unit spire. Roofs sample solid cladding.
  material.onBeforeCompile = (shader) => {
    shader.uniforms.cityTime = time;
    shader.uniforms.bayScale = { value: new THREE.Vector2(...surface.bays) };
    shader.vertexShader = `attribute float wrapFacade; uniform vec2 bayScale;
      varying float panelStyle;
      ${shader.vertexShader}`.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vec3 size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      panelStyle = fract(dot(instanceMatrix[3].xz, vec2(0.37, 0.71)));
      float pitch = 1.28 + floor(panelStyle * 5.0) * 0.48;
      float span = abs(normal.x) > 0.5 ? size.z : size.x;
      // Cylinder UVs cover the entire perimeter; varying the offset with
      // the normal would shear the window rows around curved walls.
      span = mix(span, 1.57 * (size.x + size.z), wrapFacade);
      float floorHeight = mix(2.55, 4.3, fract(panelStyle * 7.0));
      vec2 cells = max(vec2(1.0), floor(vec2(span / pitch, size.y / floorHeight) / bayScale));
      vec2 offset = floor(instanceMatrix[3].xz + (1.0 - wrapFacade) * normal.xz * 7.0);
      // Four structural bays repeat under a larger 32-bay occupancy mask.
      vec2 bay = abs(normal.y) > 0.5 ? vec2(0.03125, 0.84375) : uv * cells + offset;
      vMapUv = vNormalMapUv = vRoughnessMapUv = vMetalnessMapUv = bay / 4.0;
      vEmissiveMapUv = bay / 32.0;
    `);
    // Instance color controls the lights, not the concrete and metal.
    shader.fragmentShader = `uniform float cityTime; varying float panelStyle;\n${shader.fragmentShader}`
      .replace('#include <color_fragment>', 'totalEmissiveRadiance *= vColor.rgb;')
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        roughnessFactor *= mix(0.64, 1.12, panelStyle);
        diffuseColor.rgb *= mix(vec3(0.55, 0.76, 1.05), vec3(1.33, 1.16, 0.95), panelStyle);
      `)
      .replace('#include <emissivemap_fragment>', `
        // Only the brightest occupied windows contribute a halo.
        vec3 windowLight = texture2D(emissiveMap, vEmissiveMapUv).rgb;
        vec2 cell = floor(vEmissiveMapUv * 32.0);
        if (panelStyle < 0.22 && mod(cell.x, 3.0) == 0.0) windowLight *= 0.09;
        if (panelStyle > 0.75 && mod(cell.y, 4.0) == 0.0) windowLight *= 0.05;
        // Stable per-room schedules: only a small fraction of lit rooms
        // change occupancy, with a soft transition over roughly a second.
        float room = fract(dot(cell, vec2(0.1031, 0.13787)) + panelStyle);
        room = fract(room * (room + 31.32) * (room + 0.73));
        if (room < 0.14) {
          float cycle = fract(cityTime * (0.012 + room * 0.11) + room * 93.0);
          float vacant = 1.0 - smoothstep(0.13, 0.155, abs(cycle - 0.5));
          windowLight *= 1.0 - 0.98 * vacant;
        }
        totalEmissiveRadiance *= windowLight * (1.0 + 0.85 * smoothstep(0.67, 1.0, windowLight.g));
      `);
  };
  return material;
}
