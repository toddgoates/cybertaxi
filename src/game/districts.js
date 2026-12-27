// Grid Y maps to world Z. Keep seed offsets stable when adding profiles.
// Height is the seeded min/max range; repeated styles and types add weight.
// Smaller traffic spacing means busier lanes. Campaigns reference CityAds.
export const DISTRICTS = [
  {
    name: 'Neon Downtown', grid: { x: -1, y: -1 }, seedOffset: 0,
    density: 0.92, height: [30, 110],
    architecture: {
      styles: ['stepped', 'round', 'fork', 'fork', 'cantilever', 'round', 'hex'],
      landmark: 'gate', balconies: 0.23, ribs: 0.73, backdrop: ['round', 'box', 'hex'],
    },
    palette: [0x12d7ff, 0xff4fd8, 0xb86bff], windows: [0x48deff, 0xff65c9, 0x8a9aff],
    surface: { type: 'concrete', trim: 0x12192b, tint: 0xb5c9ff, roughness: 0.82, metalness: 0.94, bays: [0.94, 1] },
    signs: { style: 'marquee', chance: 0.78, holograms: 0.15, speed: 1.1, brands: ['IONJET', 'VESPER', 'FLUX', 'SORA'] },
    roof: { feature: 'broadcast', chance: 0.35, tanks: 0.16, dishes: 0.31, masts: 0.38, mastHeight: 10 },
    traffic: { spacing: 44, types: ['commuter', 'commuter', 'taxi', 'taxi', 'transport', 'drone'] },
    environment: {
      zenith: 0x05101c, horizon: 0x412261, glow: 0xff4fd8, fog: 0x2a3563, density: 1,
      haze: 0x485e89, hazeStrength: 1, skyLight: 0x7fd7ff, fill: 0x8e6cff, reflections: 1.45, warmth: 0,
    },
  },
  {
    name: 'Industrial Sector', grid: { x: 1, y: -1 }, seedOffset: 10000,
    density: 0.78, height: [16, 70],
    architecture: {
      styles: ['stepped', 'hex', 'round', 'cantilever', 'stepped', 'cantilever'],
      landmark: 'reactor', balconies: 0.06, ribs: 0.19, backdrop: ['box', 'hex', 'box'],
    },
    palette: [0xffbd45, 0xff7837, 0xff4936], windows: [0xffb957, 0xff8d49, 0xffdc99, 0x97bece],
    surface: { type: 'industrial', trim: 0x302421, tint: 0xe4ad88, roughness: 1, metalness: 0.8, bays: [1.45, 1.38] },
    signs: { style: 'hazard', chance: 0.33, holograms: 0.04, speed: 0.76, brands: ['KILO-9', 'FLUX', 'IONJET'] },
    roof: { feature: 'stacks', chance: 0.68, tanks: 0.84, dishes: 0.08, masts: 0.16, mastHeight: 7 },
    traffic: { spacing: 70, types: ['transport', 'transport', 'transport', 'drone', 'commuter'] },
    environment: {
      zenith: 0x0b0d19, horizon: 0x643331, glow: 0xff7937, fog: 0x573943, density: 1.15,
      haze: 0x945a3a, hazeStrength: 1.24, skyLight: 0xffbc84, fill: 0xa57592, reflections: 1.12, warmth: 0.22,
    },
  },
  {
    name: 'Corporate Spires', grid: { x: -1, y: 1 }, seedOffset: 20000,
    density: 0.88, height: [60, 170],
    architecture: {
      styles: ['tapered', 'tapered', 'hex', 'fork', 'round', 'tapered', 'hex'],
      landmark: 'spire', balconies: 0.05, ribs: 1, backdrop: ['tapered', 'hex', 'tapered'],
    },
    palette: [0x7c98ff, 0x7bfff8, 0xe0f7ff], windows: [0x99baff, 0x88e3ff, 0xc4d5ff],
    surface: { type: 'glass', trim: 0x1d2d48, tint: 0x96ceff, roughness: 0.56, metalness: 1, bays: [0.84, 1.1] },
    signs: { style: 'minimal', chance: 0.31, holograms: 0.06, speed: 0.64, brands: ['AXORA', 'LUMEN', 'SORA'] },
    roof: { feature: 'fins', chance: 0.56, tanks: 0.09, dishes: 0.28, masts: 0.55, mastHeight: 14 },
    traffic: { spacing: 54, types: ['commuter', 'commuter', 'commuter', 'taxi', 'drone'] },
    environment: {
      zenith: 0x06111f, horizon: 0x1e4475, glow: 0x57d9ff, fog: 0x263e67, density: 0.87,
      haze: 0x497ba4, hazeStrength: 0.76, skyLight: 0xaeeaff, fill: 0x698aff, reflections: 1.65, warmth: -0.12,
    },
  },
  {
    name: 'Night Market', grid: { x: 1, y: 1 }, seedOffset: 30000,
    density: 0.84, height: [18, 82],
    architecture: {
      styles: ['stepped', 'cantilever', 'round', 'stepped', 'cantilever', 'fork'],
      landmark: 'pagoda', balconies: 0.78, ribs: 0.3, backdrop: ['box', 'round', 'box'],
    },
    palette: [0xffe454, 0xff45af, 0x63ff9d], windows: [0xff9657, 0xff66ad, 0xffdf8b, 0xbf85ff],
    surface: { type: 'concrete', trim: 0x31172b, tint: 0xffb3d2, roughness: 0.95, metalness: 0.62, bays: [0.8, 0.8] },
    signs: { style: 'festival', chance: 0.94, holograms: 0.23, speed: 1.05, brands: ['YUMI', 'VESPER', 'SORA', 'YUMI'] },
    roof: { feature: 'lanterns', chance: 0.65, tanks: 0.26, dishes: 0.13, masts: 0.18, mastHeight: 7 },
    traffic: { spacing: 49, types: ['taxi', 'drone', 'drone', 'transport', 'commuter'] },
    environment: {
      zenith: 0x100817, horizon: 0x622459, glow: 0xff5585, fog: 0x492953, density: 1.05,
      haze: 0x904a83, hazeStrength: 1.09, skyLight: 0xffa4c7, fill: 0xb76cff, reflections: 1.36, warmth: 0.09,
    },
  },
];
