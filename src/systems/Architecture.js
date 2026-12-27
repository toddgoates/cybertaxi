import * as THREE from 'three';
import { neonColor } from './Neon.js';

const STYLES = {
  'Neon Downtown': ['stepped', 'round', 'tapered', 'fork', 'cantilever', 'hex'],
  'Industrial Sector': ['stepped', 'hex', 'round', 'cantilever', 'fork', 'cantilever'],
  'Corporate Spires': ['round', 'tapered', 'hex', 'fork', 'stepped', 'tapered'],
  'Night Market': ['stepped', 'cantilever', 'round', 'fork', 'cantilever', 'hex'],
};

const LANDMARKS = {
  'Neon Downtown': 'gate',
  'Industrial Sector': 'reactor',
  'Corporate Spires': 'spire',
  'Night Market': 'pagoda',
};

// Reserve the entire vertical projection of the traffic loops, including
// their closing segments. Traffic uses several altitude offsets per route.
export function planArchitecture(lots, paths, reserved, blimps) {
  const lanes = paths.flatMap(({ waypoints }) => waypoints.map((start, i) => {
    const end = waypoints[(i + 1) % waypoints.length];
    return new THREE.Box2().setFromPoints([
      new THREE.Vector2(start.x, start.z), new THREE.Vector2(end.x, end.z),
    ]).expandByScalar(12);
  }));
  const byCell = new Map();
  const landmarks = new Map();
  const cell = (lot, dx = 0, dz = 0) => `${lot.district}:${lot.column + dx}:${lot.row + dz}`;
  for (const lot of lots) {
    const { x, z, width, depth } = lot.base;
    lot.reserved = reserved.some((point) => point.equals(lot.position));
    const footprint = new THREE.Box2().setFromCenterAndSize(new THREE.Vector2(x, z),
      new THREE.Vector2(width + 6, depth + 6));
    lot.restricted = lanes.some((lane) => lane.intersectsBox(footprint))
      || blimps.some(({ position }) => Math.hypot(x - position.x, z - position.z) < 50);
    if (lot.reserved || lot.restricted) continue;
    byCell.set(cell(lot), lot);
    // One prominent, broad site per district, away from landing approaches.
    const score = lot.height * Math.min(width, depth);
    if (score > (landmarks.get(lot.district)?.score ?? 0)) landmarks.set(lot.district, { lot, score });
  }
  for (const { lot } of landmarks.values()) lot.landmark = LANDMARKS[lot.district];

  const bridges = [];
  for (const lot of byCell.values()) {
    if (lot.landmark || lot.bridgeY || lot.height < 46 || lot.random() > 0.13) continue;
    const options = [byCell.get(cell(lot, 1)), byCell.get(cell(lot, 0, 1))];
    if (lot.random() < 0.5) options.reverse();
    for (const other of options) {
      if (!other || other.landmark || other.bridgeY || other.height < 46) continue;
      const a = lot.base;
      const b = other.base;
      const span = new THREE.Box2().setFromPoints([
        new THREE.Vector2(a.x, a.z), new THREE.Vector2(b.x, b.z),
      ]).expandByScalar(4);
      if (lanes.some((lane) => lane.intersectsBox(span))) continue;
      const y = Math.max(34, Math.min(a.height, b.height) * lot.random.range(0.43, 0.65));
      lot.bridgeY = other.bridgeY = y;
      bridges.push({ a, b, y, facade: lot.facade, color: lot.random.pick(lot.profile.palette) });
      break;
    }
  }
  return bridges;
}

export function addBridge(batch, { a, b, y, facade, color }, guide) {
  const x = (a.x + b.x) / 2;
  const z = (a.z + b.z) / 2;
  const yaw = Math.atan2(b.x - a.x, b.z - a.z);
  const length = Math.hypot(b.x - a.x, b.z - a.z) - 5;
  const trim = 0x384865;
  const light = neonColor(color, 1.65);
  batch.add(facade, color, x, y, z, 4.4, 3.5, length, yaw);
  for (const sign of [-1, 1]) {
    batch.add(batch.metal, trim, x, y + sign * 1.95, z, 5.2, 0.5, length, yaw);
    batch.add(batch.neon, light, x, y + sign * 1.63, z, 4.9, 0.16, length, yaw);
    batch.decorate(guide, light, x + sign * Math.cos(yaw) * 2.43, y, z - sign * Math.sin(yaw) * 2.43,
      7, 1.65, 1, yaw + sign * Math.PI / 2, batch.plane);
  }
  for (let t = -length / 2 + 6; t < length / 2; t += 7) {
    batch.add(batch.metal, trim, x + Math.sin(yaw) * t, y, z + Math.cos(yaw) * t, 4.8, 3.6, 0.36, yaw);
  }
}

// Dimensions are local to the existing plot. Each section describes a
// facade, with the highest occupied roof returned last for equipment.
export function towerSections(batch, lot, accent, trim) {
  const { base, random, landmark, bridgeY, restricted, reserved } = lot;
  const { x, z } = base;
  const width = base.width * (restricted && !reserved ? 0.8 : 1);
  const depth = base.depth * (restricted && !reserved ? 0.8 : 1);
  const height = base.height * (reserved || bridgeY || landmark ? 1 : random.range(0.78, 1));
  const style = reserved ? 'station' : landmark || random.pick(STYLES[lot.district]);
  const sections = [];
  function section(bottom, top, w, d, geometry = batch.box, dx = 0, dz = 0) {
    sections.push({ x: x + dx, z: z + dz, width: w, depth: d, bottom, top, geometry });
  }
  const start = bridgeY ? bridgeY + 4 : 0;
  if (start) section(0, start, width, depth);
  const rise = height - start;
  const split = start + rise * random.range(0.32, 0.48);
  const dir = random() < 0.5 ? -1 : 1;
  if (style === 'round' || style === 'hex' || style === 'reactor') {
    const shape = style === 'hex' ? batch.hex : batch.round;
    if (style === 'reactor') {
      section(0, height * 0.28, width, depth);
      section(height * 0.28, height, width * 0.78, depth * 0.78, shape);
      for (const sx of [-1, 1]) {
        const px = x + sx * width * 0.41;
        const h = height + 16 + sx * 5;
        batch.add(batch.metal, trim, px, h / 2, z, 4, h, 4, 0, batch.cylinder);
        for (let j = 0; j < 3; j++) batch.add(batch.neon, accent, px, h - j * 2, z, 3.85, 0.55, 3.85, 0, batch.round);
      }
    } else {
      section(start, height, width, depth, shape);
    }
  } else if (style === 'tapered' || style === 'spire') {
    section(start, height, width, depth, batch.tapered);
    if (style === 'spire') {
      section(height, height + 16, width * 0.44, depth * 0.44, batch.hex);
      for (const sx of [-1, 1]) {
        batch.add(batch.neon, accent, x + sx * 0.9, height + 26, z, 0.42, 22, 0.42);
      }
    }
  } else if (style === 'fork' || style === 'gate') {
    section(start, split, width, depth);
    const gate = style === 'gate';
    const top = height + (gate ? 24 : 0);
    if (gate) {
      // Leave a flyable opening between the piers, including their trim.
      const pier = width * 0.28;
      const span = 12 + 2 * pier;
      for (const side of [-1, 1]) {
        section(split, top, pier, depth * 0.82, batch.box, side * (span - pier) / 2);
      }
      batch.add(batch.metal, trim, x, top - 5, z, span + 2, 6, depth * 0.74);
      batch.add(batch.neon, accent, x, top - 8, z, span + 2.2, 0.35, depth * 0.76);
    } else {
      section(split, split + (height - split) * random.range(0.48, 0.83),
        width * 0.38, depth * 0.73, batch.box, -dir * width * 0.31, depth * 0.11);
      section(split, top, width * 0.4, depth * 0.82, batch.box, dir * width * 0.3, -depth * 0.09);
    }
  } else if (style === 'cantilever' && rise > 17) {
    // Recessed transfer floor, perimeter columns and offset upper block.
    const gap = Math.min(6, rise * 0.18);
    section(start, split, width * 0.84, depth * 0.88);
    section(split, split + gap, width * 0.58, depth * 0.58);
    section(split + gap, height, width * 0.91, depth * 0.94, batch.box, width * dir * 0.08);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        batch.add(batch.metal, trim, x + sx * width * 0.34, split + gap / 2, z + sz * depth * 0.38, 0.78, gap, 0.78);
      }
    }
  } else if (style === 'pagoda') {
    for (let i = 0; i < 5; i++) {
      const w = width * (1 - i * 0.14);
      const d = depth * (1 - i * 0.14);
      const top = (height + 18) * (i + 1) / 5;
      section((height + 18) * i / 5, top, w, d);
      batch.add(batch.metal, trim, x, top - 1, z, w + 5, 1.6, d + 5);
      batch.add(batch.neon, accent, x, top - 1.9, z, w + 5.2, 0.3, d + 5.2);
    }
  } else {
    const steps = rise > 68 ? 3 : rise > 26 ? 2 : 1;
    for (let i = 0; i < steps; i++) {
      const scale = 1 - i * (reserved ? 0.08 : 0.15);
      const shift = reserved ? 0 : i * dir * 0.055;
      section(start + rise * i / steps, start + rise * (i + 1) / steps,
        width * scale, depth * scale, batch.box, width * shift, -depth * shift);
    }
  }
  return sections;
}
