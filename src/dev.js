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
