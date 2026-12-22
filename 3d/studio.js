// studio.js: the light every piece is judged under. world.js and the bench
// (piece.html) both use it, so what you see on the bench is what ships.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/EffectComposer.js';
import { RenderPass } from 'three/addons/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/OutputPass.js';

// The mood of the room when nothing is focused. A piece exports its own
// `mood` with any of these keys; the room blends to it as the camera arrives.
export const BASE_MOOD = {
  bg: '#0B0B0D',        // background and fog
  floor: '#17171A',     // floor tint
  key: '#FFE9D2', keyIntensity: 2.6,   // main light, front right, casts shadows
  rim: '#9DB2FF', rimIntensity: 2.2,   // back light, left
  fill: '#2A2D38', fillIntensity: 1.0, // sky/ground fill
  env: 0.75,            // reflections (softboxes)
  accent: '#FF4D00',    // glow light behind the piece, floor ring, UI accent
  accentIntensity: 8,
};
export const moodOf = (m) => ({ ...BASE_MOOD, ...(m || {}) });

// A photo studio as an environment map: dark room, big softboxes, thin strips.
// Gives metal, paint and glass something sharp and bright to reflect.
export function makeStudioEnv(renderer) {
  const s = new THREE.Scene();
  const own = [];
  const panel = (w, h, x, y, z, v, tint = 0xffffff) => {
    const g = new THREE.PlaneGeometry(w, h);
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(tint).multiplyScalar(v), side: THREE.DoubleSide });
    const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.lookAt(0, 0, 0); s.add(o); own.push(g, m);
  };
  const rg = new THREE.SphereGeometry(20, 32, 16);
  const rm = new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 p;void main(){p=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying vec3 p;void main(){float h=p.y*.5+.5;gl_FragColor=vec4(mix(vec3(.035,.033,.035),vec3(.16,.17,.2),smoothstep(.35,1.,h)),1.);}' });
  s.add(new THREE.Mesh(rg, rm)); own.push(rg, rm);
  panel(9, 5, 5, 9, 4, 5.5, 0xfff3e6);    // overhead key box
  panel(3, 8, -10, 3, 3, 3.2, 0xdfe8ff);  // tall left box
  panel(0.7, 10, 9, 3, -5, 9);            // right strip
  panel(0.5, 9, -6, 4, -9, 8, 0xe6ecff);  // back left strip
  panel(12, 0.6, 0, 6, -10, 6);           // horizon strip
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(s, 0.02);
  pm.dispose(); own.forEach((o) => o.dispose());
  return rt; // use rt.texture, dispose rt
}

// Desktop only: a restrained bloom. Only colours above 1.0 (linear) glow, so a
// piece decides what glows with emissiveIntensity > 1 or toneMapped HDR colour.
export function makeComposer(renderer, scene, camera, w, h) {
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
  const c = new EffectComposer(renderer, rt);
  c.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), 0.42, 0.55, 1.0);
  // one NaN pixel (bump maps on sliver triangles) would blur into a white screen
  const hp = bloom.materialHighPassFilter;
  hp.fragmentShader = hp.fragmentShader.replace(/(vec4 texel = [^;]+;)/, '$1\n\t\t\tif (!(texel.r + texel.g + texel.b < 1e4)) texel = vec4(0.0);\n\t\t\ttexel = clamp(texel, 0.0, 60.0);');
  c.addPass(bloom);
  c.addPass(new OutputPass());
  c.bloom = bloom;
  return c;
}

export const TONE_MAPPING = THREE.ACESFilmicToneMapping;
export const EXPOSURE = 1.05;
