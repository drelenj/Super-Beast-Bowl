// Validates data/rosters.json, rebuilt by scripts/build_roster.py from the ratings-0.4 K10 workbook (strict build).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PlayerData, PhysRatings, SkillRatings, TeamData } from '../../src/engine/types';

const rosters = JSON.parse(readFileSync(fileURLToPath(new URL('../../data/rosters.json', import.meta.url)), 'utf8')) as { teams: TeamData[]; sourceSha256: string; version: string };
const teams = rosters.teams;
const all = teams.flatMap((t) => t.players);
const PHYS: (keyof PhysRatings)[] = ['speed', 'strength', 'jumping', 'acceleration', 'agility', 'balance', 'throwPower', 'stamina', 'durability'];
const SPEC: Record<string, keyof SkillRatings> = { KPR: 'goalkeeping', ARC: 'archeryAccuracy' };
const POS = ['STR', 'SCT', 'SEN', 'TRK', 'HNT', 'TRP', 'GRD', 'PDR', 'PFD', 'KPR', 'ARC'];

describe('data/rosters.json (ratings-0.4, keepers 10 ft)', () => {
  it('comes from the verified workbook', () => {
    expect(rosters.sourceSha256).toBe('6b68219a33627e9bf9944b99d2d73b29f9826cac7f4b2104fa39a4fdc5e46ed5');
    expect(rosters.version).toContain('ratings-0.4');
  });
  it('has 26 teams and 712 players with unique ids and known positions', () => {
    expect(teams.length).toBe(26);
    expect(new Set(teams.map((t) => t.franchise)).size).toBe(26);
    expect(all.length).toBe(712);
    expect(new Set(all.map((p) => p.id)).size).toBe(712);
    for (const p of all) expect(POS).toContain(p.pos);
  });
  it('the nine physical ratings are integers 65-100 and every skill an integer 0-100 (specialists only in their role)', () => {
    for (const p of all) {
      for (const k of PHYS) { expect(Number.isInteger(p.phys[k])).toBe(true); expect(p.phys[k]).toBeGreaterThanOrEqual(65); expect(p.phys[k]).toBeLessThanOrEqual(100); }
      for (const [k, v] of Object.entries(p.skills)) {
        if (v === null) { expect(['goalkeeping', 'disruption', 'archeryAccuracy']).toContain(k); continue; }
        expect(Number.isInteger(v)).toBe(true); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(100);
      }
      if (SPEC[p.pos]) expect(p.skills[SPEC[p.pos]]).not.toBeNull();
    }
  });
  it('body fields are present and positive', () => {
    for (const p of all) for (const k of ['heightM', 'heightIn', 'massKg', 'armSpanM', 'reachM'] as const) { expect(Number.isFinite(p[k])).toBe(true); expect(p[k]).toBeGreaterThan(0); }
  });
  it('every team: 22 gameday (2 Keepers, 2 Archers, 18 field), 13 starters = 11 field + 1 Keeper + 1 Archer, top by Overall', () => {
    for (const t of teams) {
      const byId = new Map(t.players.map((p) => [p.id, p] as [string, PlayerData]));
      const gd = t.gameday.map((id) => byId.get(id)!);
      expect(gd.length, t.franchise).toBe(22);
      expect(gd.filter((p) => p.pos === 'KPR').length).toBe(2);
      expect(gd.filter((p) => p.pos === 'ARC').length).toBe(2);
      const st = t.starters.map((id) => byId.get(id)!);
      expect(st.length).toBe(13);
      const field = st.filter((p) => p.pos !== 'KPR' && p.pos !== 'ARC');
      expect(field.length).toBe(11);
      const benchField = gd.filter((p) => p.pos !== 'KPR' && p.pos !== 'ARC' && !t.starters.includes(p.id));
      for (const b of benchField) expect(b.ovr).toBeLessThanOrEqual(Math.min(...field.map((p) => p.ovr)));
    }
  });
  it('formation = Defender-Ranger-Attacker count of the 11 field starters', () => {
    for (const t of teams) {
      const st = t.starters.map((id) => t.players.find((p) => p.id === id)!).filter((p) => p.pos !== 'KPR' && p.pos !== 'ARC');
      const n = (g: string) => st.filter((p) => p.group === g).length;
      expect(t.formation).toBe(`${n('D')}-${n('R')}-${n('A')}`);
      expect(n('D') + n('R') + n('A')).toBe(11);
    }
  });
  it('Overall is OVR 0.422; Opening-day OVR kept; Kamasi Sinella from the workbook (no override)', () => {
    const k = all.find((p) => p.name === 'Kamasi Sinella')!;
    expect(k.ovr).toBe(97); expect(k.ovrOpening).toBe(98);
    expect(k.phys).toEqual({ speed: 94, strength: 96, jumping: 93, acceleration: 91, agility: 94, balance: 93, throwPower: 95, stamina: 97, durability: 96 });
    for (const p of all) expect(p.ovr).toBe(p.ovrTrials['0.422']);
  });
  it('Keepers are K10 bodies (taller than 2.7 m)', () => {
    for (const p of all.filter((q) => q.pos === 'KPR')) expect(p.heightM).toBeGreaterThan(2.7);
  });
});
