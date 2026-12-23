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
    const v = Math.min(speed, 2 + d * 1.6);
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
  window.runM = async (map, craft, mission, script, { max = 120, step = 5, draw = 2 } = {}) => {
    await game.launch({ map, craft, mission });
    game.arm(true);
    const log = [];
    for (let t = 0; t < max && game.state === 'fly'; t += step) {
      const a = await fly(step, script, { draw });
      log.push([a.pos.map((v) => v.toFixed(0)).join(' '), a.vel, a.crashed ? 'CRASH' : '', game.mission.hud()?.left].join('|'));
    }
    return JSON.stringify([game.state, +game.mission.time.toFixed(2), log]);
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
