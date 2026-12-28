// GLSL for the globe: planet (zonal field × day, optional equirectangular map layer, day/night, ring shadow)
// and ring (planet shadow). Contract: strings only; the uniform names below are the interface.
// Frame: z-up unit sphere (see ./geo). The vertex shaders pass the object-space position as vPos; a caller that
// scales the sphere divides it back (the orrery replaces `vPos = position;`).
//
// Planet uniforms:
//   uField  sampler2D  zonal field, x = day of year (0..1), y = latitude, row 0 = southernmost band
//   uFieldOn float     0: no field, neutral grey
//   uDay    float      day coordinate into uField (0..1)
//   uMap    sampler2D  equirectangular RGBA, row 0 = north, column 0 starts at -180°; alpha mixes over the field
//   uMapOn  float      0: no map layer
//   uSun    vec3       unit vector to the sun
//   uRing   vec3       inner radius, outer radius, perpendicular transmission
//   uSlant  float      1: transmission along the slant path, T^(1/|sun.z|)
//   uRingOn float      1: ring shadow on
//   uNight  float      brightness of the night side

export const planetVS = /* glsl */ `
  varying vec3 vPos;
  varying vec2 vUv;
  void main() {
    vPos = position;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const planetFS = /* glsl */ `
  uniform sampler2D uField;
  uniform float uFieldOn;
  uniform float uDay;
  uniform sampler2D uMap;
  uniform float uMapOn;
  uniform vec3 uSun;
  uniform vec3 uRing; // inner radius, outer radius, perpendicular transmission
  uniform float uSlant;
  uniform float uRingOn;
  uniform float uNight;
  varying vec3 vPos;
  void main() {
    vec3 p = normalize(vPos);
    float lat = asin(clamp(p.z, -1.0, 1.0));
    vec3 base = vec3(0.5);
    if (uFieldOn > 0.5) base = texture2D(uField, vec2(uDay, lat / 3.14159265 + 0.5)).rgb;
    if (uMapOn > 0.5) {
      // Longitude lookup by atan2: the map texture has no mipmaps, so the jump of u at 180° draws no seam
      float lon = atan(p.y, p.x);
      vec4 m = texture2D(uMap, vec2(lon / 6.28318531 + 0.5, 0.5 - lat / 3.14159265));
      base = mix(base, m.rgb, m.a);
    }
    float mu = dot(p, uSun);
    float lit = smoothstep(-0.02, 0.08, mu);
    float shade = 1.0;
    if (uRingOn > 0.5 && p.z * uSun.z < 0.0 && mu > 0.0) {
      float t = -p.z / uSun.z;
      vec2 q = p.xy + t * uSun.xy;
      float r = length(q);
      if (r >= uRing.x && r <= uRing.y) {
        float tp = uSlant > 0.5 ? pow(uRing.z, 1.0 / max(abs(uSun.z), 1e-3)) : uRing.z;
        shade = tp;
      }
    }
    float light = mix(uNight, 1.0, lit * shade);
    gl_FragColor = vec4(base * light, 1.0);
    #include <colorspace_fragment>
  }
`;

export const ringVS = /* glsl */ `
  varying vec3 vPos;
  void main() {
    vPos = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const ringFS = /* glsl */ `
  uniform vec3 uSun;
  uniform float uT;
  varying vec3 vPos;
  void main() {
    vec3 q = vPos;
    float qs = dot(q, uSun);
    float inShadow = 0.0;
    if (qs < 0.0) {
      vec3 perp = q - qs * uSun;
      if (length(perp) < 1.0) inShadow = 1.0;
    }
    float lit = abs(uSun.z) > 0.001 ? 1.0 : 0.3;
    vec3 col = vec3(0.60, 0.55, 0.48) * mix(1.0, 0.18, inShadow) * (0.35 + 0.65 * lit);
    float r = length(q.xy);
    float bands = 0.85 + 0.15 * sin(r * 40.0);
    gl_FragColor = vec4(col * bands, (1.0 - uT) * 0.92 + 0.05);
    #include <colorspace_fragment>
  }
`;
