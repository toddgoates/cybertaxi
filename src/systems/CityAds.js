import * as THREE from 'three';

// Each campaign has a fixed wordmark, an icon and a separate scrolling line.
// The same masks work with any district's HDR palette.
export const CAMPAIGNS = [
  { name: 'IONJET', copy: 'SKY EXPRESS   /   NEXT FLIGHT  03:00', logo: 'M10 95L64 15H91L37 95ZM52 95L88 44H108L74 95Z' },
  { name: 'SORA', copy: 'CLOUD HOTELS   /   SLEEP ABOVE THE RAIN', logo: 'M8 67A48 48 0 0 1 104 67ZM14 76H98V84H14ZM28 92H84V99H28Z' },
  { name: 'KILO-9', copy: 'HEAVY FREIGHT   /   ALL DISTRICTS', logo: 'M8 20H30V94H8ZM38 57L70 20H99L66 57L99 94H70Z' },
  { name: 'YUMI', copy: 'MIDNIGHT RAMEN   /   OPEN  24 : 7', logo: 'M7 54H105Q92 94 56 94Q20 94 7 54ZM22 43L30 13H41L33 43ZM49 43L57 13H68L60 43ZM76 43L84 13H95L87 43Z' },
  { name: 'FLUX', copy: 'RAPID CHARGE   /   GO FURTHER', logo: 'M55 6H94L62 46H96L23 108L43 65H13Z' },
  { name: 'VESPER', copy: 'NIGHT RADIO   /   LIVE ON  88.4', logo: 'M8 39H22V72H8ZM29 22H43V89H29ZM50 7H64V104H50ZM71 26H85V85H71ZM92 40H106V71H92Z' },
  { name: 'AXORA', copy: 'ORBITAL DATA   /   ALWAYS IN RANGE', logo: 'M55 7L106 96H83L55 48L27 96H4ZM55 66L72 96H38Z' },
  { name: 'LUMEN', copy: 'OPTICAL LABS   /   SEE THE UNSEEN', logo: 'M5 56Q56 -18 107 56Q56 130 5 56ZM30 56A26 26 0 1 0 82 56A26 26 0 1 0 30 56ZM45 56A11 11 0 1 0 67 56A11 11 0 1 0 45 56Z' },
];

function campaignAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256 * CAMPAIGNS.length;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  CAMPAIGNS.forEach(({ name, copy, logo }, i) => {
    ctx.save();
    ctx.translate(0, i * 256);
    ctx.fillStyle = '#fff';
    ctx.save();
    ctx.translate(24, 35);
    ctx.fill(new Path2D(logo), 'evenodd');
    ctx.restore();
    ctx.textAlign = 'center';
    ctx.font = 'italic 900 99px Arial, sans-serif';
    ctx.fillText(name, 310, 126, 324);
    ctx.fillRect(26, 160, 460, 4);
    ctx.font = 'bold 32px monospace';
    ctx.fillText(copy, 256, 219, 464);
    ctx.restore();
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function screen(map, time, hologram, signs) {
  const rows = signs.brands.map(name => {
    const index = CAMPAIGNS.findIndex(campaign => campaign.name === name);
    if (index < 0) throw new Error(`Unknown campaign: ${name}`);
    // CanvasTexture uploads with the first campaign at the top.
    return CAMPAIGNS.length - index - 1;
  });
  const material = new THREE.MeshBasicMaterial({
    map, transparent: hologram, depthWrite: !hologram,
    side: hologram ? THREE.DoubleSide : THREE.FrontSide,
    blending: hologram ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  material.forceSinglePass = true;
  material.userData.citySign = !hologram;
  material.defines = { AD_ROWS: `${CAMPAIGNS.length}.0`, PLAYLIST_SIZE: rows.length };
  material.defines[`SIGN_${signs.style.toUpperCase()}`] = 1;
  if (hologram) material.defines.PROJECTION = 1;
  material.onBeforeCompile = shader => {
    shader.uniforms.cityTime = time;
    shader.uniforms.adSpeed = { value: signs.speed };
    shader.uniforms.playlist = { value: new Float32Array(rows) };
    shader.vertexShader = `uniform float cityTime, adSpeed; varying vec4 ad;\n${shader.vertexShader}`
      .replace('#include <color_vertex>', `
        #include <color_vertex>
        float seed = fract(dot(instanceMatrix[3].xyz, vec3(0.731, 0.157, 0.413)));
        float clock = cityTime * adSpeed * (0.78 + 0.42 * fract(seed * 57.0)) + seed * 91.0;
        float large = step(14.0, length(instanceMatrix[0].xyz));
        ad = vec4(seed, clock, large, 0.0);
        // Large boards alternate campaigns behind a short horizontal wipe.
        float cycle = clock / 15.0;
        ad.w = floor(seed * float(PLAYLIST_SIZE)) + large * floor(cycle);
        float dip = smoothstep(0.96, 1.0, sin(clock * 0.56)) * sin(clock * 12.0);
        vColor.rgb *= 0.91 + 0.07 * sin(clock * 1.45) + 0.075 * dip;
      `);
    shader.fragmentShader = `uniform float playlist[PLAYLIST_SIZE]; varying vec4 ad;\n${shader.fragmentShader}`
      .replace('#include <map_fragment>', `
        vec2 p = vMapUv;
        #ifdef PROJECTION
          if (!gl_FrontFacing) p.x = 1.0 - p.x;
        #endif
        float row = ad.w;
        float wipe = fract(ad.y / 15.0) * 12.0;
        row -= ad.z * step(wipe, p.x);
        vec2 sampleUv = p;
        // Hold the wordmark still while the advertisement moves beneath it.
        if (p.y < 0.31 && (ad.z > 0.5 || ad.x < 0.44)) {
          sampleUv.x = fract(p.x + ad.y * 0.093);
        }
        float slot = playlist[int(mod(row, float(PLAYLIST_SIZE)))];
        sampleUv.y = (slot + clamp(p.y, 0.023, 0.977)) / AD_ROWS;
        // Ignore the discontinuities at the ticker wrap and slide boundary.
        vec2 scale = vec2(1.0, 1.0 / AD_ROWS);
        float ink = textureGrad(map, sampleUv, dFdx(p) * scale, dFdy(p) * scale).r;
        float sweep = 1.0 - smoothstep(0.0, 0.21, abs(p.x - fract(ad.y * 0.15) * 1.6 + 0.3));
        float block = floor(p.x * 15.0);
        float chase = 1.0 - smoothstep(0.0, 0.26, fract(ad.y * 0.24 - block / 15.0));
        float trim = step(p.y, 0.026) * step(0.16, fract(p.x * 15.0)) * (0.11 + 0.44 * chase);
        #ifdef SIGN_HAZARD
          trim = step(min(p.y, 1.0 - p.y), 0.055) * step(0.5, fract(14.0 * p.x + 7.0 * p.y)) * 0.48;
        #elif defined(SIGN_MINIMAL)
          trim = 0.28 * step(min(p.x, 1.0 - p.x), 0.012);
        #elif defined(SIGN_FESTIVAL)
          vec2 bulb = vec2(fract(18.0 * p.x) - 0.5, (min(p.y, 1.0 - p.y) - 0.04) * 9.0);
          trim = (1.0 - smoothstep(0.21, 0.32, length(bulb))) * (0.38 + 0.46 * chase);
        #endif
        diffuseColor.rgb *= 0.009 + ink * (0.73 + 0.23 * sweep) + trim;
        #ifdef PROJECTION
          float lines = sin(p.y * 245.0 - ad.y * 2.0) * (1.0 - smoothstep(0.004, 0.02, fwidth(p.y)));
          diffuseColor.a = (0.56 + 0.13 * lines) * smoothstep(0.0, 0.1, p.y);
          #ifdef USE_FOG
            diffuseColor.a *= smoothstep(4.0, 16.0, vFogDepth) * (1.0 - smoothstep(105.0, 235.0, vFogDepth));
          #endif
        #endif
      `);
    if (hologram) {
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        transformed.y += 0.035 * sin(ad.y * 0.74);
      `);
    }
  };
  return material;
}

// Local +X is the direction of travel. The same strip can be laid flat
// on a pad or mounted along the fascia of an elevated transit link.
function directionStrip(time) {
  const material = new THREE.MeshBasicMaterial();
  material.onBeforeCompile = shader => {
    shader.uniforms.cityTime = time;
    shader.vertexShader = `uniform float cityTime; varying vec3 guide;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', `
        #include <begin_vertex>
        float seed = fract(dot(instanceMatrix[3].xz, vec2(0.17, 0.61)));
        guide = vec3(uv, cityTime * (0.33 + seed * 0.12) + seed);
      `);
    shader.fragmentShader = `varying vec3 guide;\n${shader.fragmentShader}`
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        float cell = guide.x * 4.0;
        float edge = abs(fract(cell) - 0.74 + abs(guide.y - 0.5) * 1.1);
        float arrow = 1.0 - smoothstep(0.115, 0.14 + fwidth(cell), edge);
        float pulse = 1.0 - smoothstep(0.0, 0.68, fract(guide.z - floor(cell) * 0.25));
        diffuseColor.rgb *= 0.008 + arrow * (0.24 + 0.64 * pulse);
      `);
  };
  return material;
}

export function createCityAds(time, districts) {
  const atlas = campaignAtlas();
  const screens = new Map(districts.map(({ name, signs }) => [name, {
    sign: screen(atlas, time, false, signs),
    hologram: screen(atlas, time, true, signs),
  }]));
  return { screens, guide: directionStrip(time) };
}
