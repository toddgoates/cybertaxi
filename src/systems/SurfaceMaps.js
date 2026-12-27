import * as THREE from 'three';

// Small, seamless material tiles. Only albedo is sRGB; normals and the packed
// roughness (G) / metalness (B) channels contain linear data.
function tile(size, pixels, color = false) {
  const map = new THREE.DataTexture(new Uint8Array(pixels.buffer), size, size);
  if (color) map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

function makeSurface(size, sample, withColor = false) {
  const packed = new Uint8ClampedArray(size * size * 4);
  const normals = new Uint8ClampedArray(packed.length);
  const albedo = withColor ? new Uint8ClampedArray(packed.length) : null;
  const heights = new Float32Array(size * size);
  let seed = 7241;
  for (let i = 0; i < heights.length; i++) {
    seed = (seed * 16807) % 2147483647;
    const [height, roughness, metalness, rgb] = sample(i % size, Math.floor(i / size), seed / 2147483647 - 0.5);
    heights[i] = height;
    packed.set([255, roughness, metalness, 255], i * 4);
    if (albedo) albedo.set([...rgb, 255], i * 4);
  }
  const at = (x, y) => heights[((y + size) % size) * size + (x + size) % size];
  const normal = new THREE.Vector3();
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      normal.set(at(x - 1, y) - at(x + 1, y), at(x, y - 1) - at(x, y + 1), 1).normalize();
      normals.set([128 + 127 * normal.x, 128 + 127 * normal.y, 128 + 127 * normal.z, 255], (y * size + x) * 4);
    }
  }
  const surface = { normalMap: tile(size, normals), roughnessMap: tile(size, packed) };
  if (albedo) {
    surface.map = tile(size, albedo, true);
    surface.metalnessMap = surface.roughnessMap;
  }
  return surface;
}

const facades = new Map();

export function facadeMaps(style) {
  if (facades.has(style)) return facades.get(style);
  const industrial = style === 'industrial';
  const glass = style === 'glass';
  const maps = makeSurface(64, (x, y, grain) => {
    const u = x % 16;
    const v = 15 - y % 16;
    const streak = Math.sin(x * Math.PI / 8) * 6 + grain * 15;
    if (u === 1 || v === 15 || (glass && u === 7)) {
      return [0.38, 78 + streak, 230, [108, 126, 151]]; // aluminum mullions
    }
    if (u >= 2 && u < (industrial ? 16 : 14) && v >= (industrial ? 7 : glass ? 2 : 4)) {
      return [grain * 0.012, 33 + grain * 12, 0, [24, 40, 62]];
    }
    const dust = streak - (v === 0 ? 18 : 0);
    return [0.22 + grain * 0.09, 209 + streak, 0, [78 + dust, 83 + dust, 98 + dust]];
  }, true);
  facades.set(style, maps);
  return maps;
}

// Shared by painted panels, exposed metal and rubber at different strengths.
export const finishMaps = makeSurface(128, (x, y, grain) => {
  const scratch = y % 37 === 7 && x > 23 && x < 64;
  const brushing = Math.sin(y * Math.PI * 0.75) * 0.08;
  return [scratch ? -0.6 : grain * 0.28 + brushing, scratch ? 246 : 206 + grain * 48 + brushing * 120, 0];
});

// Recessed seams and exposed edges follow the existing rounded panel UVs.
export const paintMaps = makeSurface(128, (x, y, grain) => {
  const edge = Math.min(x, y, 127 - x, 127 - y);
  if (edge === 7) return [-0.65, 179, 196, [82, 93, 112]];
  if (edge === 8) return [0.12, 68, 212, [210, 227, 255]];
  const shade = 246 + grain * 12 - (edge < 7 ? 32 : 0);
  return [grain * 0.075, 99 + grain * 28, 116, [shade, shade, shade]];
}, true);

const lens = new Uint8ClampedArray(128 * 128 * 4);
for (let i = 0; i < 128 * 128; i++) {
  const y = Math.floor(i / 128);
  const light = i % 8 < 2 || y < 12 || y > 115 ? 60 : 255;
  lens.set([light, light, light, 255], i * 4);
}
export const lensMap = tile(128, lens, true);

const streets = new Map();

export function streetMaps(repeat) {
  if (streets.has(repeat)) return streets.get(repeat);
  const maps = makeSurface(128, (x, y, grain) => {
    const lane = Math.min(x, y, 127 - x, 127 - y) < 12;
    const wet = Math.sin(x * Math.PI / 16) * Math.cos(y * Math.PI / 32);
    return [grain * 0.18 + (lane ? 0 : 0.5), (lane ? 96 : 165) + wet * 44 + grain * 38, 0];
  });
  for (const map of Object.values(maps)) {
    map.repeat.setScalar(repeat);
    map.offset.setScalar((1 - repeat) / 2);
  }
  streets.set(repeat, maps);
  return maps;
}
