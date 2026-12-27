import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { finishMaps, lensMap, paintMaps } from './SurfaceMaps.js';
import { neonColor } from './Neon.js';

// Local axes: nose -Z, exhaust +Z. The sign and fleet plates are printed
// on backlit lenses so their lettering stays dark against the glow.
function placard(text, background, ink) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = ink;
  ctx.font = '900 128px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(text, 256, 110, 460);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshStandardMaterial({
    map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 1.35, roughness: 0.3,
  });
}

// A single continuous smoked canopy, narrower at the roof and swept back
// more steeply at the windshield than at the rear hatch.
function canopy() {
  const geometry = new RoundedBoxGeometry(3.08, 0.98, 3.85, 4, 0.29);
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) / 0.98 + 0.5;
    p.setX(i, p.getX(i) * (1 - 0.21 * t));
    p.setZ(i, p.getZ(i) * (1 - 0.44 * t) + 0.1 * t);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export function buildTaxiBody(visual) {
  const paint = new THREE.MeshPhysicalMaterial({
    ...paintMaps, normalScale: new THREE.Vector2(0.33, 0.33),
    color: 0xffb516, emissive: 0xff8505, emissiveIntensity: 0.1,
    metalness: 0.8, roughness: 0.86, clearcoat: 0.9, clearcoatRoughness: 0.16,
  });
  const metal = (color, metalness, roughness) => new THREE.MeshStandardMaterial({
    ...finishMaps, normalScale: new THREE.Vector2(0.28, 0.28), color, metalness, roughness,
  });
  const graphite = metal(0x263144, 0.68, 0.48);
  const steel = metal(0x9cafbd, 0.86, 0.34);
  const rubber = metal(0x090e19, 0.06, 0.94);
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x112943, emissive: 0x0c4169, emissiveIntensity: 0.28,
    metalness: 0.35, roughness: 0.095, ior: 1.55, clearcoat: 1, clearcoatRoughness: 0.06,
  });
  const lamp = (color, brightness) => new THREE.MeshStandardMaterial({
    color: 0x151c29, emissive: neonColor(color, brightness), roughness: 0.19,
  });
  const tail = lamp(0xff1656, 1.4);
  const head = lamp(0xaff6ff, 3);
  head.emissiveMap = lensMap;
  const cyan = lamp(0x26dfff, 1.15);
  const core = lamp(0x44dcff, 2.6);
  const sign = placard('TAXI', '#ffdf66', '#080e1a');
  const plate = placard('CT–07', '#071426', '#9ae8ff');

  // Bake all rigid pieces in taxi space, one draw per finish. Moving
  // effects stay separate so banking and boost animations remain independent.
  const batches = new Map();
  function part(material, geometry, x, y, z, rx = 0, ry = 0, rz = 0) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
    g.translate(x, y, z);
    if (!batches.has(material)) batches.set(material, []);
    batches.get(material).push(g);
  }
  function panel(material, x, y, z, w, h, d, radius = 0, rx = 0, rz = 0) {
    const geometry = radius
      ? new RoundedBoxGeometry(w, h, d, radius > 0.1 ? 2 : 1, radius)
      : new THREE.BoxGeometry(w, h, d);
    part(material, geometry, x, y, z, rx, 0, rz);
  }
  function ring(material, x, y, z, radius, tube, yaw = 0) {
    part(material, new THREE.TorusGeometry(radius, tube, 6, 32), x, y, z, 0, yaw);
  }
  function disk(material, x, y, z, radius, depth, side = false) {
    part(material, new THREE.CylinderGeometry(radius, radius, depth, 32),
      x, y, z, side ? 0 : Math.PI / 2, 0, side ? Math.PI / 2 : 0);
  }

  // Armored sill, sloping bonnet, shoulder line and inset engine deck.
  panel(graphite, 0, -0.18, 0, 4.18, 0.52, 7.55, 0.22);
  panel(paint, 0, 0.27, -0.12, 4.18, 0.74, 7.34, 0.26);
  panel(paint, 0, 0.61, -2.77, 3.54, 0.49, 2.33, 0.19, -0.19);
  panel(graphite, 0, 0.65, -0.08, 3.35, 0.39, 4.18, 0.18);
  part(glass, canopy(), 0, 1.23, -0.12);
  panel(graphite, 0, 1.7, -0.02, 2.55, 0.15, 2.27, 0.07);
  panel(paint, 0, 1.76, -0.02, 2.49, 0.13, 2.19, 0.06);
  panel(graphite, 0, 1.44, 1.52, 0.19, 0.52, 1.46, 0.085, 0.37);
  panel(paint, 0, 1.63, 1.52, 0.21, 0.11, 1.49, 0.05, 0.37);
  panel(graphite, 0, 1.89, 0, 1.6, 0.22, 0.64, 0.1);
  panel(graphite, 0, 2.07, 0, 1.49, 0.45, 0.49, 0.095);
  panel(graphite, 0, 0.64, 2.68, 2.93, 0.34, 1.88, 0.14);
  panel(rubber, 0, 0.81, 2.65, 2.54, 0.05, 1.34);
  for (let i = 0; i < 6; i++) {
    panel(graphite, 0, 0.85, 2.1 + i * 0.21, 2.46, 0.065, 0.15, 0.02, -0.32);
  }
  panel(paint, 0, 0.81, 3.48, 3.82, 0.22, 0.45, 0.1);
  panel(graphite, 0, 0.24, 3.66, 3.99, 0.94, 0.38, 0.17);
  panel(rubber, 0, -0.28, 3.57, 3.84, 0.32, 0.68, 0.13);
  panel(graphite, 0, 0.1, -3.87, 3.88, 0.54, 0.56, 0.17);
  panel(rubber, 0, 0.19, -4.14, 1.63, 0.26, 0.06);
  for (let i = -3; i <= 3; i++) panel(steel, i * 0.21, 0.19, -4.18, 0.035, 0.23, 0.045);
  panel(steel, 0, 0.16, 3.86, 0.94, 0.29, 0.055, 0.025);
  part(plate, new THREE.PlaneGeometry(0.88, 0.235), 0, 0.16, 3.89);
  panel(tail, 0, 0.63, 3.86, 1.18, 0.066, 0.06, 0.025);

  for (const s of [-1, 1]) {
    const yaw = s * Math.PI / 2;
    part(sign, new THREE.PlaneGeometry(1.32, 0.35), 0, 2.07, s * 0.247, 0, s > 0 ? 0 : Math.PI);
    panel(cyan, s * 0.745, 2.07, 0, 0.034, 0.25, 0.31);
    // Window posts, quarter panels and checker belt.
    panel(graphite, s * 1.395, 1.23, 0.16, 0.11, 1.02, 0.13, 0.035, 0, s * 0.32);
    panel(paint, s * 1.42, 1.22, 1.28, 0.17, 1.23, 0.2, 0.07, -0.65, s * 0.27);
    panel(paint, s * 1.76, 0.66, 2.55, 0.69, 0.52, 2.22, 0.2);
    panel(paint, s * 1.79, 0.54, -2.59, 0.61, 0.51, 2.37, 0.19);
    panel(graphite, s * 2.06, -0.13, 0, 0.24, 0.39, 6.53, 0.1);
    panel(cyan, s * 2.185, -0.11, 0, 0.04, 0.055, 3.28);
    for (const z of [-0.85, 0.8]) {
      panel(paint, s * 2.09, 0.35, z, 0.105, 0.7, 1.61, 0.05);
      panel(graphite, s * 2.15, 0.55, z + 0.47, 0.05, 0.077, 0.38, 0.024);
    }
    for (let i = 0; i < 20; i++) {
      panel(rubber, s * 2.146, 0.18 + (i % 2) * 0.155, -1.49 + i * 0.155, 0.012, 0.155, 0.155);
    }
    part(plate, new THREE.PlaneGeometry(0.64, 0.17), s * 2.15, 0.55, -0.98, 0, yaw);
    panel(graphite, s * 1.67, 0.98, -1.13, 0.53, 0.21, 0.39, 0.1);
    panel(glass, s * 1.7, 0.99, -0.94, 0.37, 0.135, 0.042, 0.02);
    // Hood scoops follow the slope of the bonnet; the lower black throat
    // sits inside a raised lip rather than on top of the grille.
    panel(graphite, s * 1.19, 0.885, -2.74, 0.54, 0.15, 1.07, 0.07, -0.19);
    panel(rubber, s * 1.19, 0.8, -3.275, 0.41, 0.083, 0.025, 0, -0.19);
    panel(steel, s * 1.19, 0.805, -3.29, 0.38, 0.015, 0.022);
    panel(graphite, s * 1.78, 0.918, 2.55, 0.51, 0.1, 1.57, 0.04);
    panel(rubber, s * 1.78, 0.965, 2.55, 0.42, 0.01, 1.45);
    for (let j = 0; j < 7; j++) {
      panel(steel, s * 1.78, 0.985, 1.98 + j * 0.19, 0.37, 0.034, 0.08, 0, -0.35);
    }
    // Recessed hubs and illuminated hover nozzles.
    for (const z of [-2.55, 2.45]) {
      disk(rubber, s * 1.95, -0.18, z, 0.68, 0.5, true);
      disk(graphite, s * 2.2, -0.18, z, 0.52, 0.05, true);
      ring(steel, s * 2.22, -0.18, z, 0.51, 0.035, yaw);
      ring(cyan, s * 2.23, -0.18, z, 0.35, 0.032, yaw);
      disk(steel, s * 2.23, -0.18, z, 0.19, 0.06, true);
      const liftZ = Math.sign(z) * 1.7;
      part(graphite, new THREE.CylinderGeometry(0.48, 0.39, 0.23, 24), s * 1.2, -0.46, liftZ);
      part(cyan, new THREE.TorusGeometry(0.32, 0.045, 6, 24), s * 1.2, -0.58, liftZ, Math.PI / 2);
    }
    panel(rubber, s * 1.29, 0.49, -3.91, 1.19, 0.34, 0.32, 0.13);
    for (let j = 0; j < 3; j++) {
      panel(head, s * (0.95 + j * 0.34), 0.5, -4.075, 0.29, 0.17, 0.064, 0.03);
      panel(tail, s * (0.79 + j * 0.39), 0.69, 3.85, 0.33, 0.13, 0.12, 0.05);
    }
    panel(tail, s * 1.89, 0.55, 3.74, 0.15, 0.41, 0.24, 0.07);
    // Nested exhaust bells, stator vanes and a separate HDR plasma core.
    const x = s * 1.05;
    disk(graphite, x, 0.12, 3.81, 0.54, 0.39);
    disk(rubber, x, 0.12, 4.01, 0.45, 0.04);
    ring(steel, x, 0.12, 4.035, 0.47, 0.057);
    ring(core, x, 0.12, 4.045, 0.36, 0.029);
    for (let j = 0; j < 12; j++) {
      const a = j * Math.PI / 6;
      panel(steel, x + Math.cos(a) * 0.23, 0.12 + Math.sin(a) * 0.23, 4.05,
        0.18, 0.043, 0.075, 0, 0, a + 0.35);
    }
    disk(core, x, 0.12, 4.06, 0.13, 0.062);
    for (let j = 0; j < 3; j++) panel(graphite, s * (0.12 + 0.15 * j), -0.37, 3.75, 0.06, 0.32, 0.56);
  }
  for (const [material, parts] of batches) {
    visual.add(new THREE.Mesh(mergeGeometries(parts), material));
  }
  return { core, tail };
}
