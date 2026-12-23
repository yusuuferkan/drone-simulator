import { Color, PointLight, Vector3 } from 'three/webgpu';
import { Sky } from '../render/sky.js';
import { shared, dropMaterials } from '../render/materials.js';
import { setTreeWind } from '../world/vegetation.js';
import { MAPS } from '../world/maps/index.js';

const POOL = 6;

/** The loaded place: world geometry, sky, lamps and weather. */
export class Stage {
  constructor(view) {
    this.view = view;
    this.sky = new Sky(view.renderer);
    view.scene.add(this.sky.mesh, this.sky.sun, this.sky.sun.target);
    this.pool = [];
    this.lampTimer = 0;
  }

  async load(id, q) {
    const def = MAPS[id];
    this.unload();
    const { scene } = this.view;
    this.def = def;
    shared.night.value = def.sky.night ?? 0;
    shared.wet.value = def.sky.wet ?? 0;
    setTreeWind(def.wind.speed);
    this.world = await def.build({ renderer: this.view.renderer, q });
    this.base = this.world.collision.shapes.length;
    scene.add(this.world.group);
    this.sky.apply(scene, def.sky);
    this.view.lens.exposure.value = def.sky.exposure ?? 1;
    const wanted = this.world.lights.length ? POOL : 0;
    while (this.pool.length < wanted) {
      const l = new PointLight(0xffffff, 0, 30, 2);
      this.pool.push(l);
      scene.add(l);
    }
    while (this.pool.length > wanted) scene.remove(this.pool.pop());
    return this.world;
  }

  unload() {
    if (!this.world) return;
    this.view.scene.remove(this.world.group);
    this.world.group.traverse((o) => o.isMesh && o.name.startsWith('static') && o.geometry.dispose());
    this.world.dispose();
    this.world = null;
    dropMaterials();
  }

  update(dt, cam, t) {
    if (!this.world) return;
    this.world.update(cam, dt, t);
    this.sky.follow(cam);
    this.view.followSun(cam, this.sky.u.sunDir.value);
    this.lampTimer -= dt;
    if (this.pool.length && this.lampTimer <= 0) {
      this.lampTimer = 0.2;
      const near = this.world.lights
        .map((l) => ({ l, d: l.pos.distanceTo(cam) - l.distance * 0.6 }))
        .sort((a, b) => a.d - b.d)
        .slice(0, this.pool.length);
      // Keep lamps on the slot they already hold, so nothing pops.
      const free = new Set(this.pool);
      const rest = [];
      for (const n of near) {
        const held = this.pool.find((p) => p.userData.l === n.l);
        if (held) free.delete(held);
        else rest.push(n);
      }
      for (const n of rest) {
        const p = free.values().next().value;
        free.delete(p);
        p.userData.l = n.l;
        p.position.copy(n.l.pos);
        p.color.copy(new Color(n.l.color));
        p.distance = n.l.distance;
        p.userData.level = 0;
      }
    }
    for (const p of this.pool) {
      const l = p.userData.l;
      if (!l) continue;
      p.userData.level = Math.min(1, (p.userData.level ?? 0) + dt * 2.5);
      p.intensity = l.intensity * p.userData.level;
    }
  }

  ground(x, z) {
    return this.world.terrain.field.height(x, z);
  }

  /** Highest solid surface under a point high above it. */
  surface(x, z, from = 1e4) {
    return this.world.collision.floorBelow(x, from, z, this.world.collision.near(x, z, 1, []));
  }

  spot(s, lift = 0) {
    const y = s.y !== undefined ? (s.abs ? s.y : this.ground(s.x, s.z) + s.y) : this.surface(s.x, s.z, s.from);
    return new Vector3(s.x, y + lift, s.z);
  }
}
