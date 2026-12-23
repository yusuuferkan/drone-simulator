import { DoubleSide, Mesh, MeshStandardNodeMaterial, PlaneGeometry } from 'three/webgpu';
import {
  cameraPosition, cameraViewMatrix, clamp, dot, exp, float, length, max, mix, normalize, positionWorld, pow, smoothstep, texture, time, vec2, vec3, vec4,
} from 'three/tsl';
import { noiseTexture, waterTexture } from '../render/textures.js';
import { rgb } from '../render/rgb.js';

/** Lake or sea surface. Depth comes straight from the terrain height field. */
export function createWater(terrain, level, { size = terrain.size, deep = 0x0a2a30, shallow = 0x3d6b5c, chop = 0.35, flow = [0, 0], rough = 0.06 } = {}) {
  const m = new MeshStandardNodeMaterial({ transparent: true, side: DoubleSide });
  const p = positionWorld;
  const w = waterTexture().nrh;
  const dist = length(p.sub(cameraPosition));
  const f = vec2(...flow);
  const s = (d, vx, vz) => texture(w, p.xz.div(d).add(vec2(vx, vz).add(f.div(d)).mul(time))).xy.mul(2).sub(1);
  const n = s(5.3, 0.03, 0.021).mul(0.4).add(s(17, -0.014, 0.012).mul(0.55)).add(s(61, 0.004, -0.006).mul(0.6)).mul(chop);
  const calm = mix(float(1), float(0.3), smoothstep(40, 700, dist));
  const nw = normalize(vec3(n.x.mul(calm), 1, n.y.mul(calm)));
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(nw, 0)).xyz);
  const depth = max(float(level).sub(terrain.heightNode(p.xz)), 0).toVar();
  const view = normalize(cameraPosition.sub(p));
  const slant = depth.div(max(view.y, 0.15));
  const murk = float(1).sub(exp(slant.mul(-0.42)));
  const foamN = texture(noiseTexture(), p.xz.div(6).add(time.mul(0.012))).r;
  const foam = smoothstep(0.5, 0.0, depth.add(foamN.mul(0.7)).sub(0.1)).mul(0.55);
  m.colorNode = mix(mix(rgb(shallow), rgb(deep), murk), vec3(0.8), foam);
  m.roughnessNode = mix(float(rough), float(0.6), foam).add(smoothstep(100, 1200, dist).mul(0.12));
  m.metalnessNode = float(0);
  const fres = pow(float(1).sub(clamp(dot(view, nw), 0, 1)), 4);
  m.opacityNode = clamp(murk.mul(0.96).add(fres).add(foam), 0.0, 1).mul(smoothstep(0.0, 0.12, depth));
  const g = new PlaneGeometry(size, size, 1, 1).rotateX(-Math.PI / 2);
  const mesh = new Mesh(g, m);
  mesh.position.y = level;
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  mesh.name = 'water';
  return mesh;
}
