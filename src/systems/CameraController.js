import * as THREE from 'three';

const { clamp, damp } = THREE.MathUtils;

export class CameraController {
  constructor(camera, player, config) {
    this.camera = camera;
    this.player = player;
    this.config = config.camera;
    this.settings = config.flight;
    this.baseFov = camera.fov;
    this.heading = player.mesh.rotation.y;
    this.bank = 0;
    this.lag = new THREE.Vector3();
    this.lookAt = new THREE.Vector3();
    this.shakeTime = 0;
    this.amplitude = 0;
    this.wasBoosting = false;
    this.update(0);
  }

  kick(strength) {
    // Multiple contacts in one frame never stack. Leave a short quiet
    // interval after the impulse, even if scraping along a wall.
    if (!this.settings.shake || (this.shakeTime > 0 && strength <= this.amplitude)) return;
    this.shakeTime = 0.32;
    this.amplitude = strength;
  }

  update(delta) {
    const { player, camera, config, settings } = this;
    const { mesh, flight, velocity } = player;
    const boosting = player.isBoosting || player.isSuperBoosting;
    if (boosting && !this.wasBoosting) this.kick(player.isSuperBoosting ? 0.8 : 0.38);
    this.wasBoosting = boosting;

    // Lag the arm, not the world position. Even a high-speed hairpin
    // can't drag the camera through the car or swing it ahead of the nose.
    const yaw = mesh.rotation.y;
    const error = this.heading - yaw;
    this.heading = yaw + clamp(error * Math.exp(-config.damping * 2.4 * delta), -0.23, 0.23);
    this.lag.lerp(velocity, 1 - Math.exp(-config.damping * delta));
    camera.position.set(Math.sin(this.heading) * config.followDistance, config.height,
      Math.cos(this.heading) * config.followDistance).add(mesh.position).addScaledVector(this.lag, -0.035);
    this.lookAt.set(0, 2.2, -config.lookAhead).applyQuaternion(mesh.quaternion)
      .add(mesh.position).addScaledVector(this.lag, 0.035);
    camera.lookAt(this.lookAt);
    this.bank = damp(this.bank, player.visualMesh.rotation.z * 0.13, 6, delta);
    camera.rotateZ(this.bank);

    this.shakeTime = Math.max(0, this.shakeTime - delta);
    const t = 0.32 - this.shakeTime;
    if (t < 0.2 && settings.shake) {
      const impulse = settings.shake * this.amplitude * (1 - t / 0.2) ** 2;
      camera.translateX(Math.sin(t * 83) * impulse * 0.09);
      camera.translateY(Math.sin(t * 61) * impulse * 0.14);
    }

    const expansion = player.getSpeedRatio() * 4 + Math.max(0, flight.acceleration) * 0.85
      + flight.boost * 1.4 + flight.superBoost * 0.65;
    const target = this.baseFov + (settings.dynamicFov === 'on' ? expansion : 0);
    const fov = Math.abs(camera.fov - target) < 0.001 ? target : damp(camera.fov, target, 4, delta);
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }
}
