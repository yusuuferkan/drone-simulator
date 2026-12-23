/** Development helpers, loaded only by the dev server. */
export function install(game) {
  const { view } = game;
  game.stayAwake = true;
  const flush = () => view.renderer.backend.device?.queue.onSubmittedWorkDone();
  const node = () => view.renderer._nodes.nodeFrame.update();
  /** Step the game by hand: `script(t, input)` sets the sticks. */
  window.fly = async (seconds, script, { dt = 1 / 60, draw = 6 } = {}) => {
    view.renderer.setAnimationLoop(null);
    const poll = game.input.poll;
    const n = Math.round(seconds / dt);
    for (let i = 0; i < n; i++) {
      if (script) game.input.poll = function (d, k) { const s = poll.call(game.input, d, k); script(i * dt, s, game); return s; };
      if (i >= n - draw) node();
      game.tick(dt, i >= n - draw);
    }
    game.input.poll = poll;
    await flush();
    const b = game.craft.body;
    return { pos: b.pos.toArray().map((v) => +v.toFixed(2)), vel: b.vel.length().toFixed(1), state: game.state, armed: game.craft.input.armed, crashed: game.craft.crashed, time: game.mission?.time.toFixed(2), volt: game.craft.battery.voltage.toFixed(2) };
  };
  /** Simple waypoint pilot for quads in angle mode; returns a stick script. */
  window.follow = (next, { speed = 13, height } = {}) => (t, s, g) => {
    const c = g.craft;
    const b = c.body;
    const p = next(g);
    if (!p) return;
    const dx = p.x - b.pos.x;
    const dz = p.z - b.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    // Climb along the line to the point, not underneath it.
    const v = Math.min(speed, 2 + d * 1.6, 0.6 + (4.5 * d) / Math.max(0.1, Math.abs((height ?? p.y) - b.pos.y) - 1));
    const ax = ((dx / d) * v - b.vel.x) * 1.6;
    const az = ((dz / d) * v - b.vel.z) * 1.6;
    const fx = 2 * (b.quat.x * b.quat.z + b.quat.w * b.quat.y);
    const fz = 1 - 2 * (b.quat.x ** 2 + b.quat.y ** 2);
    const yaw = Math.atan2(fx, fz);
    const f = -ax * Math.sin(yaw) - az * Math.cos(yaw);
    const r = ax * Math.cos(yaw) - az * Math.sin(yaw);
    const lim = (c.control.angleLimit * Math.PI) / 180;
    const k = (a) => Math.max(-1, Math.min(1, Math.atan(a / 9.81) / lim));
    s.pitch = k(f);
    s.roll = k(r);
    let e = Math.atan2(-dx, -dz) - yaw;
    e = Math.atan2(Math.sin(e), Math.cos(e));
    s.yaw = Math.max(-1, Math.min(1, -e * 0.9));
    const vy = Math.max(-5, Math.min(6, ((height ?? p.y) - b.pos.y) * 2));
    const idle = c.params.idle;
    const upY = 1 - 2 * (b.quat.x ** 2 + b.quat.z ** 2);
    const want = Math.max(0.2, (1 + ((vy - b.vel.y) * 3) / 9.81) / Math.max(0.4, upY));
    s.throttle = c.input.mode === 'hold' ? 0.5 + vy / 10 : Math.max(0, Math.min(1, (c.dutyFor(c.hoverOmega() * Math.sqrt(want)) - idle) / (1 - idle)));
  };
  /** Waypoint pilot for the wings; lands when the mission has no point left. */
  window.wing = (next, { cruise = 0.55 } = {}) => {
    let touch = false;
    let away = false;
    return (t, s, g) => {
      const b = g.craft.body;
      const { x, y, z, w } = b.quat;
      const fx = -2 * (x * z + w * y);
      const fy = -2 * (y * z - w * x);
      const fz = -(1 - 2 * (x * x + y * y));
      const pitch = Math.asin(fy);
      const bank = Math.asin(-2 * (x * y + w * z));
      const clamp = (v, a, c) => Math.max(a, Math.min(c, v));
      const p = next(g);
      const strip = g.mission?.strip;
      const l = strip?.local(b.pos);
      let head;
      let want;
      s.yaw = 0;
      if (p) {
        head = Math.atan2(-(p.x - b.pos.x), -(p.z - b.pos.z));
        want = clamp((p.y - b.pos.y) * 0.025, -0.16, 0.24);
        s.throttle = p.y > b.pos.y + 6 || b.vel.length() < 15 ? 1 : cruise;
      } else {
        const a = strip.at(l.along + 45, 0);
        const ground = g.stage.surface(strip.x, strip.z, strip.from);
        const h = b.pos.y - ground;
        head = Math.atan2(-(a.x - b.pos.x), -(a.z - b.pos.z));
        const path = Math.max(0, (-strip.l * 0.25 - l.along) * 0.12);
        const sink = h < 3 ? -0.5 : clamp((path - h) * 0.5, -3, 1) - 1.4;
        want = clamp((sink - b.vel.y) * 0.09, -0.15, 0.13);
        const v = g.craft.airspeed;
        s.throttle = h < 2.5 ? 0 : clamp(0.25 + (15 - v) * 0.12, 0, 1);
        touch ||= b.contacts > 0;
        if (touch) { want = 0; s.throttle = 0; }
      }
      let e = Math.atan2(Math.sin(head - Math.atan2(-fx, -fz)), Math.cos(head - Math.atan2(-fx, -fz)));
      // Too close to turn in: fly on and come round again.
      const far = p ? Math.hypot(p.x - b.pos.x, p.z - b.pos.z) : 1e9;
      if (far < 100 && Math.abs(e) > 0.9) away = true;
      if (far > 170 || Math.abs(e) < 0.5) away = false;
      if (away) e = 0;
      const roll = touch ? 0 : clamp(-e * 1.4, -0.75, 0.75);
      if (touch || !p) s.yaw = clamp(-e * 1.5, -0.6, 0.6);
      s.roll = clamp((roll - bank) * 4, -1, 1);
      s.pitch = clamp(-(want - pitch) * 2.8, -1, 1);
    };
  };
  /** Launch a mission and let a script fly it to the end; returns a log. */
  window.runM = async (map, craft, mission, script, { max = 120, step = 5, draw = 2, patience = 40 } = {}) => {
    await game.launch({ map, craft, mission });
    game.arm(true);
    const log = [];
    let mark = '';
    let idle = 0;
    for (let t = 0; t < max && game.state === 'fly' && idle < patience; t += step) {
      const now = `${game.mission.passed ?? game.mission.found ?? game.mission.i ?? t}`;
      idle = now === mark ? idle + step : 0;
      mark = now;
      const a = await fly(step, script, { draw });
      log.push([a.pos.map((v) => v.toFixed(0)).join(' '), a.vel, a.crashed ? 'CRASH' : '', game.mission.hud()?.left].join('|'));
    }
    return JSON.stringify([game.state, +game.mission.time.toFixed(2), log]);
  };
  /** Quad pilot for race courses: lines up with each gate and routes round obstacles. */
  window.racer = async (speed = 10) => {
    const { CollisionWorld } = await import('./physics/colliders.js');
    let at = -1;
    let way = [];
    const list = [];
    const fly1 = follow(() => way[0], { speed });
    const slow = follow(() => way[0], { speed: 5 });
    return (t, s, g) => {
      const m = g.mission;
      const w = g.stage.world.collision;
      const pos = g.craft.body.pos;
      const V = pos.constructor;
      const n = new V();
      const free = (a, b, r = 0.8) => {
        const len = a.distanceTo(b);
        for (let d = Math.min(1.5, len); d <= len; d += 0.9) {
          const p = a.clone().lerp(b, d / len);
          if (w.terrain.height(p.x, p.z) > p.y - r) return false;
          for (const q of w.near(p.x, p.z, r, list)) if (CollisionWorld.sphereVs(q, p, r, n) > 0) return false;
        }
        return true;
      };
      if (m.passed !== at && m.target) {
        at = m.passed;
        const G = m.target;
        const a = G.pos.clone().addScaledVector(G.dir, G.flat ? -8 : -5);
        const b = G.pos.clone().addScaledVector(G.dir, 5);
        const from = way[way.length - 1]?.clone() ?? pos.clone().add(new V(0, 2, 0));
        const via = [];
        if (!free(from, a)) {
          let best = 1e9;
          let pick = null;
          for (const f of [0, 0.25, 0.5, 0.75, 1]) for (let x = -36; x <= 36; x += 6) for (let z = -36; z <= 36; z += 6) for (let y = 0; y <= 78; y += 6) {
            const c = from.clone().lerp(a, f).add(new V(x, y, z));
            const L = from.distanceTo(c) + c.distanceTo(a);
            if (L < best && free(from, c) && free(c, a)) { best = L; pick = c; }
          }
          if (pick) via.push(pick);
          else (window.noRoute ??= []).push(m.def.id + ' ' + at);
        }
        way = [...(pos.distanceTo(from) < 7 ? way.slice(-1) : []), ...via, a, b];
      }
      while (way.length > 1 && pos.distanceTo(way[0]) < (way.length === 2 ? 1.7 : 2.2)) way.shift();
      // Slow down for the line-up, then hold the gate axis.
      if (way.length === 1 && m.target) {
        const G = m.target;
        const d = pos.clone().sub(G.pos);
        const k = d.dot(G.dir);
        if (k < 0) way[0].copy(G.pos).addScaledVector(G.dir, 5).addScaledVector(G.side, -d.dot(G.side) * 1.5).addScaledVector(G.top, -d.dot(G.top) * 0.8);
        else if (k > 1) at = -1; // missed it, line up again
      }
      const near = way.length === 1 || pos.distanceTo(way[0]) < 14;
      (near ? slow : fly1)(t, s, g);
    };
  };
  /** Velocity-stick pilot for the camera drone. `next(g)` gives {x, y, z, look?}. */
  window.hold = (next, { gain = 0.09, max = 1 } = {}) => (t, s, g) => {
    const b = g.craft.body;
    const p = next(g, s);
    if (!p) return;
    const q = b.quat;
    const yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x ** 2 + q.y ** 2));
    const c = (v, m = 1) => Math.max(-m, Math.min(m, v));
    const ex = p.x - b.pos.x;
    const ez = p.z - b.pos.z;
    s.pitch = c((-ex * Math.sin(yaw) - ez * Math.cos(yaw)) * gain, max);
    s.roll = c((ex * Math.cos(yaw) - ez * Math.sin(yaw)) * gain, max);
    s.throttle = 0.5 + c((p.y - b.pos.y) * 0.25, 0.5);
    const L = p.look ?? (Math.hypot(ex, ez) > 6 ? p : null);
    let e = L ? Math.atan2(-(L.x - b.pos.x), -(L.z - b.pos.z)) - yaw : 0;
    e = Math.atan2(Math.sin(e), Math.cos(e));
    s.yaw = c(-e * 1.2);
  };
  /** Delivery pilot: hook, climb over everything, lower the parcel. */
  window.courier = () => hold((g) => {
    const m = g.mission;
    if (m.done) return null;
    const p = g.craft.body.pos;
    const goal = m.carry ? m.pads[m.i + 1] : m.pads[0];
    const off = Math.hypot(goal.x - p.x, goal.z - p.z);
    const top = Math.max(...m.pads.map((q) => q.y)) + 45;
    let y = top;
    if (off < 0.7) y = m.carry ? goal.y + 1.7 : goal.y + 1.1;
    else if (off < 3) y = Math.max(p.y - 0.2, goal.y + (m.carry ? 2.6 : 1.4));
    // Straight up first, sideways only once clear.
    if (off > 3 && p.y < top - 8) return { x: p.x, y, z: p.z };
    return { x: goal.x, y: off < 0.7 ? Math.max(y, p.y - 2.4) : y, z: goal.z };
  }, { gain: 0.1 });
  /** Film pilot: trails the subject at a fixed offset, camera on it. */
  window.cameraman = ({ dist = 15, up = 6 } = {}) => hold((g, s) => {
    const m = g.mission;
    const f = m.subject.focus;
    const v = m.subject.vel;
    const p = g.craft.body.pos;
    const d = Math.hypot(p.x - f.x, p.z - f.z) || 1;
    s.cam = Math.max(-1, Math.min(1, ((g.view.camera.getWorldDirection(new p.constructor()).y) - (f.y - p.y) / Math.hypot(d, f.y - p.y)) * -3));
    return { x: f.x + ((p.x - f.x) / d) * dist + v.x * 1.2, y: f.y + up, z: f.z + ((p.z - f.z) / d) * dist + v.z * 1.2, look: f };
  }, { gain: 0.12 });
  /** Film pilot that flies the subject's own path, `back` metres behind it. */
  window.tail = ({ back = 14, up = 5 } = {}) => {
    const crumbs = [];
    return hold((g, s) => {
      const m = g.mission;
      const f = m.subject.focus;
      const p = g.craft.body.pos;
      if (!crumbs.length || crumbs[crumbs.length - 1].distanceTo(f) > 1) crumbs.push(f.clone());
      const c = crumbs[Math.max(0, crumbs.length - 1 - back)];
      const d = Math.hypot(p.x - f.x, p.z - f.z) || 1;
      s.cam = Math.max(-1, Math.min(1, (g.view.camera.getWorldDirection(new p.constructor()).y - (f.y - p.y) / Math.hypot(d, f.y - p.y)) * -3));
      const v = crumbs.length > back ? m.subject.vel : { x: 0, z: 0 };
      return { x: c.x + v.x * 1.2, y: Math.max(c.y, f.y) + up, z: c.z + v.z * 1.2, look: f };
    }, { gain: 0.12 });
  };
  /** Wing pilot over survey points. */
  window.surveyor = (o, pick) => wing((g) => {
    const m = g.mission;
    const p = g.craft.body.pos;
    // Keep the chosen point until it is done, or the plane circles between two.
    let b = pick && !pick.hit && m.sites.includes(pick) ? pick : null;
    if (!b) for (const q of m.sites) if (!q.hit && (!b || q.pos.distanceTo(p) < b.pos.distanceTo(p))) b = q;
    pick = b;
    if (!b) return null;
    // Stay above the terrain on the way in.
    let floor = b.pos.y;
    for (let k = 1; k < 9; k++) floor = Math.max(floor, g.stage.surface(p.x + ((b.pos.x - p.x) * k) / 8, p.z + ((b.pos.z - p.z) * k) / 8));
    return { x: b.pos.x, y: Math.max(b.pos.y + m.roof * 0.55, floor + 9), z: b.pos.z };
  }, o);
  /** Wing pilot along fixed waypoints, for patrols that need a line of their own. */
  window.route = (pts, o) => {
    let k = 0;
    return wing((g) => {
      const p = g.craft.body.pos;
      if (Math.hypot(pts[k][0] - p.x, pts[k][2] - p.z) < 40) k = (k + 1) % pts.length;
      return { x: pts[k][0], y: pts[k][1], z: pts[k][2] };
    }, o);
  };
  /** Look for obstacles inside gates, hoops and pads and on the straight lines between them. */
  window.audit = async (map) => {
    const { MAPS } = await import('./world/maps/index.js');
    const { CollisionWorld } = await import('./physics/colliders.js');
    const out = [];
    const list = [];
    for (const def of MAPS[map].missions) {
      await game.launch({ map, craft: def.craft, mission: def.id });
      const w = game.stage.world.collision;
      const V = game.craft.body.pos.constructor;
      const n = new V();
      const hit = (p, r) => {
        if (w.terrain.height(p.x, p.z) > p.y - r) return 'ground';
        const wl = game.stage.world.waterLevel;
        if (wl !== undefined && wl !== null && p.y - r < wl) return 'water';
        for (const s of w.near(p.x, p.z, r + 0.5, list)) if (s.tag !== 'gate' && s.tag !== 'pad' && CollisionWorld.sphereVs(s, p, r, n) > 0) return s.tag || ['box', 'cyl', 'ball'][s.type];
        return '';
      };
      const line = (a, b, r, name) => {
        const len = a.distanceTo(b);
        for (let d = 0; d <= len; d += 0.7) {
          const p = a.clone().lerp(b, d / len);
          const h = hit(p, r);
          if (h) return out.push(`${def.id} ${name}: ${h} at ${p.toArray().map((v) => v.toFixed(0))}`);
        }
      };
      const m = game.mission;
      const R = MAPS[map].bounds * 0.92;
      for (const [i, p] of [...(m.points || []), ...(m.sites || []).map((s) => s.aim), ...(m.gates || []).map((g) => g.pos), ...(m.pads || [])].entries()) {
        if (Math.hypot(p.x, p.z) > R || p.y > MAPS[map].ceiling) out.push(`${def.id} point ${i}: OUT OF BOUNDS ${p.toArray().map((v) => v.toFixed(0))}`);
      }
      const start = game.craft.body.pos.clone();
      start.y += 1;
      const sh = hit(start, 0.5);
      if (sh) out.push(`${def.id} spawn: ${sh}`);
      if (m.gates) {
        let from = start;
        m.gates.forEach((g, i) => {
          const a = g.pos.clone().addScaledVector(g.dir, -4);
          const b = g.pos.clone().addScaledVector(g.dir, 4);
          line(a, b, 1.1, `GATE ${i}`);
          line(from, a, 0.5, `leg ${i}`);
          from = b;
        });
      }
      if (m.points) m.points.forEach((p, i) => { line(p, m.points[i + 1] || new V(m.strip.x, p.y, m.strip.z), 4, `hoop ${i}`); });
      if (m.pads) m.pads.forEach((p, i) => { const t = p.clone(); t.y += 14; const b = p.clone(); b.y += 1.6; line(b, t, 1, `pad ${i}`); });
      if (m.sites) m.sites.forEach((s, i) => { const h = hit(s.aim, 5); if (h) out.push(`${def.id} site ${i}: ${h}`); });
      if (m.subject) {
        let last = '';
        for (let k = 0; k < 400; k++) {
          m.subject.place(0.5);
          const p = m.subject.focus.clone();
          const h = hit(p, 0.5);
          if (h && h !== last) out.push(`${def.id} subject: ${h} at ${p.toArray().map((v) => v.toFixed(0))}`);
          last = h;
        }
      }
    }
    return out.join('\n') || 'clear';
  };
  /** Suggest the smallest gate moves that clear a course. Prints rows for the map file. */
  window.repair = async (map, id, { reach = 14, up = 14, fixed = [] } = {}) => {
    const { MAPS } = await import('./world/maps/index.js');
    const { CollisionWorld } = await import('./physics/colliders.js');
    const { layoutGates } = await import('./game/missions/gates.js');
    const def = MAPS[map].missions.find((m) => m.id === id);
    await game.launch({ map, craft: def.craft, mission: id });
    const st = game.stage;
    const w = st.world.collision;
    const V = game.craft.body.pos.constructor;
    const n = new V();
    const start = game.craft.body.pos.clone();
    start.y += 1;
    const ground = (x, z) => (def.surface ? st.surface(x, z) : st.ground(x, z));
    const list = [];
    const p = new V();
    const count = (a, b, r) => {
      const len = a.distanceTo(b);
      let c = 0;
      for (let d = 0; d <= len; d += 0.8) {
        p.copy(a).lerp(b, d / len);
        let bad = w.terrain.height(p.x, p.z) > p.y - r || (st.world.waterLevel != null && p.y - r < st.world.waterLevel);
        if (!bad) for (const s of w.near(p.x, p.z, r, list)) if (s.tag !== 'gate' && CollisionWorld.sphereVs(s, p, r, n) > 0) { bad = true; break; }
        if (bad) c++;
      }
      return c;
    };
    const rows = def.gates.map((g) => (Array.isArray(g) ? [...g] : { ...g }));
    const opt = { loop: def.laps > 1, scale: def.scale };
    const cost = (k) => {
      const gs = layoutGates(rows, ground, opt);
      const N = gs.length;
      let c = 0;
      for (let i = Math.max(0, k - 1); i <= Math.min(N - 1, k + 1); i++) {
        const g = gs[i];
        const a = g.pos.clone().addScaledVector(g.dir, -4);
        const e = g.pos.clone().addScaledVector(g.dir, 4);
        c += (g.flat ? 0 : 60) * count(a, e, 1.15) + 100 * count(g.pos, g.pos.clone().addScaledVector(g.dir, 0.1), g.size + 0.1);
        c += 5 * count(i ? gs[i - 1].pos.clone().addScaledVector(gs[i - 1].dir, 4) : start, a, 0.6);
      }
      if (k + 2 < N) c += 5 * count(gs[k + 1].pos.clone().addScaledVector(gs[k + 1].dir, 4), gs[k + 2].pos.clone().addScaledVector(gs[k + 2].dir, -4), 0.6);
      return c;
    };
    const notes = [];
    for (let pass = 0; pass < 2; pass++)
      for (let k = 0; k < rows.length; k++) {
        const o = rows[k];
        if (!Array.isArray(o) || fixed.includes(k)) continue;
        const was = cost(k);
        if (!was) continue;
        let best = [was, o];
        const D = [];
        for (let x = -reach; x <= reach; x += 2) for (let z = -reach; z <= reach; z += 2) for (let h = -4; h <= up; h += 2) if (o[2] + h >= 2.4) D.push([x, z, h, Math.hypot(x, z) + Math.abs(h) * 1.5]);
        D.sort((a, b) => a[3] - b[3]);
        for (const [x, z, h, d] of D) {
          if (d >= best[0]) break;
          rows[k] = [o[0] + x, o[1] + z, o[2] + h, ...o.slice(3)];
          const c = cost(k) + d;
          if (c < best[0]) best = [c, rows[k]];
        }
        rows[k] = best[1];
        if (best[1] !== o) notes.push(`${k}: ${was} -> ${best[0].toFixed(0)}`);
        await new Promise((r) => setTimeout(r));
      }
    return JSON.stringify(rows) + ' ' + notes.join(', ');
  };
  /** Free camera still. */
  window.shot = async (p, t, fov = 85) => {
    view.renderer.setAnimationLoop(null);
    const c = view.camera;
    view.setFov(fov);
    c.position.set(...p);
    c.lookAt(...t);
    view.lens.barrel.value = view.lens.blur.value = 0;
    game.osd.g.clearRect(0, 0, 9999, 9999);
    for (let i = 0; i < 5; i++) {
      node();
      game.stage.update(0.4, c.position, 1 + i * 0.1);
      view.cut = true;
      view.render();
    }
    await flush();
  };
  /** Frame cost, valid even in a hidden tab. */
  window.bench = async (n = 90, script) => {
    view.renderer.setAnimationLoop(null);
    const total = [];
    const cpu = [];
    for (let i = 0; i < n; i++) {
      const a = performance.now();
      node();
      script?.(i / 60, game);
      game.tick(1 / 60);
      cpu.push(performance.now() - a);
      await flush();
      total.push(performance.now() - a);
    }
    const q = (a, f) => +a.slice(10).sort((x, y) => x - y)[Math.floor((a.length - 10) * f)].toFixed(1);
    return { total: [q(total, 0.5), q(total, 0.95)], cpu: [q(cpu, 0.5), q(cpu, 0.95)], size: view.renderer.domElement.width + 'x' + view.renderer.domElement.height };
  };
}
