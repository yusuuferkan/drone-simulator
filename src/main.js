import './ui/style.css';
import { View } from './render/view.js';
import { Input } from './input/input.js';
import { Audio } from './audio/audio.js';
import { Settings } from './game/settings.js';
import { Game } from './game/game.js';
import { Osd } from './ui/osd.js';
import { Ui } from './ui/ui.js';

const params = new URLSearchParams(location.search);

async function start() {
  const settings = new Settings();
  if (params.has('q')) settings.quality = params.get('q');
  const view = await new View(document.getElementById('view')).init({ forceWebGL: params.has('gl') });
  const audio = new Audio();
  audio.setVolume(settings.volume);
  const game = new Game({ view, audio, settings, input: new Input(), osd: new Osd(document.getElementById('osd')) });
  const ui = new Ui(document.getElementById('ui'), game);
  if (import.meta.env.DEV) {
    window.__sim = game;
    (await import('./dev.js')).install(game);
  }
  addEventListener('pointerdown', () => audio.start(), { once: true });
  addEventListener('keydown', () => audio.start(), { once: true });
  let last = performance.now();
  try {
    await game.menu('fly');
  } catch (e) {
    ui.fail(e);
    return;
  }
  view.renderer.setAnimationLoop(() => {
    const now = performance.now();
    const ms = now - last;
    last = now;
    game.adapt(ms);
    ui.update(Math.min(0.1, ms / 1000));
    game.tick(Math.min(0.1, ms / 1000));
  });
}

start().catch((e) => {
  console.error(e);
  const box = document.createElement('div');
  box.className = 'loading';
  box.setAttribute('role', 'alert');
  box.textContent = 'This browser could not start WebGPU or WebGL 2. Try a current version of Chrome, Edge, Safari or Firefox.';
  document.getElementById('ui').replaceChildren(box);
});
