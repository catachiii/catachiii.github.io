/*
 * Sky: the Sun as photographed from the ground.
 *
 * A dependency-free WebGL2 port of the `Sky` effect from Solaris
 * (https://github.com/thecuvii/solaris, https://solaris.cuvii.dev/sky/).
 * The fragment shader and the CPU-side constants are Solaris' own; only the
 * React wrapper was replaced by the small renderer at the bottom of this file.
 * One setting is added to the shader: `flareArtifacts` (see DEFAULTS).
 *
 * ---------------------------------------------------------------------------
 * MIT License
 *
 * Copyright (c) 2026 Cuvii
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 * ---------------------------------------------------------------------------
 */
(function (global) {
  "use strict";

  // Full-screen triangle; drawn with gl.drawArrays(gl.TRIANGLES, 0, 3).
  const VERTEX_SHADER = `#version 300 es
precision highp float;

void main() {
  vec2 position = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

  const FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform float uCloudStreaks;
uniform float uDuskFlush;
uniform float uExposure;
uniform float uField;
uniform float uFlare;
uniform float uFlareArtifacts;
uniform float uFlareRays;
uniform float uFlareStar;
uniform float uGlare;
uniform float uHaze;
uniform vec2 uResolution;
uniform float uSaturation;
uniform float uSeeingAmount;
uniform float uSunElevation;
uniform float uSunScale;
uniform float uTime;

// Per-frame constants that depend only on the settings above. Evaluated once
// on the CPU (see frameConstants) instead of once per fragment.
uniform float uApparentBottom;
uniform float uApparentCentre;
uniform float uApparentTop;
uniform float uBloomInner;
uniform float uBloomOuter;
uniform vec3 uBloomTint;
uniform float uCentreLuminance;
uniform float uDirectSunFactor;
uniform float uDrift;
uniform float uFlareAmount;
uniform vec2 uFlarePos;
uniform float uFlareRad;
uniform float uGlowScale;
uniform vec3 uGlowTint;
uniform vec3 uOpticalDepth;
uniform float uOver;
uniform float uSeeingPhase;
uniform float uSkyLightFactor;
uniform vec3 uSunTransmittance;


uniform vec2 uCompositionCenter;
uniform float uCompositionScale;

vec2 compositionPosition() {
  return (gl_FragCoord.xy - uCompositionCenter) * 2.0 / uCompositionScale;
}

out vec4 fragColor;

const float PI = 3.141592653589793;
// Apparent solar radius in degrees (0.533 deg diameter).
const float SUN_RADIUS = 0.2665;
// Editorial exaggeration of the differential extinction across the disc.
const float DISC_GRADIENT_STRETCH = 2.5;
// Single-scatter sky gain relative to the disc-centre exposure reference.
const float SKY_GAIN = 0.22;
const vec3 LUMINANCE = vec3(0.2126, 0.7152, 0.0722);
// Sea-level zenith optical depths for ~(650, 550, 450) nm.
const vec3 TAU_RAYLEIGH = vec3(0.050, 0.098, 0.218);
const vec3 TAU_AEROSOL = vec3(0.045, 0.050, 0.060);
// Chappuis band: green/yellow peak (Heckel / Frostbite RGB fit, zenith-OD units).
const vec3 TAU_OZONE = vec3(0.012, 0.035, 0.0016);
// Neckel per-wavelength limb-darkening exponents (blue darkens fastest).
const vec3 LIMB_EXPONENT = vec3(0.397, 0.503, 0.652);
const vec3 GLARE_TINT = vec3(1.0, 0.80, 0.46);
const vec3 INDIGO_FIELD = vec3(0.016, 0.014, 0.032);

float hash11(float p) {
  return fract(sin(p * 127.1) * 43758.5453123);
}

float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float valueNoise1(float x) {
  float i = floor(x);
  float f = fract(x);
  float u = f * f * (3.0 - 2.0 * f);
  return mix(hash11(i), hash11(i + 1.0), u);
}

float valueNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm2(vec2 p) {
  return 0.55 * valueNoise2(p) +
    0.3 * valueNoise2(p * 2.07 + vec2(3.1, 7.7)) +
    0.15 * valueNoise2(p * 4.19 + vec2(9.3, 1.7));
}

// One cirrus sheet: long filaments across the view, broken along their length.
// x is density, y is a silver-lining mask that peaks on the filament edge.
vec2 cirrusSheet(
  vec2 field,
  float tilt,
  float alongScale,
  float acrossScale,
  float drift,
  float seed
) {
  float cosine = cos(tilt);
  float sine = sin(tilt);
  float along = field.x * cosine + field.y * sine;
  float across = -field.x * sine + field.y * cosine;
  vec2 p = vec2(along * alongScale + drift, across * acrossScale + seed);
  vec2 warp = vec2(
    fbm2(p * 0.42 + vec2(seed, 4.6)),
    fbm2(p * 0.42 + vec2(9.1, seed))
  ) - 0.5;
  p += warp * 0.62;
  float body = fbm2(p);
  float grain = fbm2(p * 2.35 + vec2(14.0, seed));
  float band = smoothstep(0.36, 0.56, body) * (1.0 - smoothstep(0.64, 0.9, body));
  float breakup = smoothstep(0.22, 0.68, fbm2(vec2(along * 0.18 + drift * 0.22, across * 1.15 + seed)));
  band *= mix(0.5, 1.0, grain) * breakup;
  return vec2(band, band * (1.0 - band) * 4.0);
}

// Kasten–Young (1989) relative airmass; ~38 at the horizon.
float airmass(float elevationDegrees) {
  float h = max(elevationDegrees, 0.0);
  return 1.0 / (sin(radians(h)) + 0.50572 * pow(h + 6.07995, -1.6364));
}

vec3 transmittance(float elevationDegrees) {
  return exp(-uOpticalDepth * airmass(elevationDegrees));
}

float rayleighPhase(float mu) {
  return (3.0 / (16.0 * PI)) * (1.0 + mu * mu);
}

float miePhase(float mu) {
  float g = mix(0.65, 0.82, uHaze);
  float gg = g * g;
  float num = 3.0 * (1.0 - gg) * (1.0 + mu * mu);
  float den = (8.0 * PI) * (2.0 + gg) * pow(max(1.0 + gg - 2.0 * g * mu, 1e-4), 1.5);
  return num / den;
}

// Heckel skyDome softSunDisc: gaussian core, limb roll-off, exponential halo.
float softSunDisc(float theta, float radius) {
  float safeRadius = max(radius, 1e-5);
  float core = exp(-pow(theta / max(safeRadius * 0.7, 1e-5), 2.0));
  float limb = smoothstep(safeRadius * 1.3, safeRadius * 0.2, theta);
  float halo = exp(-theta / max(safeRadius * 18.0, 1e-5));
  return core * limb + 0.25 * halo;
}

vec3 saturateColor(vec3 color, float amount) {
  float luminance = max(dot(color, LUMINANCE), 0.0);
  return mix(vec3(luminance), color, amount);
}

// Lens flare after mu6k (Shadertoy 4sX3Rs), the pattern most procedural
// flares derive from. uv is frame space with the optical centre at 0 and
// the frame height spanning 1; pos is the sun in that space.
//
// Hotspot: a 1/r glow (long tail, unlike the gaussian camera glare) whose
// angular noise modulation gives the soft uneven rays seen in photos.
float flareRays(vec2 uv, vec2 pos, float rayGain, float sizeScale, float density) {
  vec2 main = uv - pos;
  float ang = atan(main.x, main.y);
  // Glow footprint grows with the disc's apparent size.
  float r = length(main) / sizeScale;
  float dist = pow(r, 0.1);
  // mu6k uses 1/(16r+1); the extra quadratic term shortens the tail so the
  // far field is veiled rather than flooded.
  float f0 = 1.0 / (r * r * 160.0 + r * 16.0 + 1.0);
  // Seamless in angle: noise is fed trig functions of the angle, as in mu6k.
  // Broad rays are always present; the fine set fades in with density.
  float coarse = sin(valueNoise1(sin(ang * 2.0 + pos.x) * 4.0 - cos(ang * 3.0 + pos.y)) * 16.0);
  float fine = sin(valueNoise1(sin(ang * 5.0) * 7.0 + cos(ang * 7.0) * 3.0 + 31.0) * 24.0);
  // Hairline streaks: density sets both how many angles the noise can light
  // up (frequency) and how few survive the threshold (power).
  float hairFreq = mix(3.0, 11.0, density);
  float hairNoise = valueNoise1(sin(ang * 9.0) * hairFreq + cos(ang * 13.0) * hairFreq * 0.45 + 57.0);
  float hair = pow(hairNoise, mix(30.0, 6.0, density));
  float rays = coarse * 0.1 + fine * 0.06 * density + hair * mix(0.55, 0.3, density);
  return f0 + f0 * (rays * rayGain + dist * 0.1 + 0.8);
}

// Aperture star: diaphragm diffraction spikes. Each spike is a soft line of
// roughly constant width that fades along its length, so it reads as a
// bright wedge near the disc and tapers out, not a hairline to the edge.
// Eight primary spikes plus a weaker interleaved set; lengths vary.
float apertureSpike(vec2 p, float dirAngle, float len, float width) {
  vec2 d = vec2(cos(dirAngle), sin(dirAngle));
  float along = dot(p, d);
  float across = abs(p.x * d.y - p.y * d.x);
  float w = width + along * 0.035;
  float taper = exp(-pow(max(along, 0.0) / len, 1.5));
  return exp(-pow(across / w, 2.0)) * taper * step(0.0, along);
}

float apertureStar(vec2 p, float rotation, float sizeScale) {
  p /= sizeScale;
  float star = 0.0;
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float a = rotation + fi * (PI / 4.0);
    float len = mix(0.09, 0.22, hash11(fi + 3.0));
    star += apertureSpike(p, a, len, 0.005);
    star += apertureSpike(p, a + PI / 8.0, len * 0.45, 0.0035) * 0.35;
  }
  return star;
}

// Ghosts: soft discs and Lorentzian blobs along the sun-to-centre axis in
// barrel-warped coordinates, each channel offset slightly for dispersion.
vec3 flareGhosts(vec2 uv, vec2 pos) {
  vec2 uvd = uv * length(uv);
  vec3 c = vec3(0.0);
  vec3 k;
  // Far Lorentzian blobs past the optical centre.
  k = vec3(0.8, 0.85, 0.9);
  c += vec3(
    1.0 / (1.0 + 32.0 * pow(length(uvd + k.x * pos), 2.0)),
    1.0 / (1.0 + 32.0 * pow(length(uvd + k.y * pos), 2.0)),
    1.0 / (1.0 + 32.0 * pow(length(uvd + k.z * pos), 2.0))
  ) * vec3(0.25, 0.23, 0.21) * 0.25;
  // Soft discs between the sun and the centre.
  vec2 uvx = mix(uv, uvd, -0.5);
  k = vec3(0.4, 0.45, 0.5);
  c += vec3(
    max(0.01 - pow(length(uvx + k.x * pos), 2.4), 0.0) * 6.0,
    max(0.01 - pow(length(uvx + k.y * pos), 2.4), 0.0) * 5.0,
    max(0.01 - pow(length(uvx + k.z * pos), 2.4), 0.0) * 3.0
  );
  // Tight discs.
  uvx = mix(uv, uvd, -0.4);
  k = vec3(0.2, 0.4, 0.6);
  c += vec3(
    max(0.01 - pow(length(uvx + k.x * pos), 5.5), 0.0) * 2.0,
    max(0.01 - pow(length(uvx + k.y * pos), 5.5), 0.0) * 2.0,
    max(0.01 - pow(length(uvx + k.z * pos), 5.5), 0.0) * 2.0
  );
  // Large disc on the sun side of the centre.
  uvx = mix(uv, uvd, -0.5);
  k = vec3(0.3, 0.325, 0.35);
  c += vec3(
    max(0.01 - pow(length(uvx - k.x * pos), 1.6), 0.0) * 6.0,
    max(0.01 - pow(length(uvx - k.y * pos), 1.6), 0.0) * 3.0,
    max(0.01 - pow(length(uvx - k.z * pos), 1.6), 0.0) * 5.0
  );
  return c;
}

vec3 acesToneMap(vec3 color) {
  return clamp(
    (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14),
    0.0,
    1.0
  );
}

vec3 linearToSrgb(vec3 color) {
  color = max(color, 0.0);
  vec3 low = color * 12.92;
  vec3 high = 1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055;
  return mix(low, high, step(vec3(0.0031308), color));
}

float interleavedGradientNoise(vec2 pixel) {
  return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
}

void main() {
  vec2 screen = compositionPosition();
  // Angular offset from the apparent disc centre, in degrees.
  vec2 angular = screen * (SUN_RADIUS / uSunScale);

  float trueCentre = uSunElevation;
  float apparentCentre = uApparentCentre;
  float apparentElev = apparentCentre + angular.y;

  // Seeing: low-frequency animated warp of the viewing direction near the horizon.
  vec2 discAngular = angular;
  if (uSeeingAmount > 0.0) {
    float horizonProximity = exp(-max(apparentElev, 0.0) / 2.5);
    vec2 seeing = vec2(
      fbm2(angular * 7.0 + vec2(uSeeingPhase * 0.55, 0.0)),
      fbm2(angular * 7.0 + vec2(13.7, -uSeeingPhase * 0.45))
    ) - 0.5;
    discAngular += seeing * (0.025 * uSeeingAmount * horizonProximity);
  }
  float discApparentElev = apparentCentre + discAngular.y;

  // Apparent -> true disc coordinate. The lower half is compressed more than
  // the upper half because refraction grows fastest toward the horizon.
  float yTrue = discApparentElev < apparentCentre
    ? (discApparentElev - apparentCentre) / max(apparentCentre - uApparentBottom, 1e-4) * SUN_RADIUS
    : (discApparentElev - apparentCentre) / max(uApparentTop - apparentCentre, 1e-4) * SUN_RADIUS;
  float radial = length(vec2(discAngular.x, yTrue)) / SUN_RADIUS;
  float edgeDistance = (radial - 1.0) * SUN_RADIUS;
  float outsideEdge = max(edgeDistance, 0.0);

  // Direct sunlight colour; the disc centre defines the exposure reference.
  vec3 sunTransmittance = uSunTransmittance;
  float centreLuminance = uCentreLuminance;
  float skyLightFactor = uSkyLightFactor;
  float directSunFactor = uDirectSunFactor;
  vec3 glowTint = uGlowTint;

  // Disc: per-row extinction, Neckel limb darkening, Heckel softSunDisc edge.
  float muLimb = sqrt(max(1.0 - radial * radial, 0.0));
  vec3 limb = mix(pow(vec3(muLimb), LIMB_EXPONENT), vec3(1.0), uHaze * 0.85);
  float rowElevation = trueCentre + yTrue * DISC_GRADIENT_STRETCH;
  vec3 discRadiance = transmittance(rowElevation) / centreLuminance * limb;
  discRadiance = saturateColor(discRadiance, uSaturation);
  float theta = length(vec2(discAngular.x, yTrue));
  float height = clamp(yTrue / SUN_RADIUS, -1.2, 1.2);
  // Physical path: Heckel softSunDisc, haze-widened. Poster path: keep the
  // geometric radius and let haze only blur the limb, so the grade cannot
  // paint the field.
  float physicalRadius = SUN_RADIUS * mix(1.0, 1.55, uHaze);
  float sunShapePhysical = softSunDisc(theta, physicalRadius);
  // Poster disc is a hard circle with ~1 px AA. Haze must not feather it.
  float pixelSoft = (SUN_RADIUS / max(uSunScale, 1e-4)) * 1.25 / max(uCompositionScale, 1.0);
  float sunShapePoster = 1.0 - smoothstep(SUN_RADIUS, SUN_RADIUS + pixelSoft, theta);
  float sunShape = mix(sunShapePhysical, sunShapePoster, uDuskFlush);
  float bloomWidth = SUN_RADIUS * 0.008;
  float posterBloom = exp(-pow(max(theta - SUN_RADIUS, 0.0) / max(bloomWidth, 1e-5), 2.0));
  // Same stops as the display grade: yellow → orange → hot magenta.
  float toAmber = smoothstep(0.95, 0.08, height);
  float toMagenta = smoothstep(0.18, -0.78, height);
  vec3 posterRamp = mix(vec3(1.16, 1.06, 0.34), vec3(1.08, 0.50, 0.08), toAmber);
  posterRamp = mix(posterRamp, vec3(1.04, 0.12, 0.44), toMagenta);

  // Cirrus / stratus: a few anisotropic sheets, not 1D scanlines. This is the
  // most expensive pass (15 fbm2 evaluations), so it is skipped entirely when
  // the streak amount is zero.
  float streaks = 1.0;
  float skyStreaks = 1.0;
  float streakLining = 0.0;
  if (uCloudStreaks > 0.0) {
    float streakHeight = mix(0.28, 1.0, exp(-max(discApparentElev, 0.0) / 11.0));
    vec2 streakField = vec2(angular.x, discApparentElev);
    vec2 sheetA = cirrusSheet(streakField, 0.045, 0.42, 11.0, uDrift * 0.085, 3.2);
    vec2 sheetB = cirrusSheet(streakField, -0.08, 0.28, 16.5, uDrift * 0.13, 18.7);
    vec2 sheetC = cirrusSheet(streakField, 0.12, 0.2, 22.0, uDrift * 0.055, 41.4);
    float streakOptical = (sheetA.x * 0.72 + sheetB.x * 0.5 + sheetC.x * 0.32) * streakHeight;
    streakLining = (sheetA.y * 0.7 + sheetB.y * 0.45 + sheetC.y * 0.28) * streakHeight;
    float streakDepth = streakOptical * uCloudStreaks;
    streaks = exp(-streakDepth * 1.85);
    skyStreaks = exp(-streakDepth * 0.42);
  }

  // Two-airmass single scatter (Heckel light-march, closed form for a ground observer).
  vec3 viewTransmittance = transmittance(apparentElev);
  float phaseMu = cos(radians(length(angular)));
  vec3 extinction = max(uOpticalDepth, vec3(1e-5));
  vec3 scatterCoeff =
    TAU_RAYLEIGH * rayleighPhase(phaseMu) +
    TAU_AEROSOL * mix(0.3, 2.5, uHaze) * miePhase(phaseMu);
  vec3 physicalSky =
    scatterCoeff / extinction * (1.0 - viewTransmittance) * sunTransmittance /
    centreLuminance * SKY_GAIN * skyLightFactor;
  vec3 sky = mix(INDIGO_FIELD, physicalSky, uField);

  // Camera glare: near-limb bloom and Vos-style wings. Veiling is sky-only so a
  // zero field stays an indigo plate instead of a full-screen wash.
  float glareGauss = exp(-pow(outsideEdge / (0.05 + 0.22 * uHaze), 2.0));
  float glareWings = 0.012 / pow(outsideEdge + 0.15, 2.0) + 0.0015 / pow(outsideEdge + 0.15, 3.0);
  vec3 physicalGlare = glowTint * (
    uGlare * (0.42 * glareGauss + glareWings * mix(0.2, 1.0, uField) + 0.015 * uField)
  ) * directSunFactor;
  // Poster: a tight limb veil only. Vos wings + wide gauss are what made the
  // indigo plate look like a purple halo.
  vec3 posterGlare = posterRamp * posterBloom * (0.03 + 0.10 * uGlare);
  vec3 glare = mix(physicalGlare, posterGlare, uDuskFlush);

  // Lens flare (mu6k layout). The sun sits at the composition centre, so a
  // virtual optical centre is placed along the flare angle; ghosts line up on
  // that axis. Frame space: height 1, sun at uFlarePos. The whole pass is
  // scaled by uFlareAmount, so it is skipped when that is zero.
  vec3 flareEnergy = vec3(0.0);
  if (uFlareAmount > 0.0) {
    float canvasUnit = min(uResolution.x, uResolution.y);
    vec2 fromSun = (gl_FragCoord.xy - uCompositionCenter) / canvasUnit;
    vec2 flareUv = fromSun + uFlarePos;
    // uFlareArtifacts scales what the lens draws on top of the glow: the rays
    // of the hotspot, the ghosts, the halo ring and the aperture star. At zero
    // the flare is only the hotspot's smooth glow and the sensor bloom.
    float hotspot = flareRays(flareUv, uFlarePos, 1.15 * uFlareArtifacts, uGlowScale, uFlareRays);
    vec3 artifacts = vec3(0.0);
    if (uFlareArtifacts > 0.0) {
      vec3 ghosts = flareGhosts(flareUv, uFlarePos);
      // Halo ring (Chapman): a circle about the optical centre whose radius is
      // the centre-to-sun distance, so it always passes through the sun.
      float haloRing = exp(-pow((length(flareUv) - length(uFlarePos)) / 0.04, 2.0));
      float star = uFlareStar > 0.0 ? apertureStar(fromSun, uFlareRad, uGlowScale) : 0.0;
      // Ghosts lean red-orange like real coatings do.
      artifacts = (
        ghosts * vec3(1.0, 0.42, 0.26) * 1.0 +
        vec3(1.0, 0.38, 0.18) * haloRing * (0.1 + 0.18 * uFlareStar) +
        mix(glowTint, vec3(1.0), 0.3) * star * 0.45 * uFlareStar
      ) * uFlareArtifacts;
    }
    // Sensor bloom. Charge spill grows with over-exposure: below clipping it is
    // a faint warm glow around the disc; past it the blown region turns white
    // and outgrows the disc, as in photographs. Super-gaussian plateau gives a
    // clipped core with a quick shoulder; the tight term lifts the deep-orange
    // low-sun disc so it does not show as a yellow dot inside the white.
    float flareR = length(fromSun);
    float bloomShape = exp(-pow(flareR / uBloomOuter, 3.0)) * 0.45 + exp(-pow(flareR / uBloomInner, 2.0)) * 0.45;
    float bloom = bloomShape * (0.35 + uOver * 1.4);
    // Rays and glow carry the sky's warm tint. All scene-linear so exposure
    // and ACES shape them.
    flareEnergy = (
      glowTint * hotspot * 0.3 +
      uBloomTint * bloom +
      artifacts
    ) * uFlareAmount;
  }

  // Apparent horizon with a dark ground. A zero field is a full indigo plate.
  float pixelAngle = (SUN_RADIUS / uSunScale) * 3.0 / max(uCompositionScale, 1.0);
  // Haze softens the skyline into a fog band instead of a ruled edge.
  float horizonSoft = pixelAngle + uHaze * 1.2;
  float horizonMask = mix(1.0, smoothstep(-horizonSoft, horizonSoft, apparentElev), uField);
  vec3 above = sky * mix(1.0, skyStreaks, 0.62) +
    discRadiance * sunShape * streaks * mix(directSunFactor, 1.0, uDuskFlush) +
    glowTint * streakLining * sunShape * uCloudStreaks * 0.2 * mix(directSunFactor, 1.0, uDuskFlush);
  // Backlit terrain is a silhouette; it takes only a whisper of skylight.
  vec3 ground = sky * 0.025 + vec3(0.004, 0.003, 0.004);
  vec3 scene = mix(ground, above, horizonMask) + glare + flareEnergy;

  vec3 mapped = acesToneMap(scene * uExposure * 0.45);
  float posterCore = sunShapePoster;
  mapped = mix(
    mapped,
    saturateColor(posterRamp, mix(1.0, uSaturation, 0.55)),
    posterCore * uDuskFlush
  );
  // Sensor grain rides with the flare: a lens that flares is a camera, and a
  // perfectly smooth gradient is the first thing that reads as CG. Heavier
  // in the shadows, gone in clipped highlights.
  float grain = hash21(gl_FragCoord.xy + fract(uTime * 7.0) * vec2(17.0, 31.0)) - 0.5;
  mapped += grain * 0.035 * uFlare * uField * (1.0 - dot(mapped, LUMINANCE));
  vec3 displayColor = linearToSrgb(mapped);
  float dither = (interleavedGradientNoise(gl_FragCoord.xy) - 0.5) / 255.0;
  fragColor = vec4(clamp(displayColor + dither, 0.0, 1.0), 1.0);
}
`;

  const UNIFORM_NAMES = [
    "uCompositionCenter",
    "uCompositionScale",
    "uApparentBottom",
    "uApparentCentre",
    "uApparentTop",
    "uBloomInner",
    "uBloomOuter",
    "uBloomTint",
    "uCentreLuminance",
    "uCloudStreaks",
    "uDirectSunFactor",
    "uDrift",
    "uDuskFlush",
    "uExposure",
    "uField",
    "uFlare",
    "uFlareAmount",
    "uFlareArtifacts",
    "uFlarePos",
    "uFlareRad",
    "uFlareRays",
    "uFlareStar",
    "uGlare",
    "uGlowScale",
    "uGlowTint",
    "uHaze",
    "uOpticalDepth",
    "uOver",
    "uResolution",
    "uSaturation",
    "uSeeingAmount",
    "uSeeingPhase",
    "uSkyLightFactor",
    "uSunElevation",
    "uSunScale",
    "uSunTransmittance",
    "uTime",
  ];

  /*
   * Settings. The first block is Solaris' `Sky` props with their defaults and
   * ranges; the second block replaces its React `composition` box; the third is
   * this port's own.
   */
  const DEFAULTS = {
    cloudStreaks: 0, // thin cloud striations across the low disc, 0-1
    duskFlush: 0, // editorial yellow -> orange -> magenta disc grade, 0-1
    exposure: 1.8, // scene gain relative to the disc centre, 0-8
    field: 0, // scattering-sky amount: 0 dark indigo plate, 1 physical sky
    flare: 0.02, // lens flare strength, 0-2
    flareAngle: 63, // direction from the sun to the optical centre, degrees
    flareRays: 0.56, // ray density, 0-1
    flareStar: 0.25, // aperture star, 0-1
    glare: 0.14, // camera glare strength, 0-2
    haze: 0.55, // aerosol load, 0-1
    ozone: 0.69, // Chappuis absorption: the pink/purple twilight cast, 0-2
    refraction: 0.5, // flattens the low disc, 0-1.5
    saturation: 0.9, // disc and glow chroma, 0-2
    seeingAmount: 0.29, // refractive shimmer near the horizon, 0-1
    seeingSpeed: 0.76, // shimmer speed, 0-3
    streakDrift: 2.19, // drift speed of the cloud striations, 0-3
    sunElevation: 3, // true solar-centre elevation, degrees
    sunScale: 0.02, // disc radius as a fraction of half the frame

    sunX: 0.5, // sun position across the canvas, 0 (left) - 1 (right)
    sunY: 0.5, // sun position down the canvas, 0 (top) - 1 (bottom)
    frame: 0, // CSS px that `sunScale` is measured against; 0 = shorter canvas side

    // Not in Solaris. What the lens adds to the flare (rays, aperture star, halo ring, ghosts), 0-1:
    // 1 is Solaris' flare, 0 keeps only its glow around the sun.
    flareArtifacts: 1,
  };

  const RANGES = {
    cloudStreaks: [0, 1],
    duskFlush: [0, 1],
    exposure: [0, 8],
    field: [0, 1],
    flare: [0, 2],
    flareAngle: [-180, 180],
    flareRays: [0, 1],
    flareStar: [0, 1],
    glare: [0, 2],
    haze: [0, 1],
    ozone: [0, 2],
    refraction: [0, 1.5],
    saturation: [0, 2],
    seeingAmount: [0, 1],
    seeingSpeed: [0, 3],
    streakDrift: [0, 3],
    // Solaris stops at -1; the shader's twilight terms keep working below
    // that, which is what lets the sun actually set here.
    sunElevation: [-12, 70],
    sunScale: [0.02, 0.6],
    sunX: [-1, 2],
    sunY: [-1, 2],
    frame: [0, 16384],
    flareArtifacts: [0, 1],
  };

  /*
   * CPU mirrors of the shader's uniform-only math. These must stay in step
   * with the GLSL constants above; the shader reads the results as uniforms.
   */
  const SUN_RADIUS = 0.2665;
  const LUMINANCE = [0.2126, 0.7152, 0.0722];
  const TAU_RAYLEIGH = [0.05, 0.098, 0.218];
  const TAU_AEROSOL = [0.045, 0.05, 0.06];
  const TAU_OZONE = [0.012, 0.035, 0.0016];
  const GLARE_TINT = [1, 0.8, 0.46];

  function clamp(value, minimum, maximum) {
    return Math.min(Math.max(value, minimum), maximum);
  }

  function mix(a, b, t) {
    return a + (b - a) * t;
  }

  function smoothstep(edge0, edge1, value) {
    const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  // NOAA solar-position refraction in degrees for a true elevation in degrees.
  function refractionCorrection(elevationDegrees) {
    if (elevationDegrees > 85) return 0;
    const tangent = Math.tan((elevationDegrees * Math.PI) / 180);
    if (elevationDegrees > 5) {
      return (58.1 / tangent - 0.07 / tangent ** 3 + 0.000086 / tangent ** 5) / 3600;
    }
    if (elevationDegrees > -0.575) {
      return (
        (1735 -
          518.2 * elevationDegrees +
          103.4 * elevationDegrees * elevationDegrees -
          12.79 * elevationDegrees ** 3 +
          0.711 * elevationDegrees ** 4) /
        3600
      );
    }
    return -20.772 / tangent / 3600;
  }

  // Kasten-Young (1989) relative airmass; ~38 at the horizon.
  function airmass(elevationDegrees) {
    const h = Math.max(elevationDegrees, 0);
    return 1 / (Math.sin((h * Math.PI) / 180) + 0.50572 * (h + 6.07995) ** -1.6364);
  }

  function saturateColor(color, amount) {
    const luminance = Math.max(color[0] * LUMINANCE[0] + color[1] * LUMINANCE[1] + color[2] * LUMINANCE[2], 0);
    return [mix(luminance, color[0], amount), mix(luminance, color[1], amount), mix(luminance, color[2], amount)];
  }

  function frameConstants(settings, compositionScale, canvasUnit) {
    const trueCentre = settings.sunElevation;
    const apparent = (elevation) => elevation + refractionCorrection(elevation) * settings.refraction;

    const aerosol = mix(0.3, 2.5, settings.haze);
    const opticalDepth = [0, 1, 2].map((i) => TAU_RAYLEIGH[i] + TAU_AEROSOL[i] * aerosol + TAU_OZONE[i] * settings.ozone);
    const centreAirmass = airmass(trueCentre);
    const sunTransmittance = opticalDepth.map((depth) => Math.exp(-depth * centreAirmass));
    const centreLuminance = Math.max(
      sunTransmittance[0] * LUMINANCE[0] + sunTransmittance[1] * LUMINANCE[1] + sunTransmittance[2] * LUMINANCE[2],
      1e-5
    );
    const glowTint = saturateColor(
      sunTransmittance.map((value, i) => (value / centreLuminance) * GLARE_TINT[i]),
      settings.saturation
    );
    const directSunFactor = smoothstep(-4.5, 1.7, trueCentre);

    const flareRad = (settings.flareAngle * Math.PI) / 180;
    // Disc radius in frame units. The flare was tuned around a ~0.01 disc; a
    // larger disc grows the glow (sub-linearly, so a full-frame disc does not
    // flood the image) and the bloom must always cover the disc, or it reads
    // as a white dot painted on the sun.
    const discFrame = (settings.sunScale * compositionScale) / (2 * canvasUnit);
    const discRatio = Math.max(discFrame / 0.0095, 1);
    const over = Math.max(settings.exposure * 0.45 - 0.8, 0);
    const bloomMix = clamp(0.3 + over * 0.35, 0.3, 0.85);

    return {
      apparentBottom: apparent(trueCentre - SUN_RADIUS),
      apparentCentre: apparent(trueCentre),
      apparentTop: apparent(trueCentre + SUN_RADIUS),
      bloomInner: Math.max(0.014, discFrame * 1.15),
      bloomOuter: Math.max(0.04, discFrame * 1.7),
      bloomTint: glowTint.map((value) => mix(value, 1, bloomMix)),
      centreLuminance,
      directSunFactor,
      flareAmount: settings.flare * mix(directSunFactor, 1, settings.duskFlush * 0.55),
      flarePos: [-Math.cos(flareRad) * 0.32, -Math.sin(flareRad) * 0.32],
      flareRad,
      glowScale: clamp(Math.sqrt(discRatio), 1, 4),
      glowTint,
      opticalDepth,
      over,
      skyLightFactor: smoothstep(-9, 3.5, trueCentre),
      sunTransmittance,
    };
  }

  function sanitize(settings) {
    const clean = {};
    for (const key of Object.keys(DEFAULTS)) {
      const value = Number(settings[key]);
      clean[key] = clamp(Number.isFinite(value) ? value : DEFAULTS[key], RANGES[key][0], RANGES[key][1]);
    }
    return clean;
  }

  // Only seeing, streak drift and the flare grain read the clock. Without them
  // the image is static and is only redrawn when something changes.
  function isAnimated(settings, stillGrain) {
    return (
      (settings.seeingAmount > 0 && settings.seeingSpeed > 0) ||
      (settings.cloudStreaks > 0 && settings.streakDrift > 0) ||
      (!stillGrain && settings.flare > 0 && settings.field > 0)
    );
  }

  function compile(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      const log = gl.getShaderInfoLog(shader) || "unknown compile error";
      gl.deleteShader(shader);
      throw new Error("Sky shader failed to compile: " + log);
    }
    return shader;
  }

  function createResources(gl) {
    const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      const log = gl.getProgramInfoLog(program) || "unknown link error";
      gl.deleteProgram(program);
      throw new Error("Sky program failed to link: " + log);
    }
    const uniforms = {};
    for (const name of UNIFORM_NAMES) uniforms[name] = gl.getUniformLocation(program, name);
    return { program, uniforms, vertexArray: gl.createVertexArray() };
  }

  /**
   * Draw the sky into `canvas`. Returns null when WebGL2 is unavailable, so the
   * caller can leave whatever is behind the canvas showing.
   *
   * options:
   *   settings   initial settings (see DEFAULTS)
   *   maxDpr     cap on the device pixel ratio (default 1.5; the sky is all
   *              low-frequency gradients)
   *   maxPixels  cap on the drawing buffer size (default 2.2 megapixels)
   *   fps        frame-rate cap for the animated terms (default 30)
   *   stillGrain keep the sensor grain fixed instead of re-rolling it every
   *              frame, so a sky without shimmer or cloud drift costs nothing
   *              at rest (default false, as in Solaris)
   *   onFirstFrame  called once the first frame is on screen
   */
  function create(canvas, options) {
    options = options || {};
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "default",
    });
    if (!gl) return null;

    const maxDpr = options.maxDpr || 1.5;
    const maxPixels = options.maxPixels || 2.2e6;
    const frameInterval = 1000 / (options.fps || 30);
    const stillGrain = Boolean(options.stillGrain);
    const reducedMotionQuery = global.matchMedia ? global.matchMedia("(prefers-reduced-motion: reduce)") : null;

    let settings = sanitize(Object.assign({}, DEFAULTS, options.settings));
    let resources = createResources(gl);
    let reducedMotion = reducedMotionQuery ? reducedMotionQuery.matches : false;
    let contextLost = false;
    let disposed = false;
    let visible = true;
    let sizeDirty = true;
    let needsFrame = true;
    let presented = false;
    let frameId = 0;
    let startTime = null;
    let lastDraw = -Infinity;
    let width = 1;
    let height = 1;
    let pixelScale = 1; // device px per CSS px actually used

    function resize() {
      const bounds = canvas.getBoundingClientRect();
      let dpr = Math.min(global.devicePixelRatio || 1, maxDpr);
      const pixels = bounds.width * bounds.height * dpr * dpr;
      if (pixels > maxPixels) dpr *= Math.sqrt(maxPixels / pixels);
      width = Math.max(Math.round(bounds.width * dpr), 1);
      height = Math.max(Math.round(bounds.height * dpr), 1);
      pixelScale = width / Math.max(bounds.width, 1);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      sizeDirty = false;
      needsFrame = true;
    }

    function draw(time) {
      const canvasUnit = Math.min(width, height);
      const compositionScale = settings.frame > 0 ? settings.frame * pixelScale : canvasUnit;
      const constants = frameConstants(settings, compositionScale, canvasUnit);
      const u = resources.uniforms;

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(resources.program);
      gl.bindVertexArray(resources.vertexArray);

      gl.uniform1f(u.uCloudStreaks, settings.cloudStreaks);
      // GL's origin is the bottom-left corner.
      gl.uniform2f(u.uCompositionCenter, settings.sunX * width, (1 - settings.sunY) * height);
      gl.uniform1f(u.uCompositionScale, compositionScale);
      gl.uniform1f(u.uDuskFlush, settings.duskFlush);
      gl.uniform1f(u.uExposure, settings.exposure);
      gl.uniform1f(u.uField, settings.field);
      gl.uniform1f(u.uFlare, settings.flare);
      gl.uniform1f(u.uFlareArtifacts, settings.flareArtifacts);
      gl.uniform1f(u.uFlareRays, settings.flareRays);
      gl.uniform1f(u.uFlareStar, settings.flareStar);
      gl.uniform1f(u.uGlare, settings.glare);
      gl.uniform1f(u.uHaze, settings.haze);
      gl.uniform2f(u.uResolution, width, height);
      gl.uniform1f(u.uSaturation, settings.saturation);
      gl.uniform1f(u.uSeeingAmount, settings.seeingAmount);
      gl.uniform1f(u.uSunElevation, settings.sunElevation);
      gl.uniform1f(u.uSunScale, settings.sunScale);
      gl.uniform1f(u.uTime, stillGrain ? 0 : time); // only the grain reads uTime

      gl.uniform1f(u.uApparentBottom, constants.apparentBottom);
      gl.uniform1f(u.uApparentCentre, constants.apparentCentre);
      gl.uniform1f(u.uApparentTop, constants.apparentTop);
      gl.uniform1f(u.uBloomInner, constants.bloomInner);
      gl.uniform1f(u.uBloomOuter, constants.bloomOuter);
      gl.uniform3fv(u.uBloomTint, constants.bloomTint);
      gl.uniform1f(u.uCentreLuminance, constants.centreLuminance);
      gl.uniform1f(u.uDirectSunFactor, constants.directSunFactor);
      gl.uniform1f(u.uDrift, time * settings.streakDrift);
      gl.uniform1f(u.uFlareAmount, constants.flareAmount);
      gl.uniform2fv(u.uFlarePos, constants.flarePos);
      gl.uniform1f(u.uFlareRad, constants.flareRad);
      gl.uniform1f(u.uGlowScale, constants.glowScale);
      gl.uniform3fv(u.uGlowTint, constants.glowTint);
      gl.uniform1f(u.uOver, constants.over);
      gl.uniform3fv(u.uOpticalDepth, constants.opticalDepth);
      gl.uniform1f(u.uSeeingPhase, time * settings.seeingSpeed);
      gl.uniform1f(u.uSkyLightFactor, constants.skyLightFactor);
      gl.uniform3fv(u.uSunTransmittance, constants.sunTransmittance);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    }

    function frame(timestamp) {
      frameId = 0;
      if (disposed || contextLost || !resources) return;
      if (sizeDirty) resize();
      if (startTime === null) startTime = timestamp;

      const animated = !reducedMotion && isAnimated(settings, stillGrain);
      // A pending change is drawn at once; the clock-driven shimmer and grain
      // only need `fps`.
      if (needsFrame || (animated && timestamp - lastDraw >= frameInterval - 1)) {
        needsFrame = false;
        lastDraw = timestamp;
        draw(reducedMotion ? 0 : (timestamp - startTime) / 1000);
        if (!presented) {
          presented = true;
          if (options.onFirstFrame) options.onFirstFrame();
        }
      }
      if (animated && visible) schedule();
    }

    function schedule() {
      if (!frameId && !disposed && !contextLost) frameId = global.requestAnimationFrame(frame);
    }

    function stop() {
      if (frameId) global.cancelAnimationFrame(frameId);
      frameId = 0;
    }

    function invalidate() {
      needsFrame = true;
      if (visible) schedule();
    }

    function onResize() {
      sizeDirty = true;
      invalidate();
    }

    function onContextLost(event) {
      event.preventDefault();
      contextLost = true;
      resources = null;
      stop();
    }

    function onContextRestored() {
      contextLost = false;
      startTime = null;
      try {
        resources = createResources(gl);
      } catch (error) {
        return;
      }
      onResize();
    }

    function onReducedMotionChange(event) {
      reducedMotion = event.matches;
      invalidate();
    }

    function onVisibilityChange() {
      if (!global.document.hidden) invalidate();
    }

    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(canvas);
    global.addEventListener("resize", onResize); // also fires when the pixel ratio changes (zoom)

    // Do not burn GPU time while the canvas is scrolled out of view.
    const intersectionObserver =
      typeof IntersectionObserver === "function"
        ? new IntersectionObserver((entries) => {
            visible = entries.some((entry) => entry.isIntersecting);
            if (visible) schedule();
            else stop();
          })
        : null;
    if (intersectionObserver) intersectionObserver.observe(canvas);

    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);
    global.document.addEventListener("visibilitychange", onVisibilityChange);
    if (reducedMotionQuery) reducedMotionQuery.addEventListener("change", onReducedMotionChange);

    schedule();

    return {
      /** Merge new values into the settings and redraw. */
      set(patch) {
        settings = sanitize(Object.assign({}, settings, patch));
        invalidate();
      },
      get settings() {
        return Object.assign({}, settings);
      },
      dispose() {
        disposed = true;
        stop();
        resizeObserver.disconnect();
        if (intersectionObserver) intersectionObserver.disconnect();
        global.removeEventListener("resize", onResize);
        canvas.removeEventListener("webglcontextlost", onContextLost);
        canvas.removeEventListener("webglcontextrestored", onContextRestored);
        global.document.removeEventListener("visibilitychange", onVisibilityChange);
        if (reducedMotionQuery) reducedMotionQuery.removeEventListener("change", onReducedMotionChange);
        if (resources && !contextLost) {
          gl.deleteProgram(resources.program);
          gl.deleteVertexArray(resources.vertexArray);
        }
        resources = null;
      },
    };
  }

  global.SolarisSky = { create, DEFAULTS };
})(window);
