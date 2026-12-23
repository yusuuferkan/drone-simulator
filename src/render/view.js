import {
  ACESFilmicToneMapping, AgXToneMapping, Matrix4, NoToneMapping, PCFShadowMap, PCFSoftShadowMap, PerspectiveCamera, RenderPipeline, Scene, SRGBColorSpace, Vector2, Vector3, WebGPURenderer,
} from 'three/webgpu';
import {
  Fn, Loop, abs, clamp, convertToTexture, cos, dot, float, floor, fract, getViewPosition, int, length, max, min, mix, pass, renderOutput, screenSize, screenUV, sin, smoothstep, step, texture, time, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { noiseTexture } from './textures.js';

export const QUALITY = {
  low: { scale: 0.75, shadow: 1024, cascades: 1, far: 90, ao: false, bloom: true, blur: false, msaa: 0, trees: 45, grass: 0, detail: 0.6 },
  medium: { scale: 1, shadow: 2048, cascades: 1, far: 130, ao: false, bloom: true, blur: true, msaa: 0, trees: 70, grass: 14000, detail: 0.8 },
  high: { scale: 1, shadow: 2048, cascades: 3, far: 380, ao: true, bloom: true, blur: true, msaa: 0, trees: 95, grass: 36000, detail: 1 },
  ultra: { scale: 1.5, shadow: 3072, cascades: 4, far: 600, ao: true, bloom: true, blur: true, msaa: 4, trees: 140, grass: 80000, detail: 1.4 },
};

/** Renderer, camera and the post stack from scene pass to video output. */
export class View {
  constructor(canvas) {
    this.canvas = canvas;
    this.scene = new Scene();
    this.camera = new PerspectiveCamera(90, 1, 0.04, 9000);
    this.scene.add(this.camera);
    this.lens = {
      barrel: uniform(0),
      aberration: uniform(0),
      vignette: uniform(0.25),
      grain: uniform(0.02),
      analog: uniform(0),
      breakup: uniform(0),
      blur: uniform(0),
      exposure: uniform(1),
      fade: uniform(1),
      flash: uniform(0),
    };
    this.prevVP = uniform(new Matrix4());
    this.invVP = uniform(new Matrix4());
    this._last = new Matrix4();
    this.scaleNow = 1;
    this.q = QUALITY.high;
  }

  async init({ forceWebGL = false, msaa = 0 } = {}) {
    this.renderer = new WebGPURenderer({
      canvas: this.canvas, antialias: false, forceWebGL, powerPreference: 'high-performance', trackTimestamp: false,
    });
    await this.renderer.init();
    const r = this.renderer;
    this.backend = r.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL 2';
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFShadowMap;
    r.toneMapping = AgXToneMapping;
    r.toneMappingExposure = 1;
    r.outputColorSpace = SRGBColorSpace;
    addEventListener('resize', () => this.resize());
    return this;
  }

  setQuality(q, sun) {
    this.q = q;
    this.sun = sun;
    this.resize();
    if (sun) {
      const s = sun.shadow;
      s.mapSize.set(q.shadow, q.shadow);
      s.map?.dispose();
      s.map = null;
      s.bias = -0.00025;
      s.normalBias = 0.05;
      s.radius = 2;
      this.csm?.dispose();
      this.csm = null;
      s.shadowNode = undefined;
      if (q.cascades > 1) {
        this.csm = new CSMShadowNode(sun, { cascades: q.cascades, maxFar: q.far, mode: 'practical', lightMargin: 250 });
        this.csm.fade = true;
        s.shadowNode = this.csm;
        s.camera.near = 1;
        s.camera.far = 1400;
      } else {
        const c = s.camera;
        c.left = c.bottom = -q.far;
        c.right = c.top = q.far;
        c.near = 1;
        c.far = 900;
      }
      s.camera.updateProjectionMatrix();
      s.needsUpdate = true;
    }
    this._compose();
  }

  _compose() {
    const q = this.q;
    const L = this.lens;
    this.pipeline?.dispose();
    const scenePass = pass(this.scene, this.camera, { samples: q.msaa });
    this.scenePass = scenePass;
    const color = scenePass.getTextureNode('output');
    const depth = scenePass.getTextureNode('depth');
    let lit = color;
    if (q.ao) {
      const a = ao(depth, null, this.camera);
      a.resolutionScale = 0.5;
      a.radius.value = 0.7;
      a.thickness.value = 1.2;
      a.scale.value = 1.1;
      a.samples.value = 10;
      this.aoNode = a;
      const aoTex = a.getTextureNode();
      // Small cross filter hides the half-resolution noise.
      const px = vec2(1).div(screenSize).mul(1.5);
      const s = aoTex.sample(screenUV).r.mul(0.36)
        .add(aoTex.sample(screenUV.add(vec2(px.x, 0))).r.mul(0.16))
        .add(aoTex.sample(screenUV.sub(vec2(px.x, 0))).r.mul(0.16))
        .add(aoTex.sample(screenUV.add(vec2(0, px.y))).r.mul(0.16))
        .add(aoTex.sample(screenUV.sub(vec2(0, px.y))).r.mul(0.16));
      lit = vec4(color.rgb.mul(mix(vec3(0.03, 0.035, 0.05), vec3(1), s)), color.a);
    }

    // Camera motion blur: rebuild world position from depth, reproject with
    // last frame's matrix, smear along the difference.
    let src = lit;
    if (q.blur) {
      const base = convertToTexture(lit);
      src = Fn(() => {
        const d = depth.sample(screenUV).r;
        const ndc = vec4(screenUV.x.mul(2).sub(1), float(1).sub(screenUV.y).mul(2).sub(1), this.webgl ? d.mul(2).sub(1) : d, 1);
        const wp = this.invVP.mul(ndc).toVar();
        const pw = this.prevVP.mul(vec4(wp.xyz.div(wp.w), 1)).toVar();
        const prev = pw.xy.div(pw.w).mul(vec2(0.5, -0.5)).add(0.5);
        const v = screenUV.sub(prev).mul(L.blur).toVar();
        const l = length(v);
        v.mulAssign(min(float(0.045), l).div(max(l, 1e-5)));
        const j = fract(sin(dot(screenUV, vec2(12.9898, 78.233))).mul(43758.5453)).sub(0.5);
        const acc = vec3(0).toVar();
        const N = 7;
        for (let i = 0; i < N; i++) acc.addAssign(base.sample(clamp(screenUV.add(v.mul(float(i).add(j).div(N - 1).sub(0.5))), 0.0005, 0.9995)).rgb);
        return vec4(acc.div(N), 1);
      })();
    }
    const hdr = convertToTexture(src);
    let withBloom = hdr;
    if (q.bloom) {
      const b = bloom(hdr, 0.22, 0.55, 1.0);
      this.bloomNode = b;
      withBloom = hdr.add(b);
    }
    const comp = convertToTexture(withBloom);

    const lensPass = Fn(() => {
      const res = screenSize;
      const st = screenUV.toVar();
      // Analog link: line jitter and rolling tear grow as the signal breaks up.
      const line = floor(st.y.mul(288));
      const h = (a, b) => fract(sin(a.mul(12.9898).add(b.mul(78.233))).mul(43758.5453));
      const t = floor(time.mul(50));
      const jit = h(line, t).sub(0.5).mul(L.breakup.mul(L.breakup).mul(0.05).add(0.0012));
      const tear = smoothstep(0.985, 1, sin(st.y.mul(3).add(time.mul(1.7)))).mul(L.breakup).mul(0.09);
      st.x.addAssign(jit.add(tear).mul(L.analog));

      const c = st.sub(0.5).mul(2);
      const asp = res.x.div(res.y);
      const ca = c.mul(vec2(asp, 1)).div(length(vec2(asp, 1)));
      const r2 = dot(ca, ca).toVar();
      // Barrel: magnify the centre and compress the rim, corners stay put.
      const k = L.barrel;
      const warp = float(1).add(k.mul(r2)).div(float(1).add(k));
      const at = (s) => comp.sample(c.mul(warp).mul(s).mul(0.5).add(0.5));
      const ab = L.aberration.mul(r2);
      const chroma = L.analog.mul(0.006);
      const mid = at(float(1)).toVar();
      const col = vec3(
        at(float(1).add(ab)).r,
        mid.g,
        at(float(1).sub(ab)).b,
      ).toVar();
      // Analog bandwidth: soften luma, bleed chroma sideways.
      const sm = comp.sample(st.add(vec2(chroma, 0))).rgb.add(comp.sample(st.sub(vec2(chroma, 0))).rgb).mul(0.5);
      const Y = vec3(0.299, 0.587, 0.114);
      const soft = sm.sub(dot(sm, Y)).mul(0.85).add(mix(dot(col, Y), dot(sm, Y), 0.35));
      col.assign(mix(col, soft, L.analog));
      col.mulAssign(L.exposure);
      col.mulAssign(float(1).sub(smoothstep(0.35, 1.15, r2).mul(L.vignette)));
      return vec4(col, 1);
    })();

    const graded = renderOutput(lensPass, AgXToneMapping, SRGBColorSpace);
    const aa = q.msaa ? graded : fxaa(graded);
    const final = Fn(() => {
      const col = aa.rgb.toVar();
      // Mild contrast curve on top of the flat AgX base.
      const s = col.mul(col).mul(float(3).sub(col.mul(2)));
      col.assign(mix(col, s, 0.7));
      const lum = dot(col, vec3(0.3, 0.59, 0.11));
      col.assign(mix(vec3(lum), col, float(1.28).sub(L.analog.mul(0.35))));
      const n = fract(sin(dot(screenUV.mul(screenSize).floor().add(fract(time).mul(911)), vec2(12.9898, 78.233))).mul(43758.5453)).sub(0.5);
      col.addAssign(n.mul(L.grain));
      // Video noise, scan lines and sparkle bands.
      const y = floor(screenUV.y.mul(288));
      const x = floor(screenUV.x.mul(420));
      const tt = floor(time.mul(50));
      const vn = fract(sin(dot(vec3(x, y, tt.mul(0.37)), vec3(12.9898, 78.233, 45.164))).mul(43758.5453));
      const roll = fract(sin(floor(y.div(3)).mul(17.13).add(tt.mul(3.7))).mul(9133.7));
      const amt = L.analog.mul(L.breakup.mul(0.55).add(0.05));
      col.assign(mix(col, vec3(vn), amt.mul(0.8)));
      col.addAssign(step(float(1).sub(L.breakup.mul(0.12)), roll).mul(vn).mul(L.analog).mul(0.7));
      col.mulAssign(float(1).sub(L.analog.mul(0.1).mul(sin(screenUV.y.mul(288 * 6.2832)).mul(0.5).add(0.5))));
      col.assign(mix(col, vec3(1), L.flash));
      return vec4(col.mul(L.fade), 1);
    })();

    const pl = new RenderPipeline(this.renderer, final);
    pl.outputColorTransform = false;
    this.pipeline = pl;
    this.webgl = this.backend !== 'WebGPU';
  }

  resize() {
    const r = this.renderer;
    const w = innerWidth;
    const h = innerHeight;
    const cap = Math.min(devicePixelRatio || 1, 1.5);
    r.setPixelRatio(Math.max(0.4, cap * (this.q.scale / 1.5) * 1.15 * this.scaleNow));
    r.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.csm?.mainFrustum && this.csm.updateFrustums();
  }

  /** Field of view is given across the diagonal-ish horizontal, in degrees. */
  setFov(horizontal) {
    const v = 2 * Math.atan(Math.tan((horizontal * Math.PI) / 360) / Math.max(1, this.camera.aspect)) * (180 / Math.PI);
    if (Math.abs(v - this.camera.fov) > 0.01) {
      this.camera.fov = v;
      this.camera.updateProjectionMatrix();
      this.fovDirty = true;
    }
  }

  followSun(pos, dir) {
    const sun = this.sun;
    if (!sun) return;
    if (this.csm) {
      sun.position.copy(dir).multiplyScalar(400);
      sun.target.position.set(0, 0, 0);
      if (this.fovDirty && this.csm.mainFrustum) {
        this.csm.updateFrustums();
        this.fovDirty = false;
      }
    } else {
      // Snap to texels so the single shadow map does not shimmer.
      const t = (this.q.far * 2) / this.q.shadow;
      sun.target.position.set(Math.round(pos.x / t) * t, Math.round(pos.y / t) * t, Math.round(pos.z / t) * t);
      sun.position.copy(sun.target.position).addScaledVector(dir, 400);
    }
    sun.target.updateMatrixWorld();
  }

  render() {
    const c = this.camera;
    c.updateMatrixWorld();
    const vp = new Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    this.prevVP.value.copy(this.cut ? vp : this._last);
    this.invVP.value.copy(vp).invert();
    this._last.copy(vp);
    this.cut = false;
    this.pipeline.render();
  }
}
