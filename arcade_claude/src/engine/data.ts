import { PlayerData, PosCode, TeamData } from './types';

export const POS_LABEL: Record<string, string> = {
  STR: 'Striker', SCT: 'Scout', SEN: 'Sentinel', TRK: 'Tracker', HNT: 'Hunter', TRP: 'Trapper', GRD: 'Guard',
  PDR: 'Playdriver', PFD: 'Power forward', KPR: 'Keeper', ARC: 'Archer',
};
export const GROUP_LABEL: Record<string, string> = { D: 'Defender', R: 'Ranger', A: 'Attacker', KPR: 'Keeper', ARC: 'Archer' };
const LINE: Record<string, number> = { D: 0, R: 1, A: 2 };

export interface Lineup { field: { p: PlayerData; line: number; slotY: number }[]; keeper: PlayerData; archer: PlayerData; bench: PlayerData[] }

/** Starters and the gameday bench exactly as selected by the roster build (top by Overall, as in the simulator).
 *  Field starters are laid out by position group: Defenders at the back, Rangers in the middle, Attackers forward. */
export function buildLineup(t: TeamData): Lineup {
  const byId = new Map(t.players.map((p) => [p.id, p]));
  const starters = t.starters.map((id) => byId.get(id)!);
  const keeper = starters.find((p) => p.pos === 'KPR')!;
  const archer = starters.find((p) => p.pos === 'ARC')!;
  const fieldP = starters.filter((p) => p.pos !== 'KPR' && p.pos !== 'ARC');
  const field: Lineup['field'] = [];
  for (const g of ['D', 'R', 'A']) {
    const grp = fieldP.filter((p) => p.group === g).sort((a, b) => a.id.localeCompare(b.id));
    grp.forEach((p, i) => field.push({ p, line: LINE[g], slotY: grp.length === 1 ? 0 : -1 + (2 * i) / (grp.length - 1) }));
  }
  const used = new Set(t.starters);
  const bench = t.gameday.filter((id) => !used.has(id)).map((id) => byId.get(id)!);
  return { field, keeper, archer, bench };
}

/** Deterministic, varied appearance from Player ID (skin tone, hair, build, height, face). */
export function lookFor(id: string, pos: PosCode) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  const r = (n: number) => { h = Math.imul(h ^ (h >>> 13), 1597334677); return ((h >>> 0) % n); };
  const buildBias = pos === 'GRD' || pos === 'PFD' || pos === 'KPR' ? 2 : pos === 'SCT' || pos === 'STR' || pos === 'ARC' ? 0 : 1;
  const build = Math.max(0, Math.min(2, buildBias + (r(3) - 1) * (r(2))));
  return { skin: r(4), hair: r(4), build, height: 0.92 + r(17) / 100, face: r(4) };
}
