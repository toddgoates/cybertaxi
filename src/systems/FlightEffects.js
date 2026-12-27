import * as THREE from 'three';
import { createSeededRandom } from './SeededRandom.js';

const sparkCount = 128;
const streakCount = 36;
const bolts = 12;
const steps = 9;
const capacity = sparkCount + streakCount + bolts * steps;
const cyan = new THREE.Color(0x54dfff);
const ice = new THREE.Color(0xb8faff);
const gold = new THREE.Color(0xff952f);
const mint = new THREE.Color(0x72ffab);

// One dynamic line batch. The bright end of each segment fades to zero in
// scene-linear color, so only the hottest exhaust and arcs feed bloom.
export class FlightEffects {
  constructor(scene) {
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'color']) {
      geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(capacity * 6), 3)
        .setUsage(THREE.DynamicDrawUsage));
    }
    this.lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.lines.frustumCulled = false;
    this.lines.visible = false;
    this.lines.layers.set(1); // Main view only, never the planar reflection capture.
    scene.add(this.lines);
    this.random = createSeededRandom(721);
    this.sparks = Array.from({ length: sparkCount }, () => ({
      position: new THREE.Vector3(), velocity: new THREE.Vector3(), life: 0,
    }));
    this.streaks = Array.from({ length: streakCount }, () => ({
      angle: this.random() * Math.PI * 2, phase: this.random(), rate: this.random.range(0.75, 1.25),
    }));
    this.a = new THREE.Vector3();
    this.b = new THREE.Vector3();
    this.cursor = 0;
    this.emission = 0;
  }

  segment(a, b, tint, intensity, tail = 0) {
    const { position, color } = this.lines.geometry.attributes;
    const i = this.count;
    position.setXYZ(i, a.x, a.y, a.z);
    position.setXYZ(i + 1, b.x, b.y, b.z);
    color.setXYZ(i, tint.r * intensity, tint.g * intensity, tint.b * intensity);
    color.setXYZ(i + 1, tint.r * tail, tint.g * tail, tint.b * tail);
    this.count += 2;
  }

  exhaust(delta, player) {
    const { flight, visualMesh, velocity } = player;
    const { random } = this;
    this.emission += delta * (flight.thrust * 85 + flight.boost * 116 + flight.superBoost * 128);
    visualMesh.updateWorldMatrix(true, false);
    while (this.emission >= 1) {
      this.emission--;
      const spark = this.sparks[this.cursor];
      const nozzle = player.boostFlames[this.cursor % 2];
      this.cursor = (this.cursor + 1) % sparkCount;
      const spread = player.isSuperBoosting ? 9 : player.isBoosting ? 4 : 2;
      spark.position.copy(nozzle.position);
      spark.position.z += random.range(0.5, 1.8) * nozzle.scale.y;
      spark.position.applyMatrix4(visualMesh.matrixWorld);
      spark.velocity.set(random.range(-spread, spread), random.range(-spread, spread), random.range(7, 16))
        .applyQuaternion(visualMesh.quaternion).applyQuaternion(player.mesh.quaternion)
        .addScaledVector(velocity, 0.75);
      spark.duration = spark.life = random.range(0.09, 0.17);
      spark.tint = player.isSuperBoosting ? gold : player.isBoosting ? ice : cyan;
      spark.brightness = player.isSuperBoosting ? 3.5 : player.isBoosting ? 1.9 : 1.1;
    }
    for (const spark of this.sparks) {
      if (spark.life <= 0) continue;
      const fade = spark.life / spark.duration;
      this.b.subVectors(spark.velocity, velocity).multiplyScalar(0.011 * spark.brightness).add(spark.position);
      this.segment(spark.position, this.b, spark.tint, spark.brightness * fade * fade);
      spark.position.addScaledVector(spark.velocity, delta);
      spark.life -= delta;
    }
  }

  slipstream(delta, player, camera) {
    const speed = player.getSpeedRatio();
    const strength = THREE.MathUtils.smoothstep(speed, 0.4, 0.92);
    if (!strength) return;
    // Project a short tunnel around the edges, leaving the navigation area clear.
    const slope = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    for (const streak of this.streaks) {
      streak.phase = (streak.phase + delta * speed * streak.rate * 2.6) % 1;
      const t = streak.phase;
      const depth = 16 - 9 * t;
      this.a.set(Math.cos(streak.angle) * camera.aspect * slope * 10,
        Math.sin(streak.angle) * slope * 10, -depth);
      this.b.copy(this.a);
      this.b.z -= 1 + 4 * strength;
      this.a.applyQuaternion(camera.quaternion).add(camera.position);
      this.b.applyQuaternion(camera.quaternion).add(camera.position);
      this.segment(this.a, this.b, player.isSuperBoosting ? gold : ice, 0.19 * strength * Math.sin(Math.PI * t));
    }
  }

  discharge(effect) {
    const t = effect.userData.progress;
    if (t >= 0.55) return;
    for (let i = 0; i < bolts; i++) {
      const angle = i * Math.PI * 2 / bolts;
      this.a.copy(effect.position);
      for (let j = 1; j <= steps; j++) {
        const radius = (2 + j) * (0.65 + t * 4);
        const offset = angle + 0.1 * Math.sin(j * 17 + i * 43 + t * 56);
        this.b.set(Math.cos(offset) * radius, 1.4 * Math.sin(j * 11 + i * 9 + t * 42),
          Math.sin(offset) * radius).add(effect.position);
        const intensity = 2.6 * (1 - t / 0.55);
        this.segment(this.a, this.b, mint, intensity, intensity * 0.6);
        this.a.copy(this.b);
      }
    }
  }

  update(delta, player, camera, emp) {
    this.count = 0;
    this.exhaust(delta, player);
    this.slipstream(delta, player, camera);
    if (emp.visible) this.discharge(emp);
    const { geometry } = this.lines;
    this.lines.visible = this.count > 0;
    geometry.setDrawRange(0, this.count);
    geometry.attributes.position.needsUpdate = geometry.attributes.color.needsUpdate = true;
  }

  clear() {
    this.lines.visible = false;
    for (const spark of this.sparks) spark.life = 0;
    this.emission = 0;
  }

  destroy() {
    this.lines.removeFromParent();
    this.lines.geometry.dispose();
    this.lines.material.dispose();
  }
}
