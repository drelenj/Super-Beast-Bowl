// Off-ball contact layer: sustained blocks and the engaged defender's answer (push / stab / hip jockey / avoid).
// ARCADE port of native/rulebook/contact_layer.py and handoff_block.py in spirit; magnitudes PROVISIONAL.
// Outcomes come from ratings (Blocking, Tackling, Strength, Agility, Balance) and body mass only.
import type { Engine } from './engine';
import type { Athlete } from './types';
import { technique } from './physics';

const shedAt = new WeakMap<Engine, Map<number, number>>();
const key = (blocker: number, def: number) => blocker * 64 + def;
const hyp = (x: number, y: number) => Math.sqrt(x * x + y * y);

/** A blocker may engage an opponent only if contact is legal: not frozen, not within 1 s of a thaw, not a protected Keeper. */
export function canEngage(e: Engine, a: Athlete, d: Athlete) {
  return e.canAct(d) && d.team !== a.team && d.thawT <= 0 && d.frozenT <= 0 && !e.keeperProtected(d) && d.role === 'field';
}

export function blockStep(e: Engine, dt: number) {
  let shed = shedAt.get(e); if (!shed) { shed = new Map(); shedAt.set(e, shed); }
  const b = e.ball;
  const carrierTeam = b.holder >= 0 ? e.ath[b.holder].team : e.poss;
  for (const a of e.ath) {
    if (!a.block) {
      if (a.intent.contact !== 'block' || !e.canAct(a) || a.role !== 'field' || b.holder === a.idx || a.team !== carrierTeam) continue;
      let best: Athlete | null = null, bd = 1e9;
      for (const d of e.ath) {
        if (!canEngage(e, a, d)) continue;
        if ((shed.get(key(a.idx, d.idx)) ?? -9) > e.time - 1.2) continue;
        if (e.ath.some((q) => q.block && q.block.def === d.idx)) continue;
        const dist = hyp(d.x - a.x, d.y - a.y);
        if (dist < a.body.radius + d.body.radius + 0.6 && dist < bd) { bd = dist; best = d; }
      }
      if (best) { a.block = { def: best.idx, t: 0 }; a.stats.blocks++; e.ev('block_engage', a.team, a.idx, `${a.d.name} engages ${best.d.name}`); }
      continue;
    }
    const d = e.ath[a.block.def];
    const dist = d ? hyp(d.x - a.x, d.y - a.y) : 99;
    if (!d || !e.canAct(a) || !canEngage(e, a, d) || b.holder === a.idx || a.team !== carrierTeam || dist > a.body.radius + d.body.radius + 1.2) { a.block = null; continue; }
    a.block.t += dt;
    const move = d.intent.contact;
    const blockSk = technique(a.d.skills.blocking / 100, a.stamina);
    const pa = a.body.mass * (0.5 + a.a.strength) * (0.5 + blockSk);
    let pd = d.body.mass * (0.5 + d.a.strength) * (0.5 + technique(d.d.skills.tackling / 100, d.stamina));
    let hazard = 0.3, skill = technique(d.d.skills.tackling / 100, d.stamina);
    if (move === 'push') { pd *= 1.15; hazard = 0.3; skill = 0.5 * skill + 0.5 * d.a.strength; }
    else if (move === 'stab') { pd *= 0.8; hazard = 0.55; }
    else if (move === 'hip_jockey') { pd *= 0.9; hazard = 0.45; skill = 0.5 * d.a.agility + 0.5 * d.a.balance; }
    else if (move === 'avoid') { pd *= 0.6; hazard = 0.5; skill = 0.6 * d.a.agility + 0.4 * technique(d.d.skills.evasion / 100, d.stamina); }
    hazard *= Math.max(0.15, 1 + 1.6 * (skill - blockSk) + 0.4 * (pd - pa) / (pd + pa));
    if (e.rng.chance(1 - Math.exp(-hazard * dt))) {
      shed.set(key(a.idx, d.idx), e.time); a.block = null; d.stats.sheds++;
      if (move === 'push' || move === 'stab') a.stumbleT = Math.max(a.stumbleT, 0.25);
      e.ev('shed', d.team, d.idx, `${d.d.name} sheds ${a.d.name} (${move || 'push'})`, { kind: move || 'push' });
      continue;
    }
    // sustained: the pair moves with the stronger party's momentum; the blocker keeps his body between
    const vx = (pa * a.vx + pd * d.vx) / (pa + pd), vy = (pa * a.vy + pd * d.vy) / (pa + pd);
    a.vx = vx; a.vy = vy; d.vx = vx; d.vy = vy;
    const want = a.body.radius + d.body.radius;
    if (dist > want && dist > 1e-6) { const k = Math.min(1, (dist - want) * 0.5); const nx = (d.x - a.x) / dist, ny = (d.y - a.y) / dist; a.x += nx * k * 0.5; a.y += ny * k * 0.5; d.x -= nx * k * 0.5; d.y -= ny * k * 0.5; }
  }
}
