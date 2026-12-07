#!/usr/bin/env python3
"""npm run build:roster  -> data/rosters.json  (validated; fails loudly).

Source: NBL_2026-27_Opening_Night_Rosters_ratings-0.4_overall-trials_keepers-10ft.xlsx
        (beastball_simulator, branch claude/hp002-audit, audit/rosters/). Default path
        .scratch/roster_k10.xlsx, or pass a path / set ROSTER_XLSX.
        The file must have sha256 EXPECTED_SHA (the simulator's K10_BOOK_SHA); pass --allow-other-sha
        to build from a different workbook on purpose.

Canon fields are copied verbatim: Overall (= interim "OVR 0.422", owner 24 Nov), Opening-day OVR, the nine
physical ratings, the ratings-0.4 technical and cognitive ratings, heights, masses, arm spans, standing reach
(Keepers normalised around 10 ft, owner ruling 5 Dec). Nothing is regenerated or adjusted here.

Gameday selection follows the simulator (native/nbl_roster.py:31-67 @ 78e5742): per franchise the top 2 KPR,
2 ARC and 18 field players by OVR 0.422 (ties keep sheet order). Starters: the top 11 field, top KPR, top ARC.

Formation (owner, 7 Dec 2026): the count of Defender-Ranger-Attacker among the 11 field starters, using the
position groups below (PROVISIONAL: the simulator's POSITION_GROUPS, native/rulebook/fatigue_rotation.py:30-34;
positions are being recalibrated, so this table is the single place to change).
`jersey` is an ARCADE PLACEHOLDER (the workbook has none).
"""
import sys, os, json, hashlib
import openpyxl

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXPECTED_SHA = '6b68219a33627e9bf9944b99d2d73b29f9826cac7f4b2104fa39a4fdc5e46ed5'
POSITION_GROUPS = {  # PROVISIONAL, see docstring
    'D': ('TRP', 'GRD'),
    'R': ('PFD', 'HNT', 'TRK', 'SEN'),
    'A': ('PDR', 'STR', 'SCT'),
}
GROUP_OF = {pos: g for g, members in POSITION_GROUPS.items() for pos in members}

PHYS = [('speed', 'Speed'), ('strength', 'Strength'), ('jumping', 'Jumping'), ('acceleration', 'Acceleration'),
        ('agility', 'Agility'), ('balance', 'Balance'), ('throwPower', 'Throw Power'), ('stamina', 'Stamina'),
        ('durability', 'Durability')]
SKILLS = [('vision', 'Vision'), ('awareness', 'Awareness'), ('clarity', 'Clarity'), ('focus', 'Focus'),
          ('reaction', 'Reaction'), ('instinct', 'Instinct'), ('anticipation', 'Anticipation'),
          ('playmaking', 'Playmaking'), ('defending', 'Defending'), ('zoneCoverage', 'Zone Coverage'),
          ('inAirBallPursuit', 'In Air Ball Pursuit'), ('liveBallPursuit', 'Live Ball Pursuit'),
          ('passing', 'Passing'), ('finishing', 'Finishing'), ('evasion', 'Evasion'), ('takedown', 'Takedown'),
          ('reflex', 'Reflex'), ('tackling', 'Tackling'), ('blocking', 'Blocking'), ('ballHandling', 'Ball Handling'),
          ('throwAccuracy', 'Throw Accuracy'), ('touch', 'Touch'), ('catching', 'Catching'), ('juke', 'Juke'),
          ('spin', 'Spin'), ('hurdle', 'Hurdle'), ('stiffArm', 'Stiff Arm'), ('truck', 'Truck'),
          ('goalkeeping', 'Goalkeeping'), ('disruption', 'Disruption'), ('archeryAccuracy', 'Archery Accuracy')]
SPECIALIST = {'goalkeeping': 'KPR', 'disruption': 'ARC', 'archeryAccuracy': 'ARC'}
OVR_TRIALS = ['OVR 0.411', 'OVR 0.412', 'OVR 0.413', 'OVR 0.421', 'OVR 0.422', 'OVR 0.423']


def die(msg):
    print('ROSTER BUILD FAILED: ' + msg, file=sys.stderr)
    sys.exit(1)


args = [a for a in sys.argv[1:] if not a.startswith('--')]
allow_other = '--allow-other-sha' in sys.argv
src = args[0] if args else os.environ.get('ROSTER_XLSX', os.path.join(ROOT, '.scratch', 'roster_k10.xlsx'))
if not os.path.exists(src):
    die('workbook not found at %s (get it with: git show origin/claude/hp002-audit:audit/rosters/'
        'NBL_2026-27_Opening_Night_Rosters_ratings-0.4_overall-trials_keepers-10ft.xlsx > .scratch/roster_k10.xlsx)' % src)
sha = hashlib.sha256(open(src, 'rb').read()).hexdigest()
if sha != EXPECTED_SHA and not allow_other:
    die('workbook sha256 %s does not match the expected %s (pass --allow-other-sha to override)' % (sha, EXPECTED_SHA))

wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
rows = list(wb['All 712 Players'].iter_rows(values_only=True))
hdr = list(rows[0])
need = ['Franchise', 'Player ID', 'Player', 'Position', 'Age', 'YOE', 'Opening-day OVR', 'Opening-night role', 'Formation',
        'Ancestry', 'Ancestry class', 'Height source tribe', 'Physique', 'Height (in)', 'Height (m)', 'Mass (lb)', 'Mass (kg)',
        'Arm span (in)', 'Arm span (m)', 'Standing reach (in)', 'Standing reach (m)', 'Primary attributes',
        'Secondary attributes', 'Secondary slot shortfall', 'Cognitive archetype', 'Talent level T', 'Ratings version',
        *[label + ' (rating)' for _, label in PHYS], *[label + ' (rating)' for _, label in SKILLS], *OVR_TRIALS]
missing = [c for c in need if c not in hdr]
if missing:
    die('missing columns: ' + ', '.join(missing))

errors = []
teams, ids = {}, set()
for line_no, r in enumerate(rows[1:], start=2):
    if not r[0]:
        continue
    d = dict(zip(hdr, r))
    pid = d['Player ID']
    where = '%s (row %d)' % (pid, line_no)
    if pid in ids:
        errors.append('duplicate id ' + str(pid))
    ids.add(pid)
    pos = d['Position']
    if pos not in GROUP_OF and pos not in ('KPR', 'ARC'):
        errors.append('%s: unknown position %r' % (where, pos))
    phys = {}
    for key, label in PHYS:
        v = d[label + ' (rating)']
        if not isinstance(v, int) or isinstance(v, bool) or not 65 <= v <= 100:
            errors.append('%s %s: physical rating must be an integer 65-100, got %r' % (where, label, v))
        phys[key] = v
    skills = {}
    for key, label in SKILLS:
        v = d[label + ' (rating)']
        role_only = SPECIALIST.get(key)
        if role_only and pos != role_only:
            if v not in (None, ''):
                errors.append('%s %s: specialist rating present for a %s' % (where, label, pos))
            skills[key] = None
            continue
        if not isinstance(v, int) or isinstance(v, bool) or not 0 <= v <= 100:
            errors.append('%s %s: rating must be an integer 0-100, got %r' % (where, label, v))
        skills[key] = v
    for col in ('Height (m)', 'Height (in)', 'Mass (kg)', 'Mass (lb)', 'Arm span (m)', 'Arm span (in)', 'Standing reach (m)', 'Standing reach (in)'):
        if not isinstance(d[col], (int, float)) or isinstance(d[col], bool) or d[col] <= 0:
            errors.append('%s missing or non-positive %s: %r' % (where, col, d[col]))
    for col in ('Opening-day OVR', *OVR_TRIALS):
        if not isinstance(d[col], int) or isinstance(d[col], bool):
            errors.append('%s %s not an integer: %r' % (where, col, d[col]))
    if d['Ratings version'] != 'ratings-0.4':
        errors.append('%s ratings version %r (expected ratings-0.4)' % (where, d['Ratings version']))
    teams.setdefault(d['Franchise'], []).append({
        'id': pid, 'name': d['Player'], 'pos': pos, 'group': GROUP_OF.get(pos, pos), 'age': d['Age'], 'yoe': d['YOE'],
        'ovr': d['OVR 0.422'], 'ovrOpening': d['Opening-day OVR'],
        'ovrTrials': {k.replace('OVR ', ''): d[k] for k in OVR_TRIALS},
        'role': d['Opening-night role'], 'formationWorkbook': d['Formation'],
        'ancestry': d['Ancestry'], 'ancestryClass': d['Ancestry class'], 'heightTribe': d['Height source tribe'],
        'physique': d['Physique'], 'heightIn': d['Height (in)'], 'heightM': d['Height (m)'],
        'massLb': d['Mass (lb)'], 'massKg': d['Mass (kg)'], 'armSpanIn': d['Arm span (in)'], 'armSpanM': d['Arm span (m)'],
        'reachIn': d['Standing reach (in)'], 'reachM': d['Standing reach (m)'],
        'phys': phys, 'skills': skills, 'cognitiveArchetype': d['Cognitive archetype'], 'talentT': d['Talent level T'],
        'primary': d['Primary attributes'], 'secondary': d['Secondary attributes'], 'shortfall': d['Secondary slot shortfall'],
        '_row': line_no})

if len(ids) != 712:
    errors.append('expected 712 unique player ids, got %d' % len(ids))
if len(teams) != 26:
    errors.append('expected 26 franchises, got %d' % len(teams))

out, rejected = [], []
for fr, players in teams.items():
    def top(filt, n):
        pool = [p for p in players if filt(p)]
        pool.sort(key=lambda p: (-p['ovr'], p['_row']))  # ties keep sheet order
        return pool[:n], len(pool)
    kpr, nk = top(lambda p: p['pos'] == 'KPR', 2)
    arc, na = top(lambda p: p['pos'] == 'ARC', 2)
    fld, nf = top(lambda p: p['pos'] not in ('KPR', 'ARC'), 18)
    if nk < 2 or na < 2 or nf < 18:
        rejected.append('%s: %d KPR, %d ARC, %d field (need >= 2, 2, 18)' % (fr, nk, na, nf))
        continue
    starters = fld[:11] + kpr[:1] + arc[:1]
    counts = {g: sum(p['group'] == g for p in fld[:11]) for g in 'DRA'}
    formation = '%d-%d-%d' % (counts['D'], counts['R'], counts['A'])
    used = set()
    for p in sorted(players, key=lambda p: p['id']):
        j = int(hashlib.md5(p['id'].encode()).hexdigest(), 16) % 99 + 1
        while j in used:
            j = j % 99 + 1
        used.add(j)
        p['jersey'] = j
    gameday = [p['id'] for p in kpr + arc + fld]
    for p in players:
        p['gameday'] = p['id'] in gameday
        p['starter'] = any(p is s for s in starters)
        del p['_row']
    out.append({'franchise': fr, 'formation': formation, 'formationCounts': counts, 'registered': len(players),
                'gameday': gameday, 'starters': [p['id'] for p in starters], 'players': players})
if rejected:
    errors.append('rosters rejected:\n    ' + '\n    '.join(rejected))
if errors:
    die('%d validation errors:\n  ' % len(errors) + '\n  '.join(errors[:60]))

out.sort(key=lambda t: t['franchise'])
json.dump({'_source': os.path.basename(src) + ' (sheet "All 712 Players")', 'sourceSha256': sha,
           '_note': 'Canon fields verbatim (ratings-0.4; Overall = OVR 0.422). Gameday 22 and starters selected as in the '
                    'simulator (top by OVR 0.422). formation = Defender-Ranger-Attacker count of the 11 field starters. '
                    'jersey = ARCADE PLACEHOLDER.',
           'version': 'roster-k10/ratings-0.4', 'positionGroups': POSITION_GROUPS, 'teams': out},
          open(os.path.join(ROOT, 'data', 'rosters.json'), 'w', encoding='utf-8'), ensure_ascii=False)
allp = [p for t in out for p in t['players']]
kp = [p for p in allp if p['pos'] == 'KPR']
print('roster OK: sha256 %s; 26 franchises, %d players, %d unique ids; ratings validated; Keepers %.3f-%.3f m'
      % (sha[:12], len(allp), len(ids), min(p['heightM'] for p in kp), max(p['heightM'] for p in kp)))
print('formations:', ', '.join('%s %s' % (t['franchise'], t['formation']) for t in out))
