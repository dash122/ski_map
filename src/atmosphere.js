// The sky, and the haze every surface fades into. Both share one haze colour, so mountains melt into the horizon
// instead of standing out against it. All of it runs in the existing shaders: no extra draw calls.
import * as THREE from 'three';

// Plain objects rather than vectors: three.js clones vector uniforms per material but shares these, so one write
// reaches every material. xyz: direction to the sun. w: how fast haze thins with altitude (1/m; 0 = even).
const hazeSun = { x: 0, y: 1, z: 0, w: 0 };
const hazeGlow = { x: 0, y: 0, z: 0 };   // display-space light the haze picks up towards the sun

const HAZE = `
  uniform vec4 hazeSun; uniform vec3 hazeGlow;
  vec3 hazeToward(vec3 color, vec3 dir) {
    float s = max(dot(dir, hazeSun.xyz), 0.);
    return min(vec3(1.), color + hazeGlow * (pow(s, 5.) * 0.5 + pow(s, 40.) * 0.5));
  }`;

export function installHaze() {
  const chunk = THREE.ShaderChunk;
  if (chunk.fog_pars_fragment.includes('hazeSun')) return;
  for (const shader of Object.values(THREE.ShaderLib)) if (shader.uniforms.fogColor) Object.assign(shader.uniforms, { hazeSun: { value: hazeSun }, hazeGlow: { value: hazeGlow } });
  // centroid: at the antialiased edge of a far twig the value would otherwise be extrapolated, and the haze missed.
  chunk.fog_pars_vertex = '#ifdef USE_FOG\n centroid varying vec3 vHaze;\n#endif';
  // View space back to world axes: the view matrix only rotates and moves, so its transpose undoes the rotation.
  chunk.fog_vertex = '#ifdef USE_FOG\n vHaze = (vec4(mvPosition.xyz, 0.) * viewMatrix).xyz;\n#endif';
  chunk.fog_pars_fragment = `#ifdef USE_FOG
    uniform vec3 fogColor; uniform float fogDensity; centroid varying vec3 vHaze;${HAZE}
  #endif`;
  chunk.fog_fragment = `#ifdef USE_FOG
    float hazeLength = length(vHaze);
    // Mean density along the ray in air that thins with altitude, relative to 600 m above the sea.
    float hazeRise = vHaze.y * hazeSun.w;
    float hazeAir = exp(-(cameraPosition.y - 600.) * hazeSun.w) * (abs(hazeRise) < 1e-3 ? 1. : (1. - exp(-hazeRise)) / hazeRise);
    float hazeDepth = fogDensity * hazeLength;
    float fogFactor = 1. - exp(-hazeDepth * hazeDepth * clamp(hazeAir, 0.3, 2.5));
    vec3 hazeColor = hazeToward(fogColor, vHaze / max(hazeLength, 1e-3));
    // Thin haze scatters mostly blue; it whitens as it thickens towards the horizon.
    hazeColor *= mix(vec3(0.8, 0.91, 1.03), vec3(1.), hazeSun.w > 0. ? smoothstep(0., 0.7, fogFactor) : 1.);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor, fogFactor);
  #endif`;
}

export function setHaze({ sun, glow, strength, falloff }) {
  Object.assign(hazeSun, { x: sun.x, y: sun.y, z: sun.z, w: falloff });
  // Fog colours are mixed after tone mapping, in display space, so the glow is too.
  const c = new THREE.Color(glow).convertLinearToSRGB();
  Object.assign(hazeGlow, { x: c.r * strength, y: c.g * strength, z: c.b * strength });
}

export function createSky(horizon) {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(30000, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(0x2f62a3) }, horizon: { value: horizon.clone() }, disc: { value: 1 }, cloud: { value: 0.2 }, night: { value: 0 },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, hazeSun: { value: hazeSun }, hazeGlow: { value: hazeGlow } },
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    // Colours are picked as they should appear on screen, so this works in display space, like the haze it must meet.
    fragmentShader: `uniform vec3 top, horizon, sunDir; uniform float disc, cloud, night; varying vec3 vP;${HAZE}
      float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
      float fbm(vec2 p) { float v = 0., a = .5; for (int i = 0; i < 5; i++) { v += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.7; a *= .5; } return v; }
      vec3 display(vec3 c) { return sRGBTransferOETF(vec4(c, 1.)).rgb; }
      void main(){
        vec3 d = normalize(vP), low = display(horizon), high = display(top);
        // Eased through eye level, where a hard floor would draw a line across the sky.
        float up = .5 * (d.y + sqrt(d.y * d.y + .004)), s = max(dot(d, sunDir), 0.);
        // Pale and thick near the horizon, deepening steadily overhead.
        vec3 c = mix(high, hazeToward(low, d), exp(-up * 5.) * .72 + exp(-up * 26.) * .28);
        c += hazeGlow * pow(s, 5.) * .22 * (1. - exp(-up * 9.));
        // Cloud sits on a flat layer: wind-drawn cirrus on a clear day, a soft unbroken deck under overcast.
        vec2 q = d.xz / (up + .12);
        vec2 drift = q * vec2(.55, 1.25) + 1.6 * vec2(fbm(q * .6), fbm(q * .6 + 9.));
        float cirrus = smoothstep(.5, .92, fbm(drift * 1.3)) * .55 * (1. - cloud);
        float deck = smoothstep(0., .6, cloud);
        vec3 cloudColor = min(vec3(1.), mix(vec3(1.), low, night * .8 + (1. - night) * .25) + hazeGlow * pow(s, 8.) * .4);
        c = mix(c, cloudColor, cirrus * smoothstep(.02, .22, up) * (1. - night * .85));
        vec3 under = mix(low, high, .25 + .75 * smoothstep(.25, .75, fbm(q * .9 + 4.)));
        c = mix(c, under, deck * smoothstep(0., .3, up));
        // In a whiteout there is no sky to see.
        c = mix(c, low, smoothstep(.93, 1., cloud) * .9);
        vec3 sunColor = vec3(1., .95, .86);
        c = mix(c, sunColor, disc * clamp(pow(s, 900.) * .7 + pow(s, 90.) * .3 + smoothstep(.99988, .99996, s), 0., 1.));
        float stars = step(.9985, h21(floor(d.xz / max(.05, d.y) * 850.))) * smoothstep(.05, .3, d.y);
        c += stars * night * (1. - cloud) * .7;
        // A touch of noise hides banding in the smooth gradient.
        gl_FragColor = vec4(c + (h21(gl_FragCoord.xy) - .5) / 255., 1.);
      }`,
  }));
  return sky;
}
