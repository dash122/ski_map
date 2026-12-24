import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSky, installHaze, setHaze } from '../src/atmosphere.js';

installHaze(); installHaze();   // safe to call twice
const sky = createSky(new THREE.Color(0xc9ddea));
// Cloned per-material uniforms must keep pointing at the shared haze, or weather changes would never reach them.
const cloned = THREE.UniformsUtils.clone(THREE.ShaderLib.lambert.uniforms);
setHaze({ sun: new THREE.Vector3(0, 0.6, 0.8), glow: 0xffffff, strength: 0.5, falloff: 0.001 });
assert.equal(cloned.hazeSun.value.y, 0.6); assert.equal(cloned.hazeSun.value.w, 0.001);
assert.equal(sky.material.uniforms.hazeSun.value, cloned.hazeSun.value);
assert(Math.abs(cloned.hazeGlow.value.x - 0.5) < 1e-6);
for (const name of ['lambert', 'standard', 'points', 'basic']) assert(THREE.ShaderLib[name].uniforms.hazeGlow, `${name} is missing the haze`);
console.log('Sky and every built-in material share one haze.');
