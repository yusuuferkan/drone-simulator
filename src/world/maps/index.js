import pinewater from './pinewater.js';
import ochre from './ochre.js';
import foundry from './foundry.js';
import skyline from './skyline.js';
import harbor from './harbor.js';

export const MAPS = Object.fromEntries([pinewater, ochre, foundry, skyline, harbor].map((m) => [m.id, m]));
