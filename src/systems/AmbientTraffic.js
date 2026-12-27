import * as THREE from 'three';
import { trafficLanes } from './TrafficLanes.js';
import { fleetBatch, fleetMaterial } from './TrafficFleet.js';
import { createSeededRandom } from './SeededRandom.js';

const profiles = {
  'Neon Downtown': { spacing: 44, types: ['commuter', 'commuter', 'taxi', 'taxi', 'transport', 'drone'] },
  'Industrial Sector': { spacing: 70, types: ['transport', 'transport', 'transport', 'drone', 'commuter'] },
  'Corporate Spires': { spacing: 54, types: ['commuter', 'commuter', 'commuter', 'taxi', 'drone'] },
  'Night Market': { spacing: 49, types: ['taxi', 'drone', 'drone', 'transport', 'commuter'] },
};
const paints = [0xff496e, 0x479bff, 0xe4eeff, 0x9556ff, 0x36d8be, 0xff7043, 0x617493];
const levels = { off: 0, low: 1, medium: 2, high: 3 };
const range = 680;
const transform = new THREE.Object3D();
const direction = new THREE.Vector3();
const nearest = new THREE.Vector3();

function populate(lane, random) {
  const profile = profiles[lane.district];
  const count = lane.delivery ? 2 : 3 * Math.max(1, Math.round(lane.length / (3 * profile.spacing)));
  const interval = lane.duration / count;
  const start = random() * lane.duration;
  return Array.from({ length: count }, (_, i) => {
    const type = lane.delivery ? 'drone' : random.pick(profile.types);
    const paint = type === 'taxi' ? 0xffb817 : random.pick(paints);
    return {
      type, color: new THREE.Color(paint),
      size: new THREE.Vector3(0.91 + random() * 0.18, 0.87 + random() * 0.3, 0.86 + random() * 0.26),
      level: i % 3 + 1, phase: random() * Math.PI * 2,
      offset: start + interval * (i + random() * 0.22),
      nextCheck: 0, sample: 0,
    };
  });
}

// Most frames stay in the same interval. Binary search after a long
// absence, so returning to a district never requires replaying its traffic.
function locate(car, lane, time) {
  const { samples, duration } = lane;
  const clock = (time + car.offset + 0.19 * Math.sin(time * 0.71 + car.phase)) % duration;
  let i = car.sample;
  if (clock < samples[i].time || clock >= samples[i + 1].time) {
    let end = samples.length - 1;
    i = 0;
    while (end > i + 1) {
      const mid = (i + end) >> 1;
      if (samples[mid].time <= clock) i = mid;
      else end = mid;
    }
    car.sample = i;
  }
  const a = samples[i], b = samples[i + 1];
  const t = (clock - a.time) / (b.time - a.time);
  transform.position.lerpVectors(a.point, b.point, t);
  return t;
}

export class AmbientTraffic {
  constructor(scene, config, world) {
    this.time = 0;
    this.activeCount = 0;
    this.lanes = trafficLanes(world, config);
    const random = createSeededRandom(config.citySeed + 50000);
    const capacities = { commuter: 0, transport: 0, taxi: 0, drone: 0, distant: 0 };
    for (const lane of this.lanes) {
      lane.cars = populate(lane, random);
      for (const car of lane.cars) capacities[car.type]++;
      capacities.distant += lane.cars.length;
    }
    this.playerPosition = new THREE.Vector3();
    this.material = fleetMaterial(this.playerPosition);
    this.batches = {};
    for (const [type, count] of Object.entries(capacities)) {
      const mesh = fleetBatch(type, Math.max(1, count), this.material);
      this.batches[type] = mesh;
      scene.add(mesh);
    }
    this.meshes = Object.values(this.batches);
  }

  setDensity(density, position) {
    this.level = levels[density] ?? levels.medium;
    this.activeCount = 0;
    for (const lane of this.lanes) {
      lane.active = lane.cars.filter(car => car.level <= this.level);
      this.activeCount += lane.active.length;
    }
    this.update(0, position);
  }

  update(delta, position) {
    this.time += delta;
    for (const mesh of this.meshes) mesh.count = 0;
    if (!this.level) return;
    this.playerPosition.copy(position);
    for (const lane of this.lanes) {
      lane.bounds.clampPoint(position, nearest);
      if (nearest.distanceToSquared(position) > range * range) continue;
      for (const car of lane.active) {
        if (car.nextCheck > this.time) continue;
        const t = locate(car, lane, this.time);
        const distance = transform.position.distanceTo(position);
        if (distance > range) {
          // Cover even a boosting taxi approaching an express lane head-on.
          car.nextCheck = this.time + Math.min(2, (distance - range) / 290);
          continue;
        }
        const a = lane.samples[car.sample], b = lane.samples[car.sample + 1];
        direction.lerpVectors(a.direction, b.direction, t).normalize();
        const distant = distance > 285;
        const bank = THREE.MathUtils.lerp(a.bank, b.bank, t);
        transform.rotation.set(Math.asin(direction.y), Math.atan2(-direction.x, -direction.z), bank, 'YXZ');
        // Fade into the existing fog well before recycling the render slot.
        const scale = 1 - THREE.MathUtils.smoothstep(distance, 520, range);
        if (scale <= 0) continue;
        transform.scale.copy(car.size).multiplyScalar(scale);
        if (distant) {
          const factor = car.type === 'drone' ? 0.52 : car.type === 'transport' ? 1.42 : 1;
          transform.scale.multiplyScalar(factor);
        }
        transform.updateMatrix();
        const mesh = this.batches[distant ? 'distant' : car.type];
        mesh.setMatrixAt(mesh.count, transform.matrix);
        mesh.setColorAt(mesh.count++, car.color);
      }
    }
    for (const mesh of this.meshes) {
      if (!mesh.count) continue;
      for (const attribute of [mesh.instanceMatrix, mesh.instanceColor]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, mesh.count * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    }
  }

  dispose() {
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.material.dispose();
  }
}
