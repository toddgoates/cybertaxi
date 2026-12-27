import * as THREE from 'three';
import { buildTaxiBody } from './TaxiBody.js';
import { neonColor } from './Neon.js';

const idleCore = neonColor(0x44dcff, 2.6);
const superCore = neonColor(0xff9e3d, 2.6);

function damp(current, target, lambda, dt) {
  return THREE.MathUtils.damp(current, target, lambda, dt);
}

export class PlayerController {
  constructor(scene, input, config, spawnPoint) {
    this.input = input;
    this.config = config.player;
    this.worldConfig = config;
    this.mesh = this.createTaxiMesh();
    this.mesh.position.copy(spawnPoint);
    scene.add(this.mesh);

    this.velocity = new THREE.Vector3();
    this.forwardSpeed = 0;
    this.verticalVelocity = 0;
    this.strafeVelocity = 0;
    this.hoverTime = 0;
    this.isBoosting = false;
    this.isSuperBoosting = false;
    this.boostCharge = this.config.boostDuration;
    this.boostCooldownTimer = 0;
    this.superBoostTimer = 0;
    this.flight = { acceleration: 0, thrust: 0, boost: 0, superBoost: 0, heat: 0, braking: 0, load: 0 };
  }

  createTaxiMesh() {
    const root = new THREE.Group();
    const visual = new THREE.Group();
    root.add(visual);
    this.visualMesh = visual;

    const { core, tail } = buildTaxiBody(visual);
    this.thrusterCore = core;
    this.tailLights = tail;
    const glowMaterial = new THREE.MeshBasicMaterial({
      color: 0x46d7ff,
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    const underglow = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.12, 5.6), glowMaterial);
    underglow.position.set(0, -0.46, 0.12);
    visual.add(underglow);
    this.underglow = underglow;

    const flameMaterial = new THREE.MeshStandardMaterial({
      color: 0xbff3ff,
      emissive: 0x7ae7ff,
      emissiveIntensity: 2.6,
      transparent: true,
      opacity: 0.85,
    });
    const flameGeometry = new THREE.ConeGeometry(0.34, 1.2, 10);
    const flameOffsets = [
      [-1.2, -0.85, -1.7],
      [1.2, -0.85, -1.7],
      [-1.2, -0.85, 1.7],
      [1.2, -0.85, 1.7],
    ];
    this.hoverFlames = flameOffsets.map(([x, y, z], index) => {
      const flame = new THREE.Mesh(flameGeometry, flameMaterial.clone());
      flame.position.set(x, y, z);
      flame.rotation.x = Math.PI;
      flame.scale.setScalar(0.92 + index * 0.04);
      visual.add(flame);
      return flame;
    });

    const thrusterGlowGeometry = new THREE.SphereGeometry(0.32, 10, 10);
    this.hoverGlowPods = flameOffsets.map(([x, y, z]) => {
      const glow = new THREE.Mesh(thrusterGlowGeometry, glowMaterial.clone());
      glow.position.set(x, y + 0.3, z);
      glow.scale.set(1.6, 0.75, 1.6);
      visual.add(glow);
      return glow;
    });

    // Keep the base at the bell as the plume stretches. Fade the outer
    // end rather than letting a solid cone grow back through the engine deck.
    const boostFlameGeometry = new THREE.ConeGeometry(0.32, 2.08, 20, 5, true).translate(0, 1.04, 0);
    const colors = [];
    const vertices = boostFlameGeometry.attributes.position;
    for (let i = 0; i < vertices.count; i++) {
      colors.push(1, 1, 1, 1 - (vertices.getY(i) / 2.08) ** 1.5);
    }
    boostFlameGeometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
    const boostFlameMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      depthWrite: false,
      color: 0x16476c,
      emissive: 0x09c6ff,
      emissiveIntensity: 2.85,
      transparent: true,
      opacity: 0,
    });
    this.boostFlames = [-1.05, 1.05].map((x) => {
      const flame = new THREE.Mesh(boostFlameGeometry, boostFlameMaterial.clone());
      flame.position.set(x, 0.12, 4.05);
      flame.rotation.x = Math.PI / 2;
      flame.scale.set(0.7, 0.7, 0.7);
      visual.add(flame);
      return flame;
    });

    this.boostGlow = [-1.05, 1.05].map((x) => {
      const glow = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 12), glowMaterial.clone());
      glow.position.set(x, 0.12, 3.88);
      glow.scale.set(1.3, 0.9, 2.1);
      glow.material.opacity = 0.12;
      visual.add(glow);
      return glow;
    });

    root.userData.radius = this.config.collisionRadius;
    return root;
  }

  update(delta, driveState = { canBoost: true, movementScale: 1 }) {
    this.updateSuperBoostState(delta);
    this.updateBoostState(delta, driveState.canBoost);

    const forwardInput = (this.input.isDown('forward') ? 1 : 0) - (this.input.isDown('brake') ? 1 : 0);
    const previousSpeed = this.forwardSpeed;
    const turnInput = this.input.getAxis('left', 'right');
    const verticalInput = this.input.getAxis('descend', 'ascend');
    const strafeInput = this.input.getAxis('strafeLeft', 'strafeRight');
    const activeBoost = this.isBoosting || this.isSuperBoosting;
    const boostMultiplier = activeBoost ? this.config.boostSpeedMultiplier : 1;
    const accelerationMultiplier = (activeBoost ? this.config.boostAccelerationMultiplier : 1) * driveState.movementScale;
    const maxForwardSpeed = this.config.maxForwardSpeed * boostMultiplier * driveState.movementScale;

    if (forwardInput > 0) {
      this.forwardSpeed = Math.min(
        this.forwardSpeed + this.config.acceleration * accelerationMultiplier * delta,
        maxForwardSpeed,
      );
    } else if (forwardInput < 0) {
      this.forwardSpeed = Math.max(this.forwardSpeed - this.config.braking * delta, -this.config.maxReverseSpeed * driveState.movementScale);
    } else {
      this.forwardSpeed = damp(this.forwardSpeed, 0, this.config.drag, delta);
    }

    this.verticalVelocity = damp(
      this.verticalVelocity,
      verticalInput * this.config.verticalSpeed * driveState.movementScale,
      this.config.verticalAcceleration / this.config.verticalSpeed,
      delta,
    );
    this.strafeVelocity = damp(
      this.strafeVelocity,
      strafeInput * this.config.strafeSpeed * driveState.movementScale,
      this.config.strafeAcceleration / this.config.strafeSpeed,
      delta,
    );

    this.mesh.rotation.y -= turnInput * this.config.turnSpeed * delta * Math.max(0.4, Math.abs(this.forwardSpeed) / this.config.maxForwardSpeed + 0.35);

    _playerForward.set(0, 0, -1).applyQuaternion(this.mesh.quaternion);
    _playerRight.set(1, 0, 0).applyQuaternion(this.mesh.quaternion);
    this.velocity.copy(_playerForward).multiplyScalar(this.forwardSpeed);
    this.velocity.addScaledVector(_playerRight, this.strafeVelocity);
    this.velocity.y = this.verticalVelocity;

    this.mesh.position.addScaledVector(this.velocity, delta);

    const y = THREE.MathUtils.clamp(this.mesh.position.y, this.worldConfig.hoverFloor, this.worldConfig.hoverCeiling);
    if (y !== this.mesh.position.y) {
      this.mesh.position.y = y;
      this.verticalVelocity = 0;
    }

    this.hoverTime += delta;
    this.mesh.position.y += Math.sin(this.hoverTime * 7) * 0.024;
    this.updateVisuals(delta, driveState, previousSpeed, forwardInput, turnInput, strafeInput);
  }

  updateVisuals(delta, driveState, previousSpeed, forwardInput, turnInput, strafeInput) {
    const f = this.flight;
    const { clamp, smoothstep } = THREE.MathUtils;
    const acceleration = (this.forwardSpeed - previousSpeed) / Math.max(delta, 0.001);
    const cruise = clamp(this.forwardSpeed / this.config.maxForwardSpeed, 0, 1);
    const braking = forwardInput < 0 ? smoothstep(previousSpeed, 0, 12) : 0;
    const thrust = forwardInput > 0 ? (0.42 + 0.28 * cruise) * driveState.movementScale : cruise * 0.15;
    f.acceleration = damp(f.acceleration, clamp(acceleration / this.config.acceleration, -1, 1), 10, delta);
    f.braking = damp(f.braking, braking, 14, delta);
    f.thrust = damp(f.thrust, thrust, 10, delta);
    f.boost = damp(f.boost, Number(this.isBoosting || this.isSuperBoosting), 12, delta);
    f.superBoost = damp(f.superBoost, Number(this.isSuperBoosting), 12, delta);
    f.heat = damp(f.heat, Number(this.isSuperBoostReady()), 9, delta);
    f.load = damp(f.load, driveState.load ?? 0, 6, delta);

    // Only rotate the shell around the collision center. The root remains yaw-only.
    const bank = -turnInput * (0.09 + cruise * 0.08) - strafeInput * 0.055 - this.strafeVelocity * 0.004;
    const pitch = this.verticalVelocity * 0.0012 - cruise * 0.04 - f.acceleration * 0.066 + f.braking * 0.05;
    this.visualMesh.rotation.z = damp(this.visualMesh.rotation.z, clamp(bank, -0.24, 0.24), 8, delta);
    this.visualMesh.rotation.x = damp(this.visualMesh.rotation.x, clamp(pitch, -0.13, 0.13), 10, delta);
    this.visualMesh.position.y = Math.sin(this.hoverTime * 5.8) * 0.06;
    this.tailLights.emissiveIntensity = 1 + f.braking * 2.4;

    this.hoverFlames.forEach((flame, index) => {
      const flicker = 0.82 + Math.sin(this.hoverTime * 14 + index * 0.9) * 0.14;
      flame.scale.y = flicker + Math.abs(this.verticalVelocity) * 0.01;
      flame.material.emissiveIntensity = 2.6 + (flicker - 0.82) * 1.5;
      flame.material.opacity = 0.72 + Math.sin(this.hoverTime * 18 + index) * 0.08;
    });

    this.hoverGlowPods.forEach((glow, index) => {
      const pulse = 0.68 + Math.sin(this.hoverTime * 12 + index) * 0.14 + Math.abs(this.verticalVelocity) * 0.005;
      glow.material.opacity = 0.18 + pulse * 0.16;
      glow.scale.y = 0.7 + pulse * 0.12;
    });

    const power = f.thrust + Math.max(0, f.acceleration) * 0.24 + f.load * 0.18;
    const color = this.thrusterCore.emissive.copy(idleCore).lerp(superCore, f.heat);
    this.thrusterCore.emissiveIntensity = 0.72 + power * 0.52 + f.boost * 0.55 + f.superBoost * 0.25;
    this.boostFlames.forEach((flame, index) => {
      const pulse = 1 + Math.sin(this.hoverTime * 27 + index * 2) * 0.055;
      const width = 0.56 + power * 0.31 + f.boost * 0.26;
      const length = 0.13 + power * 0.7 + f.boost * 1.02 + f.superBoost * 0.66;
      flame.scale.set(width, length * pulse, width);
      flame.material.opacity = Math.min(0.93, 0.22 + power * 0.48 + f.boost * 0.32);
      flame.material.emissive.copy(color);
      flame.material.emissiveIntensity = (0.64 + power * 0.32 + f.boost * 0.32 + f.superBoost * 0.24) * pulse;
    });

    this.boostGlow.forEach((glow, index) => {
      glow.material.opacity = 0.08 + power * 0.14 + f.boost * 0.2 + Math.sin(this.hoverTime * 20 + index) * 0.025;
      glow.scale.z = 1.3 + power * 0.65 + f.boost + f.superBoost * 0.5;
      glow.material.color.copy(color).multiplyScalar(0.48);
    });

    this.underglow.material.opacity = THREE.MathUtils.damp(
      this.underglow.material.opacity,
      0.22 + this.getSpeedRatio() * 0.3 + f.boost * 0.12,
      6,
      delta,
    );
    this.underglow.material.color.copy(color).multiplyScalar(0.38);
  }

  updateSuperBoostState(delta) {
    if (this.superBoostTimer > 0) {
      this.superBoostTimer = Math.max(0, this.superBoostTimer - delta);
    }
  }

  updateBoostState(delta, canBoost) {
    const wantsBoost = this.input.isDown('boost');

    if (this.boostCooldownTimer > 0) {
      this.boostCooldownTimer = Math.max(0, this.boostCooldownTimer - delta);
    }

    if (this.isSuperBoostReady()) {
      this.isSuperBoosting = canBoost && wantsBoost && this.forwardSpeed > 0;
      this.isBoosting = false;
      this.boostCooldownTimer = 0;
      this.boostCharge = this.config.boostDuration;
      return;
    }

    this.isSuperBoosting = false;

    this.isBoosting = canBoost && wantsBoost && this.boostCharge > 0 && this.boostCooldownTimer === 0 && this.forwardSpeed > 0;

    if (this.isBoosting) {
      this.boostCharge = Math.max(0, this.boostCharge - delta);
      if (this.boostCharge === 0) {
        this.isBoosting = false;
        this.boostCooldownTimer = this.config.boostCooldown;
      }
      return;
    }

    if (this.boostCharge < this.config.boostDuration && this.boostCooldownTimer === 0) {
      this.boostCharge = Math.min(this.config.boostDuration, this.boostCharge + delta);
    }
  }

  getSpeedRatio() {
    const maxForwardSpeed = this.config.maxForwardSpeed * this.config.boostSpeedMultiplier;
    return Math.min(Math.abs(this.forwardSpeed) / maxForwardSpeed, 1);
  }

  getBoostRatio() {
    if (this.isSuperBoostReady()) return 1;
    return this.boostCharge / this.config.boostDuration;
  }

  getBoostStatusText() {
    if (this.isSuperBoostReady()) {
      return `Super Boost ${this.superBoostTimer.toFixed(0)}s`;
    }

    if (this.isBoosting) {
      return `Boost engaged ${this.boostCharge.toFixed(1)}s`;
    }

    if (this.boostCooldownTimer > 0) {
      return `Boost recharging ${this.boostCooldownTimer.toFixed(1)}s`;
    }

    return 'Boost ready';
  }

  isSuperBoostReady() {
    return this.superBoostTimer > 0;
  }

  activateSuperBoost(duration) {
    this.superBoostTimer = Math.max(this.superBoostTimer, duration);
    this.boostCooldownTimer = 0;
    this.boostCharge = this.config.boostDuration;
    return true;
  }

  turnAround() {
    this.mesh.rotation.y += Math.PI;
    this.forwardSpeed = Math.max(this.forwardSpeed, 0);
    this.strafeVelocity *= 0.35;
  }

  bounce(normal, strength = 0.35) {
    _playerLateral.set(this.velocity.x, 0, this.velocity.z);
    _playerLateral.reflect(normal).multiplyScalar(strength);
    this.forwardSpeed *= -0.2;
    this.strafeVelocity *= -0.3;
    this.mesh.position.addScaledVector(normal, 1.6);
    this.velocity.x = _playerLateral.x;
    this.velocity.z = _playerLateral.z;
  }
}

const _playerForward = new THREE.Vector3();
const _playerRight = new THREE.Vector3();
const _playerLateral = new THREE.Vector3();
