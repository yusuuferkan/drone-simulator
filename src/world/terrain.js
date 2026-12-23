import {
  BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, FloatType, Group, LinearFilter, Mesh, MeshStandardNodeMaterial,
  NearestFilter, NoColorSpace, RedFormat, RGBAFormat, UnsignedByteType, Color, Sphere, Vector3, LinearMipmapLinearFilter,
} from 'three/webgpu';
import {
  Fn, abs, cameraPosition, cameraViewMatrix, dot, float, length, max, mix, normalize, positionWorld, pow, smoothstep, texture, textureLoad, ivec2, floor, fract, vec2, vec3, vec4, clamp,
} from 'three/tsl';
import { Heightfield } from '../physics/colliders.js';
import { MatteMaterial } from '../render/matte.js';
import { surfaces, noiseTexture } from '../render/textures.js';
import { shared } from '../render/materials.js';

const CELLS = 64;

/**
 * Terrain from a height function and a splat function.
 *
 * height(x, z) -> metres
 * splat(x, z, h, slope) -> [grass, dirt, rock, sand] weights 0..1
 */
export class Terrain {
  constructor({ size, n, height, splat, look = {} }) {
    this.size = size;
    this.n = n;
    const step = size / (n - 1);
    this.step = step;
    const data = new Float32Array(n * n);
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = 0; k < n; k++)
      for (let i = 0; i < n; i++) {
        const h = height(i * step - size / 2, k * step - size / 2);
        data[k * n + i] = h;
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
    this.min = lo;
    this.max = hi;
    this.field = new Heightfield(data, n, size);

    // Splat weights and world normals live in textures, so shading does not
    // change when the mesh level of detail does.
    const w = new Uint8Array(n * n * 4);
    const nm = new Uint8Array(n * n * 4);
    const at = (i, k) => data[Math.max(0, Math.min(n - 1, k)) * n + Math.max(0, Math.min(n - 1, i))];
    for (let k = 0; k < n; k++)
      for (let i = 0; i < n; i++) {
        const dx = (at(i - 1, k) - at(i + 1, k)) / (2 * step);
        const dz = (at(i, k - 1) - at(i, k + 1)) / (2 * step);
        const l = 1 / Math.sqrt(dx * dx + dz * dz + 1);
        const j = (k * n + i) * 4;
        nm[j] = (dx * l * 0.5 + 0.5) * 255;
        nm[j + 1] = (l * 0.5 + 0.5) * 255;
        nm[j + 2] = (dz * l * 0.5 + 0.5) * 255;
        // Broad ambient occlusion: how far a point sits below its surroundings.
        const r = Math.max(2, Math.round(10 / step));
        const mean = (at(i - r, k) + at(i + r, k) + at(i, k - r) + at(i, k + r)) / 4;
        nm[j + 3] = Math.max(0.35, Math.min(1, 1 - (mean - data[k * n + i]) / (r * step * 1.6))) * 255;
        const s = splat(i * step - size / 2, k * step - size / 2, data[k * n + i], Math.sqrt(dx * dx + dz * dz));
        const sum = s[0] + s[1] + s[2] + s[3] || 1;
        for (let c = 0; c < 4; c++) w[j + c] = (s[c] / sum) * 255;
      }
    const tex = (arr, format, type, filter) => {
      const t = new DataTexture(arr, n, n, format, type);
      t.wrapS = t.wrapT = ClampToEdgeWrapping;
      t.magFilter = filter;
      t.minFilter = filter === LinearFilter ? LinearMipmapLinearFilter : filter;
      t.generateMipmaps = filter === LinearFilter;
      t.colorSpace = NoColorSpace;
      t.needsUpdate = true;
      return t;
    };
    this.heightTex = tex(data, RedFormat, FloatType, NearestFilter);
    this.splatTex = tex(w, RGBAFormat, UnsignedByteType, LinearFilter);
    this.normalTex = tex(nm, RGBAFormat, UnsignedByteType, LinearFilter);
    this.splatData = w;
    this.look = look;
    this.group = this._mesh(data);
  }

  /** TSL: bilinear terrain height at a world xz node (vertex stage safe). */
  heightNode(xz) {
    const { n, size } = this;
    const g = clamp(xz.div(size).add(0.5).mul(n - 1), float(0), float(n - 1.001)).toVar();
    const i = ivec2(floor(g)).toVar();
    const f = fract(g).toVar();
    const t = (a, b) => textureLoad(this.heightTex, i.add(ivec2(a, b))).r;
    return mix(mix(t(0, 0), t(1, 0), f.x), mix(t(0, 1), t(1, 1), f.x), f.y);
  }

  uvNode(xz) {
    return xz.div(this.size).add(0.5).mul((this.n - 1) / this.n).add(0.5 / this.n);
  }

  _material() {
    const L = {
      grass: 0xffffff, dirt: 0xffffff, rock: 0xffffff, sand: 0xffffff, strata: 0, grassScale: 1, ...this.look,
    };
    const m = new MatteMaterial({}, 0.35);
    m.name = 'terrain';
    const p = positionWorld;
    const tuv = this.uvNode(p.xz);
    const nt = texture(this.normalTex, tuv);
    const geoN = normalize(nt.xyz.mul(2).sub(1)).toVar();
    const macro = texture(noiseTexture(), p.xz.div(190)).toVar();
    const mid = texture(noiseTexture(), p.xz.div(23)).toVar();
    const raw = texture(this.splatTex, tuv).toVar();

    const layer = (name, uvn) => {
      const s = surfaces[name]();
      return { c: texture(s.map, uvn).rgb, n: texture(s.nrh, uvn) };
    };
    const g1 = layer('grass', p.xz.div(3.1));
    const g2 = texture(surfaces.grass().map, p.zx.div(17)).rgb;
    const d = layer('dirt', p.xz.div(4.3));
    const s = layer('sand', p.xz.div(5.2));
    // Cliffs are projected from the side; the two walls blend by normal.
    const wx = pow(abs(geoN.x), 3);
    const wz = pow(abs(geoN.z), 3);
    const k = wx.div(wx.add(wz).add(1e-4)).toVar();
    // Two scales crossfade with distance, which hides texture repetition.
    const away = smoothstep(30, 260, length(p.sub(cameraPosition))).toVar();
    const twoScale = (name, a, near, far) => {
      const u = layer(name, a.div(near));
      const v = layer(name, a.div(far).add(0.37));
      return { c: mix(u.c, v.c, away.mul(0.8).add(0.1)), n: mix(u.n, v.n, away.mul(0.8).add(0.1)) };
    };
    const ra = twoScale('rock', p.zy, 9, 71);
    const rb = twoScale('rock', p.xy, 9, 71);
    const rTop = twoScale('rock', p.xz, 11, 83);
    const steep = smoothstep(0.88, 0.6, geoN.y).toVar();
    const rc = mix(rTop.c, mix(rb.c, ra.c, k), steep).toVar();
    const rn = mix(rTop.n, mix(rb.n, ra.n, k), steep).toVar();
    // Large sediment bands for desert rock.
    const band = texture(noiseTexture(), vec2(p.y.div(31).add(macro.r.mul(0.35)), 0.37)).r;
    const banded = mix(vec3(1), mix(vec3(0.72, 0.6, 0.55), vec3(1.25, 1.12, 0.98), smoothstep(0.35, 0.65, band)), L.strata);

    // Height-aware blending: the taller texel wins inside a transition.
    const h = vec4(g1.n.a, d.n.a, rn.a, s.n.a);
    const b = raw.add(vec4(mid.r.sub(0.5).mul(0.35).mul(smoothstep(0.02, 0.2, raw).mul(smoothstep(1.0, 0.8, raw)))));
    const e = b.add(h.mul(0.32)).mul(smoothstep(0.02, 0.15, raw)).toVar();
    const top = max(max(e.x, e.y), max(e.z, e.w)).sub(0.16);
    const wgt = max(e.sub(top), vec4(0)).toVar();
    const wn = wgt.div(dot(wgt, vec4(1))).toVar();

    const grassCol = mix(g1.c, g2, away.mul(0.6).add(0.25)).mul(new Color(L.grass)).mul(mix(vec3(0.72, 0.8, 0.7), vec3(1.25, 1.12, 0.88), macro.r));
    const col = grassCol.mul(wn.x)
      .add(d.c.mul(new Color(L.dirt)).mul(wn.y))
      .add(rc.mul(new Color(L.rock)).mul(banded).mul(wn.z))
      .add(s.c.mul(new Color(L.sand)).mul(wn.w));
    m.colorNode = col.mul(macro.a.mul(0.5).add(0.74)).mul(nt.a.mul(0.5).add(0.5));
    m.aoNode = nt.a;

    const nrh = g1.n.mul(wn.x).add(d.n.mul(wn.y)).add(rn.mul(wn.z)).add(s.n.mul(wn.w)).toVar();
    m.roughnessNode = mix(nrh.b, float(0.2), shared.wet.mul(smoothstep(0.5, 0.35, macro.a)).mul(geoN.y));

    // Whiteout blend of the detail normal onto the matching projection plane.
    const t = nrh.xy.mul(2).sub(1).mul(mix(float(0.9), float(1.3), wn.z));
    const flatN = vec3(geoN.x.add(t.x), geoN.y, geoN.z.add(t.y));
    const sideX = vec3(geoN.x, geoN.y.add(t.y), geoN.z.add(t.x));
    const sideZ = vec3(geoN.x.add(t.x), geoN.y.add(t.y), geoN.z);
    const side = mix(sideZ, sideX, k);
    const nw = normalize(mix(flatN, side, steep.mul(wn.z)));
    m.normalNode = normalize(cameraViewMatrix.mul(vec4(nw, 0)).xyz);
    return m;
  }

  _mesh(data) {
    const { n, step, size } = this;
    const mat = this._material();
    const group = new Group();
    const chunks = Math.floor((n - 1) / CELLS);
    const row = CELLS + 1;

    // Shared index buffers per level, including a skirt that hides cracks.
    const edge = [];
    for (let i = 0; i < CELLS; i++) edge.push([i, 0]);
    for (let i = 0; i < CELLS; i++) edge.push([CELLS, i]);
    for (let i = CELLS; i > 0; i--) edge.push([i, CELLS]);
    for (let i = CELLS; i > 0; i--) edge.push([0, i]);
    const skirtBase = row * row;
    this.levels = [1, 2, 4, 8].map((s) => {
      const idx = [];
      for (let k = 0; k < CELLS; k += s)
        for (let i = 0; i < CELLS; i += s) {
          const a = k * row + i;
          const b = a + s;
          const c = a + s * row;
          idx.push(a, c, b, b, c, c + s);
        }
      for (let e = 0; e < edge.length; e += s) {
        const e2 = (e + s) % edge.length;
        const a = edge[e][1] * row + edge[e][0];
        const b = edge[e2][1] * row + edge[e2][0];
        idx.push(a, b, skirtBase + e, b, skirtBase + e2, skirtBase + e);
      }
      return new BufferAttribute(new Uint16Array(idx), 1);
    });

    for (let cz = 0; cz < chunks; cz++)
      for (let cx = 0; cx < chunks; cx++) {
        const count = row * row + edge.length;
        const pos = new Float32Array(count * 3);
        let lo = Infinity;
        let hi = -Infinity;
        const put = (v, i, k, drop) => {
          const gi = cx * CELLS + i;
          const gk = cz * CELLS + k;
          const h = data[gk * n + gi] - drop;
          lo = Math.min(lo, h);
          hi = Math.max(hi, h);
          pos[v * 3] = gi * step - size / 2;
          pos[v * 3 + 1] = h;
          pos[v * 3 + 2] = gk * step - size / 2;
        };
        for (let k = 0; k <= CELLS; k++) for (let i = 0; i <= CELLS; i++) put(k * row + i, i, k, 0);
        edge.forEach(([i, k], e) => put(skirtBase + e, i, k, 6 * step));
        const nrm = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) nrm[i * 3 + 1] = 1;
        const posA = new BufferAttribute(pos, 3);
        const nrmA = new BufferAttribute(nrm, 3);
        const c = new Vector3(pos[0] + (CELLS * step) / 2, (lo + hi) / 2, pos[2] + (CELLS * step) / 2);
        const sphere = new Sphere(c, Math.hypot(CELLS * step * 0.71, (hi - lo) / 2));
        const geos = this.levels.map((ix) => {
          const g = new BufferGeometry();
          g.setAttribute('position', posA);
          g.setAttribute('normal', nrmA);
          g.setIndex(ix);
          g.boundingSphere = sphere;
          return g;
        });
        const m = new Mesh(geos[2], mat);
        m.receiveShadow = true;
        m.castShadow = true;
        m.matrixAutoUpdate = false;
        m.userData = { geos, center: c, radius: CELLS * step * 0.7 };
        m.name = 'terrain';
        group.add(m);
      }
    this.material = mat;
    return group;
  }

  update(camera, detail = 1) {
    for (const m of this.group.children) {
      const { geos, center, radius } = m.userData;
      const d = Math.max(0, Math.hypot(camera.x - center.x, camera.z - center.z, (camera.y - center.y) * 0.7) - radius);
      const u = this.step * detail;
      const l = d < 45 * u ? 0 : d < 130 * u ? 1 : d < 320 * u ? 2 : 3;
      if (m.geometry !== geos[l]) m.geometry = geos[l];
    }
  }

  dispose() {
    for (const m of this.group.children) for (const g of m.userData.geos) g.dispose();
    this.material.dispose();
    this.heightTex.dispose();
    this.splatTex.dispose();
    this.normalTex.dispose();
  }
}
