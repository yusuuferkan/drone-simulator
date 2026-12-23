import {
  BackSide, Color, DirectionalLight, HemisphereLight, Mesh, MeshBasicNodeMaterial, PMREMGenerator, Scene, SphereGeometry, Vector3,
} from 'three/webgpu';
import {
  Fn, abs, cameraPosition, clamp, dot, exp, float, floor, fract, fog, length, max, mix, normalize, positionLocal, positionWorld, pow, sin, smoothstep,
  texture, time, uniform, vec2, vec3,
} from 'three/tsl';
import { noiseTexture } from './textures.js';

/**
 * Sky, sun or moon, image-based light and aerial perspective from one palette.
 * Fog samples the same gradient as the dome, so distance melts into the sky.
 */
export class Sky {
  constructor(renderer) {
    this.renderer = renderer;
    this.u = {
      sunDir: uniform(new Vector3(0, 1, 0)),
      zenith: uniform(new Color()),
      horizon: uniform(new Color()),
      ground: uniform(new Color()),
      glow: uniform(new Color()),
      sunCol: uniform(new Color()),
      disc: uniform(1),
      stars: uniform(0),
      clouds: uniform(0.5),
      cloudLit: uniform(new Color()),
      cloudDark: uniform(new Color()),
      density: uniform(0.0006),
      falloff: uniform(0.012),
      base: uniform(0),
    };
    const m = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false });
    m.colorNode = this._dome(normalize(positionLocal), true);
    this.mesh = new Mesh(new SphereGeometry(1, 48, 32), m);
    this.mesh.scale.setScalar(6000);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.mesh.name = 'sky';

    this.sun = new DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.hemi = new HemisphereLight(0xffffff, 0x444444, 0.0);
    this.target = null;
  }

  _gradient(dir) {
    const u = this.u;
    const y = dir.y;
    const up = pow(clamp(y, 0, 1), 0.48);
    const base = mix(u.horizon, u.zenith, up);
    const s = max(dot(dir, u.sunDir), 0);
    // Forward scattering: broad haze plus a tight aureole near the horizon.
    const low = exp(abs(y).mul(-4.5));
    const halo = pow(s, 6).mul(0.32).mul(low.mul(0.8).add(0.2)).add(pow(s, 48).mul(0.35)).add(pow(s, 350).mul(0.8));
    const sky = base.add(u.glow.mul(halo));
    return mix(sky, u.ground, smoothstep(0.0, -0.22, y));
  }

  _dome(dir, full) {
    const u = this.u;
    return Fn(() => {
      const col = this._gradient(dir).toVar();
      const y = max(dir.y, 0.0).toVar();
      // Star field: hashed cells on the dome, brighter away from the horizon.
      const sp = dir.mul(210).toVar();
      const id = floor(sp);
      const r = fract(sin(dot(id, vec3(12.9898, 78.233, 37.719))).mul(43758.5453)).toVar();
      const d = length(fract(sp).sub(0.5));
      const tw = sin(time.mul(r.mul(4).add(1)).add(r.mul(60))).mul(0.25).add(0.75);
      const star = smoothstep(0.985, 1.0, r).mul(smoothstep(0.32, 0.05, d)).mul(tw).mul(smoothstep(0.02, 0.35, y));
      col.addAssign(vec3(0.85, 0.9, 1).mul(star).mul(u.stars));
      // Sun or moon disc.
      const s = dot(dir, u.sunDir);
      col.addAssign(u.sunCol.mul(smoothstep(0.99985, 0.99994, s)).mul(u.disc));
      // Two cloud decks on a flat layer, lit by how close they are to the sun.
      const plane = dir.xz.div(y.add(0.09)).toVar();
      const drift = vec2(time.mul(0.0013), time.mul(0.0006));
      const n1 = texture(noiseTexture(), plane.mul(0.085).add(drift)).r;
      const n2 = texture(noiseTexture(), plane.mul(0.31).add(drift.mul(1.7))).a;
      const n3 = texture(noiseTexture(), plane.mul(0.9).add(drift.mul(2.4))).r;
      const f = n1.mul(0.62).add(n2.mul(0.27)).add(n3.mul(0.11)).toVar();
      const edge = float(0.72).sub(u.clouds.mul(0.42)).toVar();
      const cover = smoothstep(edge, edge.add(0.2), f).mul(smoothstep(0.015, 0.2, y)).toVar();
      const toSun = plane.sub(u.sunDir.xz.div(max(u.sunDir.y, 0.05).add(0.09)));
      const ahead = texture(noiseTexture(), plane.mul(0.085).add(drift).sub(normalize(toSun).mul(0.012))).r;
      const shade = clamp(f.sub(ahead.mul(0.62).add(0.19)).mul(3.2).add(0.55), 0, 1);
      const thin = cover.mul(float(1).sub(cover)).mul(4);
      const rim = pow(max(s, 0), 10).mul(thin).mul(1.4);
      const cloud = mix(u.cloudDark, u.cloudLit, shade).add(u.glow.mul(rim));
      col.assign(mix(col, cloud, cover.mul(0.88)));
      return col;
    })();
  }

  /** Exponential height fog, integrated along the view ray. */
  fogNode() {
    const u = this.u;
    const v = positionWorld.sub(cameraPosition);
    const dist = length(v);
    const dir = v.div(max(dist, 0.001));
    const k = u.falloff;
    const dy = dir.y.mul(dist).mul(k);
    const h0 = exp(cameraPosition.y.sub(u.base).mul(k).negate().clamp(-4, 4));
    const ratio = mix(float(1), float(1).sub(exp(dy.negate().clamp(-8, 8))).div(dy.add(1e-4)), smoothstep(0.001, 0.01, abs(dy)));
    const od = u.density.mul(dist).mul(h0).mul(ratio.clamp(0, 20));
    const f = float(1).sub(exp(od.negate()));
    const flat = normalize(vec3(dir.x, max(dir.y, 0.015), dir.z));
    return fog(this._gradient(flat), f);
  }

  apply(scene, p) {
    const u = this.u;
    const el = p.sun[0] * (Math.PI / 180);
    const az = p.sun[1] * (Math.PI / 180);
    u.sunDir.value.set(Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az));
    const col = (k, v, s = 1) => u[k].value.set(v).multiplyScalar(s);
    col('zenith', p.zenith, p.skyGain ?? 1);
    col('horizon', p.horizon, p.skyGain ?? 1);
    col('ground', p.ground ?? p.horizon, (p.skyGain ?? 1) * 0.8);
    col('glow', p.glow, p.glowGain ?? 1);
    col('sunCol', p.sunColor, p.discGain ?? 40);
    col('cloudLit', p.cloudLit ?? 0xffffff, p.skyGain ?? 1);
    col('cloudDark', p.cloudDark ?? 0x8898aa, p.skyGain ?? 1);
    u.disc.value = p.disc ?? 1;
    u.stars.value = p.stars ?? 0;
    u.clouds.value = p.clouds ?? 0.5;
    u.density.value = p.fog ?? 0.0006;
    u.falloff.value = p.fogFalloff ?? 0.012;
    u.base.value = p.fogBase ?? 0;
    this.sun.color.set(p.sunColor);
    this.sun.intensity = p.sunIntensity;
    scene.fogNode = this.fogNode();

    // Image-based light: a small scene holding only the dome.
    const env = new Scene();
    const m = new MeshBasicNodeMaterial({ side: BackSide, fog: false });
    const disc = u.disc.value;
    u.disc.value = 0; // the sun itself is an analytic light
    m.colorNode = this._dome(normalize(positionLocal), true);
    const g = new SphereGeometry(50, 32, 24);
    env.add(new Mesh(g, m));
    const pm = new PMREMGenerator(this.renderer);
    this.target?.dispose();
    this.target = pm.fromScene(env, 0, 0.1, 100);
    u.disc.value = disc;
    pm.dispose();
    m.dispose();
    g.dispose();
    scene.environment = this.target.texture;
    scene.environmentIntensity = p.ambient ?? 1;
  }

  follow(pos) {
    this.mesh.position.copy(pos);
  }
}
