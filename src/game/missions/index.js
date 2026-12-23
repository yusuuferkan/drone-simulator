import { Race } from './race.js';
import { FreeFlight, Freestyle } from './freestyle.js';
import { Film } from './film.js';
import { Landing, Patrol } from './wing.js';
import { Delivery } from './delivery.js';

export const TYPES = {
  free: { label: 'Free flight', cls: FreeFlight, crafts: ['swift', 'heron', 'albatross', 'tern'] },
  race: { label: 'Time trial', cls: Race, crafts: ['swift', 'heron', 'tern', 'albatross'], best: 'time' },
  freestyle: { label: 'Freestyle', cls: Freestyle, crafts: ['swift'], best: 'score' },
  film: { label: 'Filming', cls: Film, crafts: ['heron'], best: 'score' },
  landing: { label: 'Circuit and landing', cls: Landing, crafts: ['albatross', 'tern'], best: 'score' },
  patrol: { label: 'Survey patrol', cls: Patrol, crafts: ['albatross', 'tern'], best: 'time' },
  delivery: { label: 'Delivery', cls: Delivery, crafts: ['heron'], best: 'time' },
};

export const FREE = { id: 'free', type: 'free', name: 'Free flight' };

export const createMission = (game, def) => new TYPES[def.type].cls(game, def);

/** Aircraft a mission may be flown with. */
export const craftsFor = (def) => def.crafts || (def.type === 'race' ? (['albatross', 'tern'].includes(def.craft) ? ['tern', 'albatross'] : ['swift', 'heron']) : TYPES[def.type].crafts);
