// Decision menus (port of the simulator's PRISM Menu, native/prism_core.py:56-102).
// Every option has a value and an owner skill. Each option's value gets a fresh symmetric error of width
// ERROR_WIDTH x (1 - owner rating) and the best perceived option is taken. A better rating therefore chooses
// BETTER (less error), never MORE OFTEN in any direction: ratings change decision quality, never tendency.
// Difficulty only multiplies the error width (decision noise); it never touches a rating.
import type { Rng } from './rng';

export const ERROR_WIDTH = 0.75;

export interface Option<T> { value: number; owner: number /* owner rating, 0..1 */; item: T; label: string }

export function choose<T>(rng: Rng, options: Option<T>[], noiseMult = 1): Option<T> {
  if (!options.length) throw new Error('menu: no feasible option');
  if (options.length === 1) return options[0];
  let best = options[0], bestV = -Infinity;
  for (const o of options) {
    const spread = ERROR_WIDTH * (1 - Math.max(0, Math.min(1, o.owner))) * noiseMult;
    const v = o.value + spread * (2 * rng.next() - 1);
    if (v > bestV) { bestV = v; best = o; }
  }
  return best;
}
