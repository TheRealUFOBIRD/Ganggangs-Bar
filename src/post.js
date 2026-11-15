// Post-processing chain: scene -> ambient occlusion (GTAO) -> bloom -> lens/grade -> output.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const LensShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uDanger: { value: 0 },  // red pulse when someone is caught
    uWoozy: { value: 0 },   // wobble while you drink
    uFade: { value: 0 },    // fade to black
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uTime, uDanger, uWoozy, uFade;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 uv = vUv;
      vec2 c = uv - 0.5;
      float r2 = dot(c, c);
      // woozy wobble
      uv += uWoozy * 0.012 * vec2(sin(uv.y * 14.0 + uTime * 3.0), cos(uv.x * 12.0 + uTime * 2.6));
      // chromatic aberration, stronger at the edges
      float ab = (0.0022 + uWoozy * 0.01 + uDanger * 0.004) * (0.3 + r2 * 3.0);
      vec3 col;
      col.r = texture2D(tDiffuse, uv + c * ab).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - c * ab).b;
      // gentle filmic grade: cool shadows, warm highlights
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(col * vec3(0.92, 0.97, 1.08), col * vec3(1.06, 1.0, 0.93), smoothstep(0.0, 0.6, l));
      // vignette
      float vig = 1.0 - smoothstep(0.15, 0.85, r2 * 1.9);
      col *= mix(0.25, 1.0, vig);
      col = mix(col, vec3(0.9, 0.05, 0.08) * (l + 0.15), uDanger * (1.0 - vig * 0.75) * 0.8);
      // grain
      col += (hash(vUv * vec2(1920.0, 1080.0) + fract(uTime) * 91.7) - 0.5) * 0.018;
      col *= 1.0 - uFade;
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }`,
};

export function createPost(renderer, scene, camera) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));

  const gtao = new GTAOPass(scene, camera, size.x, size.y);
  gtao.blendIntensity = 1.0;
  gtao.updateGtaoMaterial({ radius: 0.32, distanceExponent: 1.2, thickness: 1.2, scale: 1.25, samples: 16, screenSpaceRadius: false });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
  // Additive effects (light shafts, glows) must not occlude anything.
  gtao.overrideVisibility = function () {
    const cache = this._visibilityCache;
    this.scene.traverse((o) => {
      cache.set(o, o.visible);
      if (o.isPoints || o.isLine || o.userData.noAO) o.visible = false;
    });
  };
  composer.addPass(gtao);

  // One bad (NaN / infinite) pixel would be smeared over the whole frame by the
  // bloom blur, so clamp before it.
  composer.addPass(new ShaderPass({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: /* glsl */`
      uniform sampler2D tDiffuse; varying vec2 vUv;
      void main(){
        vec3 c = texture2D(tDiffuse, vUv).rgb;
        if (!(c.r >= 0.0 && c.g >= 0.0 && c.b >= 0.0)) c = vec3(0.0);
        gl_FragColor = vec4(min(c, vec3(40.0)), 1.0);
      }`,
  }));

  // Ultra: god rays. Bright pixels are smeared along rays from the table lamp's
  // screen position (screen-space light scattering), fading with distance.
  const godrays = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uLight: { value: new THREE.Vector2(0.5, 0.8) }, uOn: { value: 0 }, uAspect: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: /* glsl */`
      uniform sampler2D tDiffuse; uniform vec2 uLight; uniform float uOn, uAspect; varying vec2 vUv;
      void main(){
        vec3 base = texture2D(tDiffuse, vUv).rgb;
        if (uOn < 0.002) { gl_FragColor = vec4(base, 1.0); return; }
        vec2 delta = (vUv - uLight) / 56.0;
        vec2 uv = vUv; float decay = 1.0; vec3 acc = vec3(0.0);
        for (int i = 0; i < 56; i++) {
          uv -= delta;
          vec3 s = texture2D(tDiffuse, uv).rgb;
          float l = max(dot(s, vec3(0.2126, 0.7152, 0.0722)) - 1.15, 0.0);
          acc += s * min(l, 4.0) * decay;
          decay *= 0.95;
        }
        float dist = length((vUv - uLight) * vec2(uAspect, 1.0));
        gl_FragColor = vec4(base + acc * 0.011 * uOn * exp(-dist * 2.6), 1.0);
      }`,
  });
  godrays.enabled = false;
  composer.addPass(godrays);

  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.38, 0.6, 1.0);
  composer.addPass(bloom);

  const lens = new ShaderPass(LensShader);
  composer.addPass(lens);
  composer.addPass(new OutputPass());

  return {
    composer, gtao, bloom, lens, godrays,
    uniforms: lens.uniforms,
    setSize(w, h, pr) { composer.setPixelRatio(pr); composer.setSize(w, h); },
    /** 'low': no AO; 'high': AO; 'ultra': AO with more samples and a wider radius */
    setQuality(q) {
      gtao.enabled = q !== 'low';
      godrays.enabled = q === 'ultra';
      // Ultra: a richer glow around lights and neon
      bloom.strength = q === 'ultra' ? 0.5 : 0.38; bloom.radius = q === 'ultra' ? 0.72 : 0.6; bloom.threshold = q === 'ultra' ? 0.9 : 1.0;
      if (q === 'ultra') {
        gtao.updateGtaoMaterial({ radius: 0.42, distanceExponent: 1.3, thickness: 1.5, scale: 1.35, samples: 24, screenSpaceRadius: false });
        gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 7, rings: 3, samples: 24 });
      } else {
        gtao.updateGtaoMaterial({ radius: 0.32, distanceExponent: 1.2, thickness: 1.2, scale: 1.25, samples: 16, screenSpaceRadius: false });
        gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
      }
    },
    render(dt) { composer.render(dt); },
  };
}
