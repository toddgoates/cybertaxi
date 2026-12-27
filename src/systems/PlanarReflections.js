import * as THREE from 'three';

const QUALITY = {
  medium: { size: 384, fps: 20, far: 210 },
  high: { size: 640, fps: 30, far: 320 },
};

// All four streets share one plane. A nearby station can borrow the same
// capture; every other surface keeps the city's prefiltered environment.
export class PlanarReflections {
  constructor(scene, camera, city) {
    this.scene = scene;
    this.camera = camera;
    this.streets = city.streets;
    this.pads = city.landingPads;
    this.mirror = new THREE.PerspectiveCamera();
    this.direction = new THREE.Vector3();
    this.frustum = new THREE.Frustum();
    this.viewProjection = new THREE.Matrix4();
    this.clip = [new THREE.Plane(new THREE.Vector3(0, 1, 0))];
    this.uniforms = {
      wetCapture: { value: null },
      wetProjection: { value: new THREE.Matrix4() },
      wetHeight: { value: -1 },
      wetTime: { value: 0 },
      wetRange: { value: 0 },
      wetStrength: { value: 0 },
    };

    // Never sample the active render target in its own pass. Rain streaks
    // and floating fare labels also belong only in the player view.
    camera.layers.enable(1);
    city.rain.mesh.layers.set(1);
    scene.traverse((object) => {
      if (object.isSprite) object.layers.set(1);
    });
    const receivers = [...this.streets, ...this.pads];
    for (const mesh of receivers) mesh.layers.set(1);
    for (const material of new Set(receivers.map((mesh) => mesh.material))) {
      material.onBeforeCompile = (shader) => this.addWetFinish(shader);
      material.needsUpdate = true;
    }
  }

  addWetFinish(shader) {
    Object.assign(shader.uniforms, this.uniforms);
    shader.vertexShader = `varying vec3 wetWorld;\n${shader.vertexShader}`.replace('#include <project_vertex>', `
      #include <project_vertex>
      wetWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
    `);
    shader.fragmentShader = `
      varying vec3 wetWorld;
      uniform sampler2D wetCapture;
      uniform mat4 wetProjection;
      uniform float wetHeight, wetTime, wetRange, wetStrength;
      ${shader.fragmentShader}
    `.replace('#include <opaque_fragment>', `
      if (abs(wetWorld.y - wetHeight) < 0.01) {
        // Use the last capture's projection, even between camera updates.
        vec4 projected = wetProjection * vec4(wetWorld, 1.0);
        vec2 coord = projected.xy / max(projected.w, 0.001) * 0.5 + 0.5;
        vec2 border = min(coord, 1.0 - coord);
        float fade = smoothstep(0.0, 0.055, min(border.x, border.y));
        fade *= 1.0 - smoothstep(wetRange * 0.52, wetRange, length(vViewPosition));
        vec2 ripple = sin(wetWorld.xz * 3.2 + wetWorld.zx * 1.7 + wetTime * 2.8);
        coord += ripple * 0.0016 + normal.xy * 0.003;
        vec3 reflected = textureLod(wetCapture, coord, 0.35 + roughnessFactor * 3.4).rgb;
        float grazing = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        float puddle = 1.0 - smoothstep(0.19, 0.77, roughnessFactor);
        float weight = fade * (0.12 + 0.88 * puddle) * (0.16 + 0.36 * grazing * grazing);
        outgoingLight = mix(outgoingLight, reflected, weight * wetStrength);
      }
      #include <opaque_fragment>
    `);
  }

  setQuality(quality) {
    this.target?.dispose();
    this.target = null;
    this.uniforms.wetCapture.value = null;
    this.uniforms.wetHeight.value = -1;
    this.settings = QUALITY[quality];
    this.nextCapture = 0;
  }

  selectHeight() {
    const camera = this.camera;
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.viewProjection.multiplyMatrices(
      camera.projectionMatrix, camera.matrixWorldInverse,
    ));
    let nearest = 65 ** 2;
    let height = -1;
    for (const pad of this.pads) {
      const distance = camera.position.distanceToSquared(pad.position);
      if (distance < nearest && camera.position.y > pad.position.y + 0.3 && this.frustum.intersectsObject(pad)) {
        height = pad.position.y;
        nearest = distance;
      }
    }
    if (height >= 0) {
      this.uniforms.wetStrength.value = 1 - THREE.MathUtils.smoothstep(Math.sqrt(nearest), 48, 65);
      return height;
    }
    const streetY = this.streets[0].position.y;
    const altitude = camera.position.y - streetY;
    if (altitude <= 0 || altitude >= 90) return -1;
    this.uniforms.wetStrength.value = 1 - THREE.MathUtils.smoothstep(altitude, 62, 90);
    return streetY;
  }

  update(renderer, now) {
    if (!this.settings) return;
    this.uniforms.wetTime.value = now * 0.001;
    if (now < this.nextCapture) return;
    const { size, fps, far } = this.settings;
    this.nextCapture = now + 1000 / fps;
    const height = this.selectHeight();
    this.uniforms.wetHeight.value = height;
    if (height < 0) return;

    const { camera, mirror } = this;
    const scale = size / Math.max(1, camera.aspect);
    const width = Math.max(1, Math.round(scale * camera.aspect));
    const targetHeight = Math.max(1, Math.round(scale));
    if (!this.target) {
      this.target = new THREE.WebGLRenderTarget(width, targetHeight, {
        generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
      });
      this.uniforms.wetCapture.value = this.target.texture;
    } else {
      this.target.setSize(width, targetHeight);
    }

    // Reflect the camera basis about y = height; keep a real far plane for
    // frustum culling and discard fragments beneath the receiver separately.
    mirror.position.copy(camera.position);
    mirror.position.y = 2 * height - camera.position.y;
    camera.getWorldDirection(this.direction);
    this.direction.y *= -1;
    mirror.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    mirror.up.y *= -1;
    mirror.lookAt(this.direction.add(mirror.position));
    mirror.fov = camera.fov;
    mirror.aspect = camera.aspect;
    mirror.far = far;
    mirror.updateProjectionMatrix();
    mirror.updateMatrixWorld();
    this.uniforms.wetProjection.value.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse);
    this.uniforms.wetRange.value = far * 0.72;
    this.clip[0].constant = -height - 0.01;

    const previousTarget = renderer.getRenderTarget();
    const previousPlanes = renderer.clippingPlanes;
    try {
      renderer.clippingPlanes = this.clip;
      renderer.setRenderTarget(this.target);
      renderer.render(this.scene, mirror);
    } finally {
      renderer.setRenderTarget(previousTarget);
      renderer.clippingPlanes = previousPlanes;
    }
  }

  dispose() {
    this.target?.dispose();
  }
}
