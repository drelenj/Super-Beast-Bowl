// Planned rotation with an energy fallback (port of native/rulebook/fatigue_rotation.py in spirit).
// The coach plans field shifts so the 18 gameday field players share the 11 places; at every dead ball a field player
// whose planned shift is over is replaced by a rested same-group reserve, and anyone whose energy reserve falls below
// 0.60 is replaced by a reserve at 0.75 or above. Bench players recover at the bench rate. Shift length is
// ARCADE PROVISIONAL (the simulator's planned shift table is not ported).
import type { Engine } from './engine';
import type { Athlete } from './types';
import { PHYS, reserveAfter } from './physics';

export const PLANNED_SHIFT = 240;      // seconds on field before a planned change (ARCADE PROVISIONAL)
export const MAX_SUBS_PER_WINDOW = 3;

export class Rotation {
  stint = new Map<string, number>();
  constructor(private e: Engine) {}
  tick(dt: number) {
    for (const a of this.e.squad) {
      if (a.onField) this.stint.set(a.d.id, (this.stint.get(a.d.id) ?? 0) + dt);
      else a.stamina = reserveAfter(a.stamina, a.a.stamina, 0, dt, true);
    }
  }
  /** Planned shift length: longer for players with more Stamina (they hold their reserve better). */
  shift(a: Athlete) { return PLANNED_SHIFT * (0.7 + 0.6 * a.a.stamina); }
  window() {
    const e = this.e;
    for (const t of [0, 1] as const) {
      let n = 0;
      for (let i = 0; i < e.ath.length && n < MAX_SUBS_PER_WINDOW; i++) {
        const a = e.ath[i];
        if (a.team !== t || !e.active(a) || a.frozenT > 0) continue;
        if (e.ball.holder === i || (e.restart && (e.restart.snapper === i || e.restart.tackler === i))) continue;
        const tired = a.stamina < PHYS.REST_THRESHOLD;
        const planned = a.role === 'field' && (this.stint.get(a.d.id) ?? 0) > this.shift(a);
        if (!tired && !planned) continue;
        const pool = e.squad.filter((r) => r.team === t && !r.onField && !r.dq && !r.injured && r.excludedT <= 0 && r.stamina >= PHYS.RETURN_THRESHOLD &&
          (a.role === 'field' ? r.d.pos !== 'KPR' && r.d.pos !== 'ARC' && (tired || r.d.group === a.d.group) : a.role === 'keeper' ? r.d.pos === 'KPR' : r.d.pos === 'ARC'));
        if (!pool.length) continue;
        const inn = pool.sort((p, q) => (q.d.group === a.d.group ? 1 : 0) - (p.d.group === a.d.group ? 1 : 0) || q.stamina - p.stamina || q.d.ovr - p.d.ovr || (p.d.id < q.d.id ? -1 : 1))[0];
        if (e.substitute(i, tired ? `energy ${(a.stamina * 100).toFixed(0)} %` : 'planned rotation', inn)) { this.stint.set(inn.d.id, 0); n++; }
      }
    }
  }
}
