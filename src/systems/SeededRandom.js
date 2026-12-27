import * as THREE from 'three';

export function createSeededRandom(seed) {
  let value = THREE.MathUtils.euclideanModulo(Math.trunc(seed) * 9973 + 17, 2147483646) + 1;
  const random = () => {
    value = (value * 16807) % 2147483647;
    return (value - 1) / 2147483646;
  };
  random.range = (min, max) => min + random() * (max - min);
  random.pick = (list) => list[Math.floor(random() * list.length)];
  return random;
}
