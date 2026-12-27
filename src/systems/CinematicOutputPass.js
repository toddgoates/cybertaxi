import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

// Grade scene-linear HDR after bloom. Keep Three's ACES transform, exposure
// (including lightning), and final display conversion in the same draw.
const gradingShader = `
  uniform float gradeExposure, gradeContrast, gradeSaturation;
  uniform float gradeTemperature, gradeIntensity, gradeStorm, districtWarmth;
  uniform bool compareOriginal;

  vec3 cinematicToneMapping(vec3 source) {
    if (compareOriginal || gradeIntensity <= 0.0) return ACESFilmicToneMapping(source);

    vec3 rgb = max(source, vec3(0.0)) * exp2(gradeExposure);
    const vec3 lumaWeights = vec3(0.2126, 0.7152, 0.0722);
    float luma = dot(rgb, lumaWeights);
    float shadow = 1.0 - smoothstep(0.018, 0.19, luma);
    float highlight = smoothstep(0.18, 0.85, luma);

    // Pivot contrast at middle gray. Limit the slope in the toe and shoulder.
    float stops = clamp(log2((luma + 0.02) / 0.20), -2.0, 1.5);
    rgb *= exp2(stops * (gradeContrast - 1.0));
    float warmth = gradeTemperature + districtWarmth - 0.18 * gradeStorm;
    rgb *= exp2(vec3(0.32, 0.035, -0.30) * warmth * (1.0 - 0.65 * highlight));

    // Indigo shadows with a small violet lift for detail in dark metal.
    rgb *= mix(vec3(1.0), vec3(1.06, 0.91, 1.12), shadow);
    rgb += shadow * vec3(0.0032, 0.0012, 0.0055);

    // Bias existing hues rather than tinting white signage and navigation text.
    float peak = max(max(rgb.r, rgb.g), rgb.b);
    vec3 hue = rgb / max(peak, 0.001);
    float cyan = max(0.0, min(hue.g, hue.b) - hue.r);
    float magenta = max(0.0, min(hue.r, hue.b) - hue.g);
    float amber = max(0.0, min(hue.r, hue.g) - hue.b);
    rgb *= vec3(1.0) + smoothstep(0.09, 0.7, peak) * (
      cyan * vec3(-0.12, 0.22, 0.03) +
      magenta * vec3(0.13, -0.15, 0.08) +
      amber * vec3(0.18, -0.06, -0.14)
    );

    // Reduce saturation gain near the gamut boundary instead of clipping
    // negative channels. Storms ease toward cooler, slightly quieter colors.
    float gray = dot(rgb, lumaWeights);
    float floorChannel = min(min(rgb.r, rgb.g), rgb.b);
    float gain = gradeSaturation - 1.0 - 0.055 * gradeStorm;
    gain = min(gain, 0.8 * floorChannel / max(gray - floorChannel, 0.001));
    rgb += (rgb - gray) * gain;

    // Roll off hot emitters together across channels to preserve their hue.
    peak = max(max(rgb.r, rgb.g), rgb.b);
    float excess = max(peak - 1.15, 0.0);
    rgb *= 1.0 - (excess - excess / (1.0 + 0.28 * excess)) / max(peak, 0.001);
    vec3 mapped = ACESFilmicToneMapping(mix(source, rgb, gradeIntensity));
    // ACES can saturate a single channel on vivid neon. Reserve a narrow
    // shoulder there, using the unclamped source to distinguish bright cores.
    vec3 shoulder = smoothstep(vec3(0.90), vec3(1.0), mapped);
    return mapped - shoulder * (0.045 * gradeIntensity) / (1.0 + 0.45 * source * toneMappingExposure);
  }
`;

export class CinematicOutputPass extends OutputPass {
  constructor() {
    super();
    Object.assign(this.uniforms, {
      gradeExposure: { value: 0 },
      gradeContrast: { value: 1 },
      gradeSaturation: { value: 1 },
      gradeTemperature: { value: 0 },
      gradeIntensity: { value: 0 },
      gradeStorm: { value: 0 },
      districtWarmth: { value: 0 },
      compareOriginal: { value: false },
    });
    this.material.fragmentShader = this.material.fragmentShader
      .replace('ACESFilmicToneMapping', 'cinematicToneMapping')
      .replace('#include <tonemapping_pars_fragment>', `#include <tonemapping_pars_fragment>\n${gradingShader}`);
  }

  configure({ mode, exposure, contrast, saturation, temperature, intensity }) {
    const u = this.uniforms;
    u.gradeExposure.value = exposure;
    u.gradeContrast.value = contrast;
    u.gradeSaturation.value = saturation;
    u.gradeTemperature.value = temperature;
    u.gradeIntensity.value = mode === 'original' ? 0 : intensity;
  }

  update(storm, compareOriginal) {
    this.uniforms.gradeStorm.value = storm;
    this.uniforms.compareOriginal.value = compareOriginal;
  }
}
