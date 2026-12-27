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
  }

  createTaxiMesh() {
    const root = new THREE.Group();
    const visual = new THREE.Group();
    root.add(visual);
    this.visualMesh = visual;

    this.thrusterCore = buildTaxiBody(visual);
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
    this.visualMesh.rotation.z = THREE.MathUtils.damp(
      this.visualMesh.rotation.z,
      -turnInput * 0.14 - this.strafeVelocity * 0.006,
      7,
      delta,
    );
    this.visualMesh.rotation.x = THREE.MathUtils.damp(this.visualMesh.rotation.x, -this.forwardSpeed * 0.0015 + Math.abs(this.strafeVelocity) * 0.002, 6, delta);
    this.visualMesh.position.y = Math.sin(this.hoverTime * 5.8) * 0.06;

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

    const superBoostVisual = this.isSuperBoostReady();
    this.thrusterCore.emissive.copy(superBoostVisual ? superCore : idleCore);
    this.thrusterCore.emissiveIntensity = 0.82 + this.getSpeedRatio() * 0.35 + (activeBoost ? 0.6 : 0);
    this.boostFlames.forEach((flame, index) => {
      const boostPulse = activeBoost ? 1 + Math.sin(this.hoverTime * 24 + index * 0.7) * 0.18 : 0.45;
      const targetScale = activeBoost ? (superBoostVisual ? 1.35 : 1.15) : 0.001;
      flame.scale.x = THREE.MathUtils.damp(flame.scale.x, targetScale * boostPulse, 10, delta);
      flame.scale.y = THREE.MathUtils.damp(flame.scale.y, targetScale * (1.3 + index * 0.08), 10, delta);
      flame.scale.z = THREE.MathUtils.damp(flame.scale.z, targetScale * boostPulse, 10, delta);
      flame.material.opacity = THREE.MathUtils.damp(flame.material.opacity, activeBoost ? 0.92 : 0, 12, delta);
      flame.material.color.setHex(superBoostVisual ? 0x6c310e : 0x16476c);
      flame.material.emissive.setHex(superBoostVisual ? 0xff810d : 0x09c6ff);
      flame.material.emissiveIntensity = (superBoostVisual ? 3.65 : 2.85) * (0.7 + 0.3 * boostPulse);
    });

    this.boostGlow.forEach((glow, index) => {
      const pulse = activeBoost ? (superBoostVisual ? 0.52 : 0.4) + Math.sin(this.hoverTime * 20 + index) * 0.08 : 0.08;
      glow.material.opacity = THREE.MathUtils.damp(glow.material.opacity, pulse, 10, delta);
      glow.scale.z = THREE.MathUtils.damp(glow.scale.z, activeBoost ? (superBoostVisual ? 3.3 : 2.8) : 1.6, 8, delta);
      glow.material.color.setHex(superBoostVisual ? 0xff9e3d : 0x46d7ff);
    });

    this.underglow.material.opacity = THREE.MathUtils.damp(
      this.underglow.material.opacity,
      0.22 + this.getSpeedRatio() * 0.3 + (activeBoost ? 0.12 : 0),
      6,
      delta,
    );
    this.underglow.material.color.setHex(superBoostVisual ? 0xff9e3d : 0x46d7ff);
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
