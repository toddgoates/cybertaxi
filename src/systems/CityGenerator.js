import * as THREE from 'three';
import { CityInstances, createFacadeMaterial } from './CityInstances.js';
import { createCityAds } from './CityAds.js';
import { finishMaps, streetMaps } from './SurfaceMaps.js';
import { neonColor } from './Neon.js';
import { addBridge, planArchitecture, towerSections } from './Architecture.js';
import { createSeededRandom } from './SeededRandom.js';
import { DistrictEnvironment } from './DistrictEnvironment.js';

function randRange(min, max) {
  return min + Math.random() * (max - min);
}

// The sky shells surround the whole city, including views where part of
// a shell lies beyond the camera's far plane. Keep them at background depth.
function projectSky(shader) {
  shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
    #include <project_vertex>
    gl_Position.z = gl_Position.w;
  `);
}

export class CityGenerator {
  constructor(scene, config) {
    this.scene = scene;
    this.config = config;
    this.environment = new DistrictEnvironment(config);
    this.neonTime = { value: 0 };
    this.instances = new CityInstances(this.neonTime);
    this.ads = createCityAds(this.neonTime, config.districts);
    this.skySearchlights = [];
    this.shaftDensity = { value: 1 };
    this.shafts = [];
    this.streets = [];
    this.landingPads = [];
    this.rain = null;
  }

  build() {
    const colliders = [];
    const blimpAnchors = [];
    const districtAnchors = [];
    const flightPaths = [];
    const stationCandidates = [];
    const districtSpacing = this.config.districtSpacing;

    this.addSky();
    this.addGround();
    this.addRain();

    this.config.districts.forEach(district => {
      const center = new THREE.Vector2(district.grid.x * districtSpacing, district.grid.y * districtSpacing);
      districtAnchors.push({ name: district.name, position: new THREE.Vector3(center.x, 18, center.y) });
      const seed = (this.config.citySeed ?? 0) + district.seedOffset;
      this.addDistrict(district, center, flightPaths, stationCandidates, seed);
    });

    const energyStationCandidates = this.selectEnergyStations(stationCandidates);
    const energyStations = energyStationCandidates.map((station, index) => ({
      name: `Energy Station ${index + 1}`,
      position: station.position,
    }));

    const searchlights = this.selectSearchlightAnchors(stationCandidates, energyStationCandidates);
    const reserved = [...energyStations.map((station) => station.position), ...searchlights];
    const blimpColliders = [];
    this.addSkyBlimps(blimpColliders, blimpAnchors);
    const bridges = planArchitecture(stationCandidates, flightPaths, reserved, blimpAnchors);
    for (const lot of stationCandidates) {
      const collider = this.instances.structure('building', lot.plot, () => {
        lot.roof = this.addTieredTower(lot);
        if (!lot.reserved && !lot.restricted && !lot.landmark) this.addRooftopProps(lot.roof);
      });
      colliders.push(collider);
      if (!lot.reserved) this.addRoofLights(lot);
    }
    for (const bridge of bridges) {
      colliders.push(this.instances.structure('bridge', null, () => addBridge(this.instances, bridge, this.ads.guide)));
    }
    colliders.push(...blimpColliders);
    this.addLandingPads(energyStationCandidates);
    this.instances.flush(this.scene);
    this.addSkySearchlights(searchlights);

    return {
      blimpAnchors,
      colliders,
      flightPaths,
      energyStations,
      districtAnchors,
      cityHalfSpan: this.config.districtSpacing + this.config.districtSize * 0.5,
      spawnPoint: new THREE.Vector3(-districtSpacing, 18, -districtSpacing + this.config.districtSize * 0.2),
      getDistrictName: (position) => this.getDistrictName(position),
    };
  }

  addSky() {
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(this.config.worldSize * 0.58, 32, 20),
      new THREE.MeshBasicMaterial({ side: THREE.BackSide, fog: false, depthWrite: false }),
    );
    sky.material.onBeforeCompile = shader => {
      projectSky(shader);
      shader.uniforms.zenith = { value: this.environment.zenith };
      shader.uniforms.horizon = { value: this.environment.horizon };
      shader.vertexShader = `varying float elevation;\n${shader.vertexShader}`.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        elevation = normalize(position - cameraPosition).y;
      `);
      shader.fragmentShader = `uniform vec3 zenith, horizon; varying float elevation;\n${shader.fragmentShader}`
        .replace('#include <color_fragment>', 'diffuseColor.rgb = mix(horizon, zenith, smoothstep(-0.15, 0.68, elevation));');
    };
    this.scene.add(sky);

    const horizonGlow = new THREE.Mesh(
      new THREE.CylinderGeometry(this.config.worldSize * 0.44, this.config.worldSize * 0.5, 240, 48, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xff4fd8,
        transparent: true,
        opacity: 0.08,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    horizonGlow.position.y = 110;
    horizonGlow.material.color = this.environment.glow;
    horizonGlow.material.onBeforeCompile = (shader) => {
      projectSky(shader);
      shader.vertexShader = `varying float horizonFade;\n${shader.vertexShader}`.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        horizonFade = uv.y;
      `);
      shader.fragmentShader = `varying float horizonFade;\n${shader.fragmentShader}`.replace('#include <opaque_fragment>', `
        diffuseColor.a *= 1.0 - smoothstep(0.1, 1.0, abs(horizonFade * 2.0 - 1.0));
        #include <opaque_fragment>
      `);
    };
    this.scene.add(horizonGlow);

    const aurora = new THREE.Mesh(
      new THREE.SphereGeometry(this.config.worldSize * 0.52, 28, 18),
      new THREE.MeshBasicMaterial({
        color: 0x6f51ff,
        transparent: true,
        opacity: 0.05,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    aurora.position.y = 70;
    aurora.material.onBeforeCompile = projectSky;
    this.scene.add(aurora);
  }

  addGround() {
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(this.config.worldSize, this.config.worldSize),
      new THREE.MeshStandardMaterial({ color: 0x0a1020, emissive: 0x08111f, emissiveIntensity: 0.18, roughness: 0.9, metalness: 0.08 }),
    );
    ground.rotation.x = -Math.PI / 2;
    this.scene.add(ground);

    const grid = new THREE.GridHelper(this.config.worldSize, 36, 0x4b5cff, 0x15314e);
    grid.position.y = 0.1;
    grid.material.opacity = 0.24;
    grid.material.transparent = true;
    this.scene.add(grid);
  }

  addRain() {
    const dropCount = 1800;
    const span = 260;
    const minY = this.config.hoverFloor + 2;
    const maxY = this.config.hoverCeiling + 40;
    const positions = new Float32Array(dropCount * 6);
    const anchors = new Float32Array(dropCount * 3);
    const speeds = new Float32Array(dropCount);
    const lengths = new Float32Array(dropCount);

    for (let i = 0; i < dropCount; i += 1) {
      const x = randRange(-span, span);
      const y = randRange(minY, maxY);
      const z = randRange(-span, span);
      const speed = randRange(110, 170);
      const length = randRange(8, 15);
      const index = i * 6;
      const anchorIndex = i * 3;

      anchors[anchorIndex] = x;
      anchors[anchorIndex + 1] = y;
      anchors[anchorIndex + 2] = z;
      speeds[i] = speed;
      lengths[i] = length;

      positions[index] = x;
      positions[index + 1] = y;
      positions[index + 2] = z;
      positions[index + 3] = x + 1.4;
      positions[index + 4] = y + length;
      positions[index + 5] = z + 0.8;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const rain = new THREE.LineSegments(
      geometry,
      new THREE.LineBasicMaterial({
        color: 0x9fd8ff,
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.rain = {
      mesh: rain,
      positions,
      anchors,
      speeds,
      lengths,
      span,
      minY,
      maxY,
      wind: new THREE.Vector3(12, 0, 7),
    };
    rain.position.set(0, 0, 0);
    this.scene.add(rain);
  }

  createShaft(geometry, color, strength) {
    // The projected thickness of the cone falls off at grazing angles.
    // Draw only its back wall, fading to air instead of a hard end cap.
    const beam = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending,
      uniforms: {
        tint: { value: new THREE.Color(color).multiplyScalar(strength) },
        density: this.shaftDensity, time: this.neonTime,
      },
      vertexShader: `
        varying vec3 eye, surfaceNormal;
        varying float travel;
        void main() {
          vec4 view = modelViewMatrix * vec4(position, 1.0);
          eye = -view.xyz;
          surfaceNormal = normalMatrix * normal;
          travel = 1.0 - uv.y;
          gl_Position = projectionMatrix * view;
        }
      `,
      fragmentShader: `
        uniform vec3 tint;
        uniform float time, density;
        varying vec3 eye, surfaceNormal;
        varying float travel;
        void main() {
          float thickness = abs(dot(normalize(eye), normalize(surfaceNormal)));
          float scatter = thickness * thickness * (1.0 - smoothstep(0.0, 1.0, travel));
          scatter *= 0.94 + 0.06 * sin(travel * 32.0 - time * 1.6);
          scatter *= smoothstep(2.0, 16.0, length(eye)) * (1.0 - smoothstep(190.0, 650.0, length(eye)));
          gl_FragColor = vec4(tint, scatter * density);
        }
      `,
    }));
    beam.layers.set(1); // Exclude from the reflection captures.
    this.shafts.push(beam);
    return beam;
  }

  setShaftDensity(density) {
    this.shaftDensity.value = density;
    for (const shaft of this.shafts) shaft.visible = density > 0;
  }

  addSkySearchlights(searchlightAnchors) {
    const random = createSeededRandom(this.config.citySeed + 60000);
    const beamGeometry = new THREE.CylinderGeometry(1.9, 18, 210, 24, 1, true);
    const mastGeometry = new THREE.CylinderGeometry(2.8, 3.6, 16, 12);
    const baseGeometry = new THREE.CylinderGeometry(7.2, 8.8, 5.5, 16);
    const beamColors = [0x7be5ff, 0xff7ee6, 0xffef7a];

    searchlightAnchors.forEach((anchor, index) => {
      const color = beamColors[index % beamColors.length];
      const group = new THREE.Group();
      group.position.copy(anchor);

      const base = new THREE.Mesh(
        baseGeometry,
        new THREE.MeshStandardMaterial({ color: 0x151e2d, emissive: 0x08111d, emissiveIntensity: 0.24, metalness: 0.36, roughness: 0.6 }),
      );
      base.position.y = 2.75;
      group.add(base);

      const mast = new THREE.Mesh(
        mastGeometry,
        new THREE.MeshStandardMaterial({ color: 0x1d2940, emissive: 0x0b1526, emissiveIntensity: 0.3, metalness: 0.28, roughness: 0.54 }),
      );
      mast.position.y = 13;
      group.add(mast);

      const head = new THREE.Group();
      head.position.y = 20;
      group.add(head);

      const emitter = new THREE.Mesh(
        new THREE.BoxGeometry(8.2, 4.2, 6.4),
        new THREE.MeshStandardMaterial({ color: 0x243149, emissive: color, emissiveIntensity: 0.18, metalness: 0.42, roughness: 0.42 }),
      );
      head.add(emitter);

      const lens = new THREE.Mesh(
        new THREE.CylinderGeometry(1.9, 1.9, 4.8, 18),
        new THREE.MeshBasicMaterial({ color: neonColor(color, 1.85) }),
      );
      lens.rotation.z = Math.PI / 2;
      lens.position.x = 5.2;
      head.add(lens);

      const beam = this.createShaft(beamGeometry, color, 0.4);
      beam.position.x = 112.6;
      beam.rotation.z = Math.PI / 2;
      head.add(beam);

      const target = new THREE.Object3D();
      target.position.x = 218;
      head.add(target);

      const light = new THREE.SpotLight(color, 200, 420, 0.16, 0.35, 1.2);
      light.position.set(5.2, 0, 0);
      light.target = target;
      light.castShadow = false;
      head.add(light);

      this.scene.add(group);
      this.skySearchlights.push({
        group,
        head,
        phase: random.range(0, Math.PI * 2),
        heading: random.range(0, Math.PI * 2),
        yawAmplitude: 0.8 + index * 0.08,
        pitchBase: 0.95,
        pitchAmplitude: 0.18 + index * 0.02,
        sweepSpeed: random.range(0.17, 0.29),
      });
    });
  }

  selectSearchlightAnchors(candidates, excludedCandidates = []) {
    const anchors = [];
    const excludedPositions = excludedCandidates.map((candidate) => candidate.position);
    const sortedCandidates = [...candidates]
      .filter((candidate) => excludedPositions.every((position) => position.distanceTo(candidate.position) > 1))
      .sort((a, b) => b.height - a.height);

    sortedCandidates.forEach((candidate) => {
      if (anchors.length >= 3) return;
      const anchor = candidate.position.clone();
      const separated = anchors.every((existing) => existing.distanceTo(anchor) > this.config.districtSize * 0.55);
      if (!separated) return;
      anchors.push(anchor);
    });

    if (anchors.length === 3) {
      return anchors;
    }

    const fallbackAnchors = [
      new THREE.Vector3(-860, 96, -160),
      new THREE.Vector3(0, 112, 40),
      new THREE.Vector3(860, 100, 180),
    ];
    return [...anchors, ...fallbackAnchors.slice(anchors.length)].slice(0, 3);
  }

  addSkyBlimps(colliders, blimpAnchors = []) {
    const random = createSeededRandom((this.config.citySeed ?? 0) + 40000);
    const hullMaterial = new THREE.MeshStandardMaterial({
      ...finishMaps, normalScale: new THREE.Vector2(0.24, 0.24),
      color: 0x2a3140,
      emissive: 0x0b1324,
      emissiveIntensity: 0.32,
      metalness: 0.28,
      roughness: 0.54,
    });
    const gondolaMaterial = new THREE.MeshStandardMaterial({
      color: 0x131c2b,
      emissive: 0x08111d,
      emissiveIntensity: 0.26,
      metalness: 0.22,
      roughness: 0.62,
    });
    const finMaterial = new THREE.MeshStandardMaterial({
      ...finishMaps, normalScale: new THREE.Vector2(0.4, 0.4),
      color: 0x1e2637,
      emissive: 0x0a1020,
      emissiveIntensity: 0.24,
      metalness: 0.32,
      roughness: 0.56,
    });
    const hullGeometry = new THREE.SphereGeometry(1, 30, 22);
    const gondolaGeometry = new THREE.BoxGeometry(11, 3.6, 4.8);
    const finGeometry = new THREE.BoxGeometry(4.8, 0.7, 8);
    const pylonGeometry = new THREE.BoxGeometry(0.36, 3.5, 0.36);
    const lightStripGeometry = new THREE.BoxGeometry(1.8, 0.2, 40);
    const lightRingGeometry = new THREE.TorusGeometry(4.2, 0.2, 8, 28);

    const positions = [
      new THREE.Vector3(-720, 164, -180),
      new THREE.Vector3(690, 154, -260),
      new THREE.Vector3(-610, 176, 560),
      new THREE.Vector3(760, 160, 460),
      new THREE.Vector3(0, 188, 0),
      new THREE.Vector3(220, 148, -760),
    ];

    positions.forEach((position, index) => {
      const group = new THREE.Group();
      group.position.copy(position);
      group.rotation.y = random.range(0, Math.PI * 2);
      group.rotation.z = random.range(-0.08, 0.08);

      const hullLength = random.range(42, 56);
      const hullHeight = random.range(11.5, 15.5);
      const hullWidth = random.range(14, 18);
      const { palette } = this.getDistrictProfile(position);
      const accent = palette[index % palette.length];
      const neonMaterial = new THREE.MeshBasicMaterial({ color: neonColor(accent, 1.85) });
      const glowMaterial = new THREE.MeshBasicMaterial({
        color: neonColor(accent, 1.65),
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });

      const hull = new THREE.Mesh(hullGeometry, hullMaterial);
      hull.scale.set(hullWidth * 0.5, hullHeight * 0.5, hullLength * 0.5);
      group.add(hull);

      const gondola = new THREE.Mesh(gondolaGeometry, gondolaMaterial);
      gondola.position.set(0, -hullHeight * 0.52, hullLength * 0.08);
      group.add(gondola);

      [-2.6, 2.6].forEach((x) => {
        const pylon = new THREE.Mesh(pylonGeometry, finMaterial);
        pylon.position.set(x, -hullHeight * 0.34, hullLength * 0.07);
        group.add(pylon);
      });

      [
        { x: 0, y: hullHeight * 0.06, z: hullLength * 0.42, sx: 1.2, sy: 1, sz: 1 },
        { x: 0, y: -hullHeight * 0.1, z: hullLength * 0.42, sx: 1.2, sy: 1, sz: 1 },
        { x: hullWidth * 0.36, y: 0, z: hullLength * 0.4, sx: 1, sy: 1, sz: 0.82 },
        { x: -hullWidth * 0.36, y: 0, z: hullLength * 0.4, sx: 1, sy: 1, sz: 0.82 },
      ].forEach(({ x, y, z, sx, sy, sz }) => {
        const fin = new THREE.Mesh(finGeometry, finMaterial);
        fin.position.set(x, y, z);
        fin.scale.set(sx, sy, sz);
        if (x !== 0) fin.rotation.z = Math.PI / 2;
        group.add(fin);
      });

      [-1, 1].forEach((xDir) => {
        const strip = new THREE.Mesh(lightStripGeometry, glowMaterial);
        strip.position.set(xDir * (hullWidth * 0.34), 0, 0);
        group.add(strip);
      });

      [-0.18, 0.22].forEach((zFactor) => {
        const ring = new THREE.Mesh(lightRingGeometry, neonMaterial);
        ring.rotation.y = Math.PI / 2;
        ring.scale.set(hullWidth * 0.2, hullHeight * 0.16, 1);
        ring.position.set(0, 0, hullLength * zFactor);
        group.add(ring);
      });

      const noseLight = new THREE.Mesh(new THREE.SphereGeometry(1.3, 16, 16), glowMaterial);
      noseLight.position.set(0, 0, -hullLength * 0.5);
      noseLight.scale.set(1.2, 1, 1.6);
      group.add(noseLight);

      this.scene.add(group);

      blimpAnchors.push({
        position: new THREE.Vector3(position.x, position.y + hullHeight * 0.9 + 14, position.z),
      });

      colliders.push({
        type: 'blimp',
        min: new THREE.Vector3(position.x - hullWidth * 0.5, position.y - hullHeight * 0.7, position.z - hullLength * 0.5),
        max: new THREE.Vector3(position.x + hullWidth * 0.5, position.y + hullHeight * 0.5, position.z + hullLength * 0.5),
      });
    });
  }

  addStreets(center, step, district) {
    // Bake the streets, curbs and lane markings into one repeating city block.
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#101423';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#293246';
    ctx.fillRect(25, 25, 206, 206);
    ctx.fillStyle = '#191f32';
    ctx.fillRect(30, 30, 196, 196);
    ctx.fillStyle = new THREE.Color(district.palette[0]).getStyle();
    for (let side = 0; side < 4; side++) {
      ctx.globalAlpha = 0.42;
      ctx.fillRect(35, 25, 186, 2);
      ctx.globalAlpha = 0.7;
      for (let x = 40; x < 220; x += 32) ctx.fillRect(x, 0, 15, 1);
      for (let x = 24; x < 44; x += 5) ctx.fillRect(x, 5, 3, 15);
      ctx.translate(256, 0);
      ctx.rotate(Math.PI / 2);
    }
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    const span = this.config.districtSpacing * 2;
    map.repeat.setScalar(span / step);
    map.offset.setScalar((1 - span / step) / 2);
    const road = new THREE.Mesh(new THREE.PlaneGeometry(span, span), new THREE.MeshStandardMaterial({
      ...streetMaps(span / step), map, roughness: 0.92, metalness: 0,
      emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.48,
    }));
    road.rotation.x = -Math.PI / 2;
    road.position.set(center.x, 0.15, center.y);
    this.streets.push(road);
    this.scene.add(road);
  }

  addLandingPads(stations) {
    // Fit the actual top tier, leaving the existing station beacon and trigger in place.
    const geometry = new THREE.PlaneGeometry();
    const beaconGeometry = new THREE.CylinderGeometry(3.1, 8, 48, 16, 1, true);
    const material = new THREE.MeshStandardMaterial({
      ...finishMaps, color: 0x455473, metalness: 0.56, roughness: 0.41,
      normalScale: new THREE.Vector2(0.28, 0.28),
    });
    for (const { roof, position } of stations) {
      const pad = new THREE.Mesh(geometry, material);
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(roof.x, roof.height + 0.04, roof.z);
      pad.scale.set(roof.width * 0.96, roof.depth * 0.96, 1);
      this.landingPads.push(pad);
      this.scene.add(pad);
      for (let side = 0; side < 4; side++) {
        // The energy beacon occupies the center. Approach from the four
        // corners, including on narrow, rectangular station roofs.
        const dx = (side < 2 ? -1 : 1) * roof.width * 0.365;
        const dz = (side % 2 ? -1 : 1) * roof.depth * 0.365;
        const span = Math.min(roof.width, roof.depth);
        this.instances.decorate(this.ads.guide, neonColor(0xffcd58, 1.85),
          roof.x + dx, pad.position.y + 0.05, roof.z + dz, span * 0.27, span * 0.084, 1,
          Math.atan2(dz, -dx), this.instances.plane, -Math.PI / 2);
      }
      const shaft = this.createShaft(beaconGeometry, 0xffcb60, 0.12);
      shaft.rotation.z = Math.PI;
      shaft.position.copy(position);
      shaft.position.y += 31;
      this.scene.add(shaft);
    }
  }

  addNeonSign(district, x, y, z, width, height, yaw, color) {
    const batch = this.instances;
    batch.add(batch.metal, 0x24314a, x, y, z, width + 0.6, height + 0.6, 0.4, yaw);
    batch.add(this.ads.screens.get(district.name).sign, neonColor(color, 2.25), x + Math.sin(yaw) * 0.22, y, z + Math.cos(yaw) * 0.22,
      width, height, 1, yaw, batch.plane);
  }

  addTieredTower(lot) {
    const { profile: district, facade, random, base } = lot;
    const batch = this.instances;
    const { architecture, signs } = district;
    const accent = neonColor(random.pick(district.palette), 1.7 + 0.18 * Math.sin(base.height));
    const tint = new THREE.Color(random.pick(district.windows))
      .lerp(new THREE.Color(0xffffff), random.range(0.02, 0.28))
      .multiplyScalar(random.range(0.55, 1.2));
    const trim = new THREE.Color(district.surface.trim).multiplyScalar(random.range(2, 5));
    const side = Math.floor(random() * 4);
    const sections = towerSections(batch, lot, accent, trim);
    for (const { x, z, width, depth, bottom, top, geometry } of sections) {
      const height = top - bottom;
      const mid = bottom + height / 2;
      const taper = geometry === batch.tapered ? 0.46 : 0;
      const bandShape = taper ? batch.box : geometry;
      const band = (material, color, y, thickness, lip) => {
        const scale = 1 - taper * (y - bottom) / height;
        batch.add(material, color, x, y, z, width * scale + lip, thickness, depth * scale + lip, 0, bandShape);
      };
      batch.add(facade, tint, x, mid, z, width, height, depth, 0, geometry);
      band(batch.metal, trim, top - 0.42, 0.86, 0.3);
      if (random() < 0.65 || lot.landmark) band(batch.neon, accent, top - 0.95, 0.2, 0.22);
      const balconies = !lot.restricted && !lot.reserved && !lot.landmark && random() < architecture.balconies;
      const floors = Math.floor(height / (balconies ? random.range(7, 12) : random.range(18, 35)));
      for (let i = 1; i <= floors; i++) {
        const y = bottom + height * i / (floors + 1);
        band(batch.metal, trim, y, balconies ? 0.58 : 0.32, balconies ? 2.6 : 0.32);
        if (balconies) band(batch.neon, accent, y - 0.34, 0.13, 2.42);
      }

      // Service ribs and signs follow the actual wall of each setback.
      const curved = geometry === batch.round || geometry === batch.hex;
      const face = geometry === batch.hex ? (side | 1) : side;
      const yaw = face * Math.PI / 2;
      const span = face % 2 ? depth : width;
      const radius = (face % 2 ? width : depth) * (geometry === batch.hex ? Math.sqrt(3) / 4 : 0.5);
      if (taper) {
        const slope = radius * taper;
        const pitch = Math.atan2(-slope, height);
        for (const sign of [-1, 1]) {
          const px = x + sign * Math.sin(yaw) * (radius - slope / 2 + 0.06);
          const pz = z + sign * Math.cos(yaw) * (radius - slope / 2 + 0.06);
          batch.add(batch.neon, accent, px, mid, pz, 0.46, Math.hypot(height, slope), 0.18, yaw, batch.box, sign * pitch);
        }
        continue;
      }
      const wallX = x + Math.sin(yaw) * (radius + 0.12);
      const wallZ = z + Math.cos(yaw) * (radius + 0.12);
      for (const offset of curved ? [0] : [-span * 0.44, span * 0.44]) {
        const ribX = wallX + Math.cos(yaw) * offset;
        const ribZ = wallZ - Math.sin(yaw) * offset;
        batch.add(batch.metal, trim, ribX, mid, ribZ, 0.85, height, 0.38, yaw);
        if (random() < architecture.ribs) {
          batch.add(batch.neon, accent, ribX + Math.sin(yaw) * 0.2, mid, ribZ + Math.cos(yaw) * 0.2,
            0.28, height * random.range(0.52, 0.94), 0.08, yaw);
        }
      }
      if (height > 12 && random() < signs.chance) {
        const signWidth = span * (curved ? 0.4 : random.range(0.46, 0.72));
        const offset = random.range(-0.05, 0.05) * span;
        this.addNeonSign(district, wallX + Math.sin(yaw) * 0.23 + Math.cos(yaw) * offset,
          bottom + height * random.range(0.32, 0.72),
          wallZ + Math.cos(yaw) * 0.23 - Math.sin(yaw) * offset,
          signWidth, Math.min(height * 0.42, signWidth * random.range(0.38, 0.62)), yaw,
          random.pick(district.palette));
      }

    }
    const roof = sections.at(-1);
    const scale = roof.geometry === batch.tapered ? 0.54 : roof.geometry === batch.box ? 1 : 0.8;
    return { x: roof.x, z: roof.z, width: roof.width * scale, depth: roof.depth * scale,
      height: roof.top, accent, district, random };
  }

  addRoofLights({ roof, restricted, landmark }) {
    const { x, z, height, width, depth, district } = roof;
    const batch = this.instances;
    if (height > 94 || landmark) {
      batch.decorate(batch.neon, neonColor(0xff3446, 1.5), x - width * 0.41, height + 0.26,
        z + depth * 0.36, 0.54, 0.52, 0.54);
    }
    // Sparse, intangible projections above the low roofline. Use an
    // independent stream so adding campaigns never rerolls physical props.
    if (restricted || landmark || width < 9 || height > 84) return;
    const random = createSeededRandom(Math.floor(x * 853 + z * 179));
    if (random() > district.signs.holograms) return;
    const span = Math.min(width * 1.12, 19);
    const yaw = random.pick([0, Math.PI / 2]);
    const color = random.pick(district.palette);
    batch.decorate(this.ads.screens.get(district.name).hologram, neonColor(color, 2.2), x, height + 6 + span * 0.25, z,
      span, span * 0.5, 1, yaw, batch.plane);
  }

  addRooftopProps({ x, z, width, depth, height, accent, district, random }) {
    const batch = this.instances;
    const steel = random.pick([0x36445c, 0x506079, 0x273247]);
    const equipment = district.roof;
    const yaw = random.range(-0.25, 0.25);
    const cap = random.range(0.6, 1.4);
    batch.add(batch.metal, steel, x, height + cap / 2, z, width * 0.74, cap, depth * 0.74);
    const roof = height + cap;
    const size = Math.min(width, depth) * random.range(0.13, 0.21);
    const count = 1 + Math.floor(random() * 3);
    for (let i = 0; i < count; i++) {
      const px = x + (i - (count - 1) / 2) * width * 0.23;
      const pz = z + depth * 0.17;
      const tank = random() < equipment.tanks;
      const h = tank ? random.range(1.8, 3.5) : random.range(0.5, 1.5);
      const shape = tank ? batch.cylinder : batch.box;
      batch.add(batch.metal, steel, px, roof + h / 2, pz, size, h, size, yaw, shape);
      batch.add(batch.metal, 0x101826, px, roof + h + 0.08, pz, size * 0.74, 0.16, size * 0.74, yaw, shape);
      if (!tank && size > 1.6) {
        batch.decorate(batch.fanMetal, 0x7186a7, px, roof + h + 0.18, pz,
          size * 0.68, 0.032, size * 0.68, yaw, batch.fan);
        for (const offset of [-0.22, 0, 0.22]) {
          batch.add(batch.metal, steel, px + offset * size * Math.cos(yaw), roof + h + 0.24,
            pz - offset * size * Math.sin(yaw), 0.09, 0.08, size * 0.7, yaw);
        }
      }
    }
    if (width > 7 && depth > 7 && random() < equipment.dishes) {
      const diameter = Math.min(4.6, width * 0.34, depth * 0.34);
      const facing = random.range(-Math.PI, Math.PI);
      const pz = z - depth * 0.17;
      batch.add(batch.metal, steel, x, roof + 0.8, pz, 0.46, 1.6, 0.46);
      batch.add(batch.dishMetal, 0x96abc4, x, roof + 1.8, pz, diameter, diameter, diameter, facing, batch.dish);
    } else if (height > 46 && random() < equipment.masts) {
      const mast = random.range(4, equipment.mastHeight);
      const px = x + width * random.range(-0.26, 0.26);
      const pz = z - depth * 0.19;
      batch.add(batch.metal, steel, px, roof + mast / 2, pz, 0.38, mast, 0.38, yaw);
      batch.add(batch.neon, height > 80 ? neonColor(0xff3446, 1.5) : accent, px, roof + mast, pz, 0.56, 0.8, 0.56, yaw);
    }
    if (width < 6 || depth < 6 || random() >= equipment.chance) return;
    // Roof signatures stay inside the footprint and share the structure's
    // collider. The caller excludes landing pads and protected corridors.
    if (equipment.feature === 'stacks') {
      for (const side of [-1, 1]) {
        const px = x + side * width * 0.32;
        const pz = z - depth * 0.28;
        const rise = random.range(6, 13);
        const bore = Math.min(width, depth) * 0.17;
        batch.add(batch.metal, steel, px, roof + rise / 2, pz, bore, rise, bore, 0, batch.cylinder);
        for (const offset of [0.4, 1.35]) {
          batch.add(batch.neon, accent, px, roof + rise - offset, pz, bore, 0.28, bore, 0, batch.round);
        }
      }
    } else if (equipment.feature === 'fins') {
      for (const side of [-1, 1]) {
        const px = x + side * width * 0.41;
        const rise = height * (0.064 + 0.018 * side);
        batch.add(batch.metal, steel, px, height + rise / 2, z, 0.52, rise, depth * 0.55);
        batch.add(batch.neon, accent, px, height + rise, z, 0.56, 0.23, depth * 0.56);
      }
    } else if (equipment.feature === 'lanterns') {
      const pz = z + depth * 0.41;
      for (const side of [-1, 1]) batch.add(batch.metal, steel, x + side * width * 0.39, height + 1.6, pz, 0.16, 3.2, 0.16);
      batch.add(batch.metal, steel, x, height + 3.2, pz, width * 0.87, 0.19, 0.24);
      for (let i = -2; i <= 2; i++) {
        batch.add(batch.neon, neonColor(random.pick(district.palette), 1.3),
          x + width * 0.15 * i, height + 2.46, pz, 0.68, 1.3, 0.68, 0, batch.round);
      }
    } else if (equipment.feature === 'broadcast') {
      const diameter = Math.min(width, depth) * 0.42;
      batch.add(batch.metal, steel, x, roof + 2.5, z, 0.65, 5, 0.65);
      for (let i = 0; i < 3; i++) {
        const size = diameter * (1 - 0.23 * i);
        batch.add(batch.neon, accent, x, roof + 3.6 + i * 0.7, z, size, 0.14, size, 0, batch.round);
      }
    }
  }

  addDistantSkyline(district, facade, random) {
    // Scenery only, beyond the automatic turnaround and clear of playable lanes.
    const limit = this.config.districtSpacing + this.config.districtSize / 2
      + this.config.cityLimits.turnAroundBuffer;
    for (const alongX of [false, true]) {
      for (let i = 0; i < 48; i++) {
        const along = i * 28 + random.range(0, 18);
        const across = limit + random.range(95, 225);
        const x = district.grid.x * (alongX ? along : across);
        const z = district.grid.y * (alongX ? across : along);
        const height = random.range(...district.height) * 1.35 + 68 * Math.max(0, Math.sin(i * 0.55));
        const yaw = random.range(-0.4, 0.4);
        const width = random.range(20, 42);
        const depth = random.range(20, 42);
        const tint = new THREE.Color(random.pick(district.windows)).multiplyScalar(0.42);
        const shape = this.instances[random.pick(district.architecture.backdrop)];
        this.instances.add(facade, tint, x, height / 2, z, width, height, depth, yaw, shape);
        if (height > 145) {
          const cap = random.range(12, 45);
          const scale = shape === this.instances.tapered ? 0.38 : 0.62;
          this.instances.add(facade, tint, x, height + cap / 2, z, width * scale, cap, depth * scale, yaw, shape);
        }
      }
    }
  }

  addDistrict(district, center, flightPaths, stationCandidates, seed) {
    const layout = createSeededRandom(seed);
    const facade = createFacadeMaterial(createSeededRandom(seed + 1), district, this.neonTime);
    const districtSize = this.config.districtSize;
    const halfDistrict = districtSize / 2;
    const roadHalf = districtSize * 0.45;
    const buildingInset = districtSize * 0.038;
    const step = districtSize / 20;
    const perimeter = halfDistrict * 0.88;
    const boulevard = halfDistrict * 0.5;
    this.addStreets(center, step, district);
    this.addDistantSkyline(district, facade, createSeededRandom(seed + 3));
    let lot = 0;
    for (let x = -roadHalf; x <= roadHalf; x += step) {
      for (let z = -roadHalf; z <= roadHalf; z += step) {
        lot++;
        if (Math.abs(x) < buildingInset || Math.abs(z) < buildingInset) continue;
        const edgeFactor = Math.max(Math.abs(x), Math.abs(z)) / roadHalf;
        const densityBias = edgeFactor > 0.82 ? 0.08 : edgeFactor < 0.3 ? -0.04 : 0;
        if (layout() > Math.min(0.985, district.density + densityBias)) continue;

        const width = layout.range(11, 24);
        const depth = layout.range(11, 24);
        const height = layout.range(...district.height);
        const posX = center.x + x + layout.range(-step * 0.16, step * 0.16);
        const posZ = center.y + z + layout.range(-step * 0.16, step * 0.16);

        // A separate stream per lot keeps visual edits independent of obstacles.
        stationCandidates.push({
          district: district.name,
          profile: district, facade, random: createSeededRandom(seed + 100 + lot),
          column: Math.round(x / step), row: Math.round(z / step),
          base: { x: posX, z: posZ, width, depth, height },
          plot: new THREE.Box3(
            new THREE.Vector3(posX - width / 2, 0, posZ - depth / 2),
            new THREE.Vector3(posX + width / 2, height, posZ + depth / 2),
          ),
          height,
          position: new THREE.Vector3(posX, height + 2.5, posZ),
        });
      }
    }

    const billboardSpots = [
      new THREE.Vector3(center.x - boulevard * 1.1, 22, center.y - perimeter * 0.68),
      new THREE.Vector3(center.x + boulevard * 1.08, 24, center.y + perimeter * 0.62),
      new THREE.Vector3(center.x - perimeter * 0.72, 20, center.y + boulevard * 1.05),
    ];

    const random = createSeededRandom(seed + 2);
    // One angled projection per approach at the district interchange.
    // Stay outside the low traffic lanes, leaving the centerline clear.
    for (let side = 0; side < 4; side++) {
      const angle = side * Math.PI / 2;
      const x = center.x + step * (0.55 * Math.cos(angle) + 2 * Math.sin(angle));
      const z = center.y + step * (2 * Math.cos(angle) - 0.55 * Math.sin(angle));
      this.instances.decorate(this.ads.screens.get(district.name).hologram, neonColor(district.palette[side % district.palette.length], 2.05),
        x, 32 + side * 3, z, 16, 7.5, 1, angle - 0.66, this.instances.plane);
    }
    billboardSpots.forEach((spot) => {
      const width = random.range(20, 34);
      const height = random.range(8, 14);
      const yaw = Math.atan2(center.x - spot.x, center.y - spot.z);
      this.addNeonSign(district, spot.x, spot.y, spot.z, width, height, yaw, random.pick(district.palette));
      for (const offset of [-width * 0.32, width * 0.32]) {
        this.instances.add(this.instances.metal, 0x222e43, spot.x + Math.cos(yaw) * offset - Math.sin(yaw) * 0.68,
          spot.y / 2, spot.z - Math.sin(yaw) * offset - Math.cos(yaw) * 0.68, 1.1, spot.y, 1.1, yaw);
      }
    });

    const roadLoop = [
      new THREE.Vector3(center.x - boulevard, 10, center.y - boulevard),
      new THREE.Vector3(center.x + boulevard, 10, center.y - boulevard),
      new THREE.Vector3(center.x + boulevard, 10, center.y + boulevard),
      new THREE.Vector3(center.x - boulevard, 10, center.y + boulevard),
    ];
    const airLoop = [
      new THREE.Vector3(center.x - perimeter, 20, center.y - perimeter),
      new THREE.Vector3(center.x + perimeter, 20, center.y - perimeter),
      new THREE.Vector3(center.x + perimeter, 26, center.y + perimeter),
      new THREE.Vector3(center.x - perimeter, 24, center.y + perimeter),
    ];
    const skyLane = [
      new THREE.Vector3(center.x - perimeter, 28, center.y),
      new THREE.Vector3(center.x - boulevard, 24, center.y),
      new THREE.Vector3(center.x + boulevard, 24, center.y),
      new THREE.Vector3(center.x + perimeter, 28, center.y),
      new THREE.Vector3(center.x + boulevard, 24, center.y),
      new THREE.Vector3(center.x - boulevard, 24, center.y),
    ];
    flightPaths.push(
      { district: district.name, kind: 'road', waypoints: roadLoop },
      { district: district.name, kind: 'air', waypoints: airLoop },
      { district: district.name, kind: 'air', waypoints: skyLane },
    );
  }

  selectEnergyStations(candidates) {
    const byDistrict = this.config.districts.map((district) => {
      const districtCandidates = candidates
        .filter((candidate) => candidate.district === district.name)
        .sort((a, b) => b.height - a.height);
      return districtCandidates[0];
    }).filter(Boolean);

    const chosen = [...byDistrict];
    const remaining = candidates
      .filter((candidate) => !chosen.includes(candidate))
      .sort((a, b) => b.height - a.height);

    remaining.forEach((candidate) => {
      if (chosen.length >= 6) return;
      const separated = chosen.every((station) => station.position.distanceTo(candidate.position) > this.config.districtSize * 0.3);
      if (separated) chosen.push(candidate);
    });

    return chosen.slice(0, 6);
  }

  getDistrictName(position) {
    return this.getDistrictProfile(position).name;
  }

  getDistrictProfile(position) {
    const districtSpacing = this.config.districtSpacing;
    let closest = this.config.districts[0];
    let bestDistance = Infinity;
    this.config.districts.forEach((district) => {
      const centerX = district.grid.x * districtSpacing;
      const centerZ = district.grid.y * districtSpacing;
      const dx = position.x - centerX;
      const dz = position.z - centerZ;
      const distance = dx * dx + dz * dz;
      if (distance < bestDistance) {
        bestDistance = distance;
        closest = district;
      }
    });
    return closest;
  }

  update(delta, playerPosition = null, velocity = null) {
    this.neonTime.value += delta;
    const time = this.neonTime.value;
    if (playerPosition) this.instances.updateVisibility(playerPosition);
    this.updateRain(delta, playerPosition, velocity);

    if (this.skySearchlights.length === 0) return;

    this.skySearchlights.forEach((searchlight) => {
      const swing = Math.sin(time * searchlight.sweepSpeed + searchlight.phase);
      const nod = Math.sin(time * (searchlight.sweepSpeed * 1.35) + searchlight.phase * 0.8);
      searchlight.group.rotation.y = searchlight.heading + swing * searchlight.yawAmplitude;
      searchlight.head.rotation.z = searchlight.pitchBase + nod * searchlight.pitchAmplitude;
    });
  }

  updateRain(delta, playerPosition, velocity) {
    if (!this.rain) return;

    const { positions, anchors, speeds, lengths, span, minY, maxY, wind, mesh } = this.rain;
    // Recenter the volume without carrying the drops along with the taxi.
    const dx = (playerPosition?.x ?? 0) - mesh.position.x;
    const dz = (playerPosition?.z ?? 0) - mesh.position.z;
    mesh.position.x += dx;
    mesh.position.z += dz;
    const driftX = wind.x * delta - dx % (2 * span);
    const driftZ = wind.z * delta - dz % (2 * span);
    const vx = (velocity?.x ?? 0) - wind.x;
    const vy = velocity?.y ?? 0;
    const vz = (velocity?.z ?? 0) - wind.z;

    for (let i = 0; i < speeds.length; i += 1) {
      const anchorIndex = i * 3;
      const index = i * 6;

      anchors[anchorIndex] += driftX;
      anchors[anchorIndex + 1] -= speeds[i] * delta;
      anchors[anchorIndex + 2] += driftZ;

      if (anchors[anchorIndex + 1] < minY) {
        anchors[anchorIndex] = randRange(-span, span);
        anchors[anchorIndex + 1] = randRange(maxY - 30, maxY);
        anchors[anchorIndex + 2] = randRange(-span, span);
      } else {
        if (anchors[anchorIndex] < -span) anchors[anchorIndex] += span * 2;
        if (anchors[anchorIndex] > span) anchors[anchorIndex] -= span * 2;
        if (anchors[anchorIndex + 2] < -span) anchors[anchorIndex + 2] += span * 2;
        if (anchors[anchorIndex + 2] > span) anchors[anchorIndex + 2] -= span * 2;
      }

      positions[index] = anchors[anchorIndex];
      positions[index + 1] = anchors[anchorIndex + 1];
      positions[index + 2] = anchors[anchorIndex + 2];
      const exposure = lengths[i] / speeds[i] * 0.65;
      positions[index + 3] = anchors[anchorIndex] + vx * exposure;
      positions[index + 4] = anchors[anchorIndex + 1] + lengths[i] + vy * exposure;
      positions[index + 5] = anchors[anchorIndex + 2] + vz * exposure;
    }

    mesh.geometry.attributes.position.needsUpdate = true;
  }
}
