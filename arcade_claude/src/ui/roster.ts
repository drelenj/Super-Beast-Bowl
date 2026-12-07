// Roster table, player details card and ratings export.
// Every rating shown is the canon ratings-0.4 value from the roster workbook (NBL 2026-27 Opening Night, keepers 10 ft).
// Overall = interim "OVR 0.422" (owner, 24 Nov); the Opening-day OVR is kept as a secondary number.
import { TEAMS, COLORS } from '../engine/match';
import { POS_LABEL, GROUP_LABEL } from '../engine/data';
import type { PlayerData, SkillKey, TeamData } from '../engine/types';
import rosters from '../../data/rosters.json';
import { crestDataUrl, inkFor } from './crest';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
export const ftIn = (inches: number) => { const t = Math.round(inches); return `${Math.floor(t / 12)}'${t % 12}"`; };
const human = (k: string) => k.replace(/([A-Z])/g, ' $1').replace(/^./, (ch) => ch.toUpperCase());

const PHYS_KEYS = ['speed', 'strength', 'jumping', 'acceleration', 'agility', 'balance', 'throwPower', 'stamina', 'durability'] as const;
const COG_KEYS: SkillKey[] = ['vision', 'awareness', 'clarity', 'focus', 'reaction', 'instinct', 'anticipation'];
const TECH_KEYS: SkillKey[] = ['playmaking', 'defending', 'zoneCoverage', 'inAirBallPursuit', 'liveBallPursuit', 'passing', 'finishing', 'evasion', 'takedown', 'reflex', 'tackling', 'blocking', 'ballHandling', 'throwAccuracy', 'touch', 'catching', 'juke', 'spin', 'hurdle', 'stiffArm', 'truck'];
const SPEC_KEYS: SkillKey[] = ['goalkeeping', 'disruption', 'archeryAccuracy'];
export const RATINGS_VERSION = String((rosters as { version?: string }).version ?? 'ratings-0.4');

export function findPlayer(id: string): { p: PlayerData; t: TeamData } | null {
  for (const t of TEAMS) { const p = t.players.find((x) => x.id === id); if (p) return { p, t }; }
  return null;
}

export function rosterHtml(t: TeamData): string {
  const c = COLORS[t.franchise];
  const order = (p: PlayerData) => (p.starter ? 0 : p.gameday ? 1 : 2);
  const ps = [...t.players].sort((a, b) => order(a) - order(b) || b.ovr - a.ovr);
  const avg = (l: PlayerData[]) => (l.length ? (l.reduce((n, p) => n + p.ovr, 0) / l.length).toFixed(1) : '-');
  const head = `<div class="rohead" style="border-color:${c.primary}"><img src="${crestDataUrl(c, 96)}" alt="${esc(c.abbr)}" /><div><div class="tname" style="color:${inkFor(c)}">${esc(t.franchise)}</div>` +
    `<div class="small">Formation ${esc(t.formation)} (Defender-Ranger-Attacker) · ${t.players.length} registered · starter Overall ${avg(ps.filter((p) => order(p) === 0))}</div></div></div>`;
  let last = -1;
  const rows = ps.map((p) => {
    const o = order(p);
    const sep = o !== last ? `<tr class="sep"><td colspan="8">${['Starters (11 field + Keeper + Archer)', 'Gameday bench', 'Not on the gameday 22'][o]}</td></tr>` : '';
    last = o;
    return sep + `<tr class="prow" data-pid="${esc(p.id)}" tabindex="0"><td>${p.jersey ?? ''}</td><td>${esc(p.name)}</td><td>${esc(p.pos)}</td><td>${esc(GROUP_LABEL[p.group] ?? p.group)}</td><td><b>${p.ovr}</b> <span class="small">(${p.ovrOpening})</span></td><td>${ftIn(p.heightIn)} · ${p.heightM.toFixed(2)} m</td><td>${Math.round(p.massKg)} kg</td><td>${esc(p.physique)}</td></tr>`;
  }).join('');
  return head + `<div class="tblwrap"><table class="stats roster"><tr><th>#</th><th>Name</th><th>Pos</th><th>Group</th><th>Overall (opening)</th><th>Height</th><th>Mass</th><th>Physique</th></tr>${rows}</table></div>`;
}

const bar = (label: string, v: number, col: string) =>
  `<div class="bar"><span class="bl">${esc(label)}</span><span class="bt"><i style="width:${Math.max(0, Math.min(100, v))}%;background:${col}"></i></span><span class="bv">${Math.round(v)}</span></div>`;

export function playerHtml(p: PlayerData, t: TeamData): string {
  const c = COLORS[t.franchise];
  const ink = inkFor(c);
  const sk = p.skills;
  const spec = SPEC_KEYS.filter((k) => sk[k] !== null && sk[k] !== undefined);
  return `<div class="pcard" style="border-color:${c.primary}">` +
    `<div class="rohead" style="border-color:${c.primary}"><img src="${crestDataUrl(c, 96)}" alt="${esc(c.abbr)}" /><div>` +
    `<div class="tname" style="color:${ink}">#${p.jersey ?? ''} ${esc(p.name)}</div>` +
    `<div class="small">${esc(POS_LABEL[p.pos] ?? p.pos)} (${esc(GROUP_LABEL[p.group] ?? p.group)}) · ${esc(t.franchise)} · ${p.starter ? 'Starter' : p.gameday ? 'Gameday bench' : 'Not on the gameday 22'}</div>` +
    `<div class="small">Age ${p.age} · ${p.yoe} yrs experience · Opening-day OVR ${p.ovrOpening} · ${esc(p.cognitiveArchetype)}</div></div>` +
    `<div class="ovr" style="background:${c.primary};color:${c.number}">${p.ovr}<span>OVR</span></div></div>` +
    `<div class="pcols"><div class="pcol"><h3>Morphology</h3><table class="morph">` +
    `<tr><td>Height</td><td>${ftIn(p.heightIn)} · ${p.heightM.toFixed(2)} m</td></tr>` +
    `<tr><td>Mass</td><td>${Math.round(p.massKg)} kg · ${Math.round(p.massLb)} lb</td></tr>` +
    `<tr><td>Arm span</td><td>${p.armSpanM.toFixed(2)} m</td></tr>` +
    `<tr><td>Standing reach</td><td>${p.reachM.toFixed(2)} m</td></tr>` +
    `<tr><td>Physique</td><td>${esc(p.physique)}</td></tr>` +
    `<tr><td>Ancestry tag</td><td>${esc(p.ancestry)}</td></tr></table>` +
    `<h3 class="canon">Physical ratings (canon)</h3>` + PHYS_KEYS.map((k) => bar(human(k), p.phys[k] ?? 0, '#ffcf3d')).join('') +
    `<h3 class="canon">Cognitive ratings (canon)</h3>` + COG_KEYS.map((k) => bar(human(k), sk[k] ?? 0, '#9be37a')).join('') + `</div>` +
    `<div class="pcol"><h3 class="canon">Technical ratings (canon ${esc(RATINGS_VERSION)})</h3>` +
    TECH_KEYS.map((k) => bar(human(k), sk[k] ?? 0, '#4dd2ff')).join('') +
    (spec.length ? `<h3 class="canon">Specialist ratings (canon)</h3>` + spec.map((k) => bar(human(k), sk[k] ?? 0, '#ff8a5c')).join('') : '') +
    `</div></div></div>`;
}

/** All players' canon ratings as a downloadable JSON document. */
export function ratingsExport() {
  const players = TEAMS.flatMap((t) => t.players.map((p) => ({ id: p.id, name: p.name, team: t.franchise, pos: p.pos, group: p.group, overall: p.ovr, ovrOpening: p.ovrOpening, phys: p.phys, skills: p.skills })));
  return { label: 'CANON ratings (roster workbook)', version: RATINGS_VERSION, sourceSha256: (rosters as { sourceSha256?: string }).sourceSha256, note: 'Ratings exactly as in the roster workbook; the arcade derives nothing. Overall = OVR 0.422.', count: players.length, players };
}
export function downloadRatingsExport() {
  const blob = new Blob([JSON.stringify(ratingsExport(), null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `super_beast_bowl_ratings_${RATINGS_VERSION.replace(/[^\w.-]/g, '_')}.json`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
