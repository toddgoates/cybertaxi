import * as THREE from 'three';

// Match the bloom filter's linear luminance so saturated pinks can glow
// alongside brighter greens without driving any one channel too far.
export function neonColor(hex, luminance) {
  const color = new THREE.Color(hex);
  const brightness = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
  return color.multiplyScalar(Math.min(5, luminance / Math.max(brightness, 0.01)));
}
