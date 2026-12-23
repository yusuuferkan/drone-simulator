import pinewater from './pinewater.js';
import ochre from './ochre.js';
import foundry from './foundry.js';
import skyline from './skyline.js';

export const MAPS = Object.fromEntries([pinewater, ochre, foundry, skyline].map((m) => [m.id, m]));
