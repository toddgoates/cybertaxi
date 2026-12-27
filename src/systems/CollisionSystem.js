import * as THREE from 'three';

export class CollisionSystem {
  constructor(staticColliders, config) {
    this.staticColliders = staticColliders;
    this.penalty = config.mission.collisionPenalty;
    this.playerRadius = config.player.collisionRadius;
    this.boostPenaltyMultiplier = config.player.boostCollisionPenaltyMultiplier;
    this.cooldowns = new Map();
  }

  resolvePlayerCollisions(player, trafficVehicles, delta) {
    const events = [];
    const now = performance.now();
    const playerPosition = player.mesh.position;

    this.staticColliders.forEach((collider, index) => {
      if (!this.intersectsBoxSphere(collider, playerPosition, this.playerRadius)) return;
      let normal;
      if (collider.parts) {
        const penetration = structureContact(collider.parts, playerPosition, this.playerRadius, _contactNormal);
        if (penetration <= 0) return;
        normal = _contactNormal.clone();
        // A cooldown suppresses repeated fines, not physical contact. Resolve
        // the overlap even when flying up into the underside of a bridge.
        playerPosition.addScaledVector(normal, penetration);
        if (normal.y * player.verticalVelocity < 0) player.verticalVelocity *= 1 - Math.abs(normal.y);
      } else {
        normal = this.boxCollisionNormal(collider, playerPosition);
      }
      const cooldownKey = `static-${index}`;
      if (this.isCoolingDown(cooldownKey, now)) return;

      player.bounce(normal, 0.22);
      this.cooldowns.set(cooldownKey, now + 800);
      const boosted = player.isBoosting;
      events.push({
        penalty: this.penalty * (boosted ? this.boostPenaltyMultiplier : 1),
        source: this.getStaticCollisionSource(collider, boosted),
        position: playerPosition,
        normal,
      });
    });

    trafficVehicles.forEach((vehicle, index) => {
      const distance = playerPosition.distanceTo(vehicle.mesh.position);
      if (distance > this.playerRadius + vehicle.radius) return;
      const cooldownKey = `traffic-${vehicle.mesh.id ?? index}`;
      if (this.isCoolingDown(cooldownKey, now)) return;

      _collisionNormal.copy(playerPosition).sub(vehicle.mesh.position).setY(0);
      if (_collisionNormal.lengthSq() > 0) {
        _collisionNormal.normalize();
      } else {
        _collisionNormal.set(1, 0, 0);
      }
      const bounceStrength = vehicle.collisionStrength ?? 0.3;
      player.bounce(_collisionNormal, bounceStrength);
      this.cooldowns.set(cooldownKey, now + 900);
      const boosted = player.isBoosting;
      const basePenalty = vehicle.collisionPenalty ?? (this.penalty + 6);
      const source = vehicle.collisionSource ?? (boosted ? 'boost traffic collision' : 'traffic collision');
      events.push({
        penalty: basePenalty * (boosted ? this.boostPenaltyMultiplier : 1),
        source,
        enemy: vehicle.enemy === true,
        position: playerPosition,
        normal: _collisionNormal.clone(),
      });
    });

    return events;
  }

  isCoolingDown(key, now) {
    return this.cooldowns.has(key) && this.cooldowns.get(key) > now;
  }

  getStaticCollisionSource(collider, boosted) {
    if (collider.type === 'blimp') {
      return boosted ? 'boosted into a blimp' : 'hit a blimp';
    }

    return boosted ? 'boost impact' : 'impact';
  }

  intersectsBoxSphere(box, center, radius) {
    const x = THREE.MathUtils.clamp(center.x, box.min.x, box.max.x);
    const y = THREE.MathUtils.clamp(center.y, box.min.y, box.max.y);
    const z = THREE.MathUtils.clamp(center.z, box.min.z, box.max.z);
    _closestPoint.set(x, y, z);
    return _closestPoint.distanceToSquared(center) < radius * radius;
  }

  boxCollisionNormal(box, center) {
    const left = Math.abs(center.x - box.min.x);
    const right = Math.abs(box.max.x - center.x);
    const back = Math.abs(center.z - box.min.z);
    const front = Math.abs(box.max.z - center.z);

    let minDistance = left;
    _boxNormal.set(-1, 0, 0);
    if (right < minDistance) {
      minDistance = right;
      _boxNormal.set(1, 0, 0);
    }
    if (back < minDistance) {
      minDistance = back;
      _boxNormal.set(0, 0, -1);
    }
    if (front < minDistance) {
      _boxNormal.set(0, 0, 1);
    }

    return _boxNormal.clone();
  }
}

const _closestPoint = new THREE.Vector3();
const _collisionNormal = new THREE.Vector3();
const _boxNormal = new THREE.Vector3();
const _contactNormal = new THREE.Vector3();
const _partNormal = new THREE.Vector3();
const _triangle = new THREE.Triangle();
const _faceNormal = new THREE.Vector3();
const _delta = new THREE.Vector3();
const _rotation = new THREE.Matrix4();
const _rotatingPart = new THREE.Matrix4();

// Only reached for parts within one taxi radius. Test the actual sloped,
// curved or rotated faces in world space, including non-uniform scaling.
function meshDistance({ geometry, matrix, convex, spin }, point, normal) {
  if (spin) matrix = _rotatingPart.multiplyMatrices(matrix, _rotation.makeRotationY(spin.time.value * spin.speed));
  const { index, attributes: { position } } = geometry;
  let inside = convex;
  let nearest = Infinity;
  for (let i = 0; i < index.count; i += 3) {
    _triangle.setFromAttributeAndIndices(position, index.getX(i), index.getX(i + 1), index.getX(i + 2));
    _triangle.a.applyMatrix4(matrix);
    _triangle.b.applyMatrix4(matrix);
    _triangle.c.applyMatrix4(matrix);
    _triangle.getNormal(_faceNormal);
    if (_faceNormal.lengthSq() === 0) continue;
    if (_delta.subVectors(point, _triangle.a).dot(_faceNormal) > 0) inside = false;
    _triangle.closestPointToPoint(point, _closestPoint);
    const d2 = point.distanceToSquared(_closestPoint);
    if (d2 >= nearest) continue;
    nearest = d2;
    if (d2 < 1e-12) normal.copy(_faceNormal);
    else normal.subVectors(point, _closestPoint).normalize();
  }
  if (inside && nearest >= 1e-12) normal.negate();
  return (inside ? -1 : 1) * Math.sqrt(nearest);
}

function insideBoxDistance(box, point, normal) {
  let nearest = Infinity;
  for (const axis of ['x', 'y', 'z']) {
    const lower = point[axis] - box.min[axis];
    const upper = box.max[axis] - point[axis];
    if (Math.min(lower, upper) >= nearest) continue;
    nearest = Math.min(lower, upper);
    normal.set(0, 0, 0);
    normal[axis] = lower < upper ? -1 : 1;
  }
  return -nearest;
}

export function structureContact(parts, point, radius, normal) {
  let closest = radius;
  for (const part of parts) {
    part.clampPoint(point, _closestPoint);
    let distance = _closestPoint.distanceTo(point);
    if (distance >= radius) continue;
    if (part.shape) distance = meshDistance(part.shape, point, _partNormal);
    else if (distance === 0) distance = insideBoxDistance(part, point, _partNormal);
    else _partNormal.subVectors(point, _closestPoint).divideScalar(distance);
    if (distance < closest) {
      closest = distance;
      normal.copy(_partNormal);
    }
  }
  return radius - closest;
}
