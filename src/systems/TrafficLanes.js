import * as THREE from 'three';

const { clamp, smoothstep } = THREE.MathUtils;

// Index the actual skyline once at startup, including bridges and blimps.
// Use conservative clearance for wings, corners and interpolation between samples.
function clearanceTest(colliders) {
  const cells = new Map();
  const cell = (v) => Math.floor(v / 64);
  const key = (x, z) => `${x}:${z}`;
  for (const { min, max } of colliders) {
    const box = new THREE.Box3(min.clone(), max.clone()).expandByScalar(6);
    for (let x = cell(box.min.x); x <= cell(box.max.x); x++) {
      for (let z = cell(box.min.z); z <= cell(box.max.z); z++) {
        const id = key(x, z);
        if (!cells.has(id)) cells.set(id, []);
        cells.get(id).push(box);
      }
    }
  }
  return (point) => !cells.get(key(cell(point.x), cell(point.z)))?.some(box => box.containsPoint(point));
}

// Bake position, heading, bank and travel time. A shared clock per circuit
// lets every pilot slow for the same bend without piling up or overtaking.
function circuit(x, z, w, d, y, radius, speed, reverse, clear, pad) {
  const path = new THREE.Path();
  path.moveTo(-w + radius, -d);
  path.lineTo(w - radius, -d);
  path.quadraticCurveTo(w, -d, w, -d + radius);
  path.lineTo(w, d - radius);
  path.quadraticCurveTo(w, d, w - radius, d);
  path.lineTo(-w + radius, d);
  path.quadraticCurveTo(-w, d, -w, d - radius);
  path.lineTo(-w, -d + radius);
  path.quadraticCurveTo(-w, -d, -w + radius, -d);
  const count = Math.ceil(path.getLength() / 3);
  const points = path.getSpacedPoints(count).slice(0, count);
  if (reverse) points.reverse();
  const positions = [];
  for (const p of points) {
    const position = new THREE.Vector3(x + p.x, y, z + p.y);
    if (pad) {
      // Peel away from the rooftop circuit, slow almost to a hover over
      // the pad, then climb back into the lane on the opposite approach.
      const approach = 1 - smoothstep(Math.hypot(position.x - pad.x, position.z - pad.z), 19, 95);
      position.z += (pad.z - position.z) * approach;
      position.y -= (y - pad.y - 4) * approach;
    }
    if (!clear(position)) return null;
    positions.push(position);
  }
  const at = i => positions[(i + count) % count];
  const samples = [];
  let duration = 0;
  for (let i = 0; i < count; i++) {
    const point = at(i);
    const incoming = new THREE.Vector3().subVectors(point, at(i - 5)).normalize();
    const outgoing = new THREE.Vector3().subVectors(at(i + 5), point).normalize();
    const turn = clamp(incoming.z * outgoing.x - incoming.x * outgoing.z, -1, 1);
    const direction = new THREE.Vector3().subVectors(at(i + 1), at(i - 1)).normalize();
    const approachSpeed = pad ? 0.1 + 0.9 * smoothstep(point.distanceTo(pad), 6, 80) : 1;
    samples.push({ point, direction, bank: turn * 0.32, time: duration });
    duration += point.distanceTo(at(i + 1)) / (speed * (1 - 0.52 * Math.abs(turn)) * approachSpeed);
  }
  samples.push({ ...samples[0], time: duration });
  return { samples, duration, length: path.getLength(), bounds: new THREE.Box3().setFromPoints(positions) };
}

export function trafficLanes(world, config) {
  const clear = clearanceTest(world.colliders);
  const step = config.districtSize / 20;
  const lanes = [];
  function add(district, x, z, w, d, y, radius, speed, reverse, pad) {
    const lane = circuit(x, z, w, d, y, radius, speed, reverse, clear, pad);
    if (lane) lanes.push({ ...lane, district, delivery: Boolean(pad) });
    return Boolean(lane);
  }
  for (const { name, position: { x, z } } of world.districtAnchors) {
    // Two-way trunk corridors in the wide, unbuilt central avenues.
    for (const [offset, height, speed] of [[12, 26, 29], [23, 66, 43]]) {
      add(name, x, z, offset, 8.5 * step, height, offset, speed, false);
      add(name, x, z, 8.5 * step, offset, height + 13, offset, speed + 3, true);
    }
    // Local streets run halfway between rows of plots. Try another
    // flight level if a bridge crosses the preferred altitude.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        for (const reverse of [false, true]) {
          for (const height of reverse ? [54, 72, 91] : [17, 32, 45]) {
            if (add(name, x + sx * 4.5 * step, z + sz * 4.5 * step, 3 * step, 3 * step,
              height, 14, reverse ? 35 : 23, reverse)) break;
          }
        }
      }
    }
    // Express services link neighboring districts across their boundaries.
    if (x < 0) add(name, 0, z, config.districtSpacing + 7.5 * step, 17, 105, 17, 51, false);
    if (z < 0) add(name, x, 0, 17, config.districtSpacing + 7.5 * step, 119, 17, 48, true);
  }
  for (const { position: pad } of world.energyStations) {
    const district = world.getDistrictName(pad);
    for (const side of [1, -1]) {
      if (add(district, pad.x, pad.z + side * 76, 156, 58, pad.y + 30, 28, 24, side < 0, pad)) break;
    }
  }
  return lanes;
}
