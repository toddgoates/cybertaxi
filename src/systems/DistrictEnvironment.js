import * as THREE from 'three';

const colors = ['zenith', 'horizon', 'glow', 'fog', 'haze', 'skyLight', 'fill'];
const scalars = ['density', 'hazeStrength', 'reflections', 'warmth'];

// Navigation uses the nearest district, but light is a continuous field.
// Normalized Gaussian weights blend all neighbors at a junction. Subtract
// the closest distance before exponentiation to stay stable outside town.
export class DistrictEnvironment {
  constructor({ districts, districtSpacing, districtBlendWidth }) {
    this.falloff = 2 / (districtSpacing * districtBlendWidth);
    this.sources = districts.map(({ grid, environment }) => {
      const source = { ...environment, x: grid.x * districtSpacing, z: grid.y * districtSpacing };
      for (const key of colors) source[key] = new THREE.Color(environment[key]);
      return source;
    });
    for (const key of colors) this[key] = new THREE.Color();
    this.update(this.sources[0]);
  }

  update({ x, z }) {
    let closest = Infinity;
    for (const source of this.sources) {
      source.distanceSq = (source.x - x) ** 2 + (source.z - z) ** 2;
      closest = Math.min(closest, source.distanceSq);
    }
    let total = 0;
    for (const source of this.sources) {
      source.weight = Math.exp((closest - source.distanceSq) * this.falloff);
      total += source.weight;
    }
    for (const key of colors) this[key].setRGB(0, 0, 0);
    for (const key of scalars) this[key] = 0;
    for (const source of this.sources) {
      const w = source.weight / total;
      for (const key of colors) {
        this[key].r += source[key].r * w;
        this[key].g += source[key].g * w;
        this[key].b += source[key].b * w;
      }
      for (const key of scalars) this[key] += source[key] * w;
    }
  }
}
