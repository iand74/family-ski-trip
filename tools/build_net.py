"""Builds data/ski-net.json, the lift and piste network the app's route finder uses,
from OpenStreetMap data (data/osm-ski-raw.json) and heights (data/osm-ski-elev.json).

Edges: pistes go downhill (checked against heights), lifts go up, short walks join
lift stations and piste ends that are close together. Gondolas can also be ridden down."""
import json, math, collections

RAW = json.load(open('data/osm-ski-raw.json'))['elements']
ELE = {int(k): v for k, v in json.load(open('data/osm-ski-elev.json')).items()}
LIFTS = {'chair_lift', 'gondola', 'cable_car', 'mixed_lift', 'platter', 'drag_lift', 't-bar', 'j-bar', 'rope_tow', 'magic_carpet'}
DIFF = ['novice', 'easy', 'intermediate', 'advanced', 'expert', 'freeride']
SPEED = {0: 6.0, 1: 7.0, 2: 8.0, 3: 6.5, 4: 5.5, 5: 4.5, 6: 6.0}   # m/s average while skiing
LIFT_SPEED = {'gondola': 5.0, 'cable_car': 8.0, 'chair_lift': 4.0, 'mixed_lift': 4.5}


def dist(a, b):
    return math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * math.cos(math.radians(a[0])))


coord = {}
ways = []   # (kind, name, diff_or_type, [node ids], tags)
for e in RAW:
    if e['type'] != 'way' or not e.get('geometry'):
        continue
    t = e.get('tags', {})
    for nid, g in zip(e['nodes'], e['geometry']):
        coord[nid] = (g['lat'], g['lon'])
    nodes = list(e['nodes'])
    if t.get('aerialway') in LIFTS:
        a, b = ELE.get(nodes[0]), ELE.get(nodes[-1])
        if a is not None and b is not None and b < a - 10:
            nodes.reverse()
        ways.append(('lift', t.get('name', ''), t['aerialway'], nodes, t))
    elif t.get('piste:type') == 'downhill':
        if nodes[0] == nodes[-1] or t.get('area') == 'yes':
            continue   # piste areas have no direction
        d = DIFF.index(t['piste:difficulty']) if t.get('piste:difficulty') in DIFF else 6
        a, b = ELE.get(nodes[0]), ELE.get(nodes[-1])
        flat = False
        if a is not None and b is not None:
            if b > a + 15:
                nodes.reverse()
            elif abs(b - a) <= 15:
                flat = True
        ways.append(('piste', t.get('piste:name') or t.get('name', ''), d, nodes, {'flat': flat}))

# nodes kept in the app: way ends and nodes shared by several ways
use = collections.Counter()
for w in ways:
    for n in set(w[3]):
        use[n] += 1
key = set(n for n, c in use.items() if c > 1)
for w in ways:
    key.add(w[3][0]); key.add(w[3][-1])

edges = []   # [a, b, kind, name, diff/type, length m, seconds, [ids along]]
for kind, name, d, nodes, t in ways:
    if kind == 'lift':
        L = sum(dist(coord[x], coord[y]) for x, y in zip(nodes, nodes[1:]))
        dur = t.get('aerialway:duration')
        try:
            sec = float(dur) * 60
        except (TypeError, ValueError):
            sec = L / LIFT_SPEED.get(d, 3.0)
        wait = 120 if d in ('gondola', 'cable_car', 'chair_lift', 'mixed_lift') else 90
        edges.append([nodes[0], nodes[-1], 'lift', name, d, L, sec + wait, [nodes[0], nodes[-1]]])
        if d in ('gondola', 'cable_car'):
            edges.append([nodes[-1], nodes[0], 'down', name, d, L, sec + wait + 120, [nodes[-1], nodes[0]]])
        continue
    seg = [nodes[0]]
    for n in nodes[1:]:
        seg.append(n)
        if n in key:
            L = sum(dist(coord[x], coord[y]) for x, y in zip(seg, seg[1:]))
            edges.append([seg[0], n, 'piste', name, d, L, L / SPEED[d], seg[:]])
            if t['flat'] and d == 6:   # flat unnamed links can be used both ways
                edges.append([n, seg[0], 'piste', name, d, L, L / 2.5, seg[::-1]])
            seg = [n]

# short walks/glides to join lifts and pistes that don't share a node
out_deg = collections.Counter(e[0] for e in edges)
in_deg = collections.Counter(e[1] for e in edges)
piste_set = set()
for e in edges:
    if e[2] == 'piste':
        piste_set.add(e[0]); piste_set.add(e[1])
lift_ends = [(e[0], e[1], e[3]) for e in edges if e[2] == 'lift']
grid = collections.defaultdict(list)
for n in piste_set | {x for a, b, _ in lift_ends for x in (a, b)}:
    c = coord[n]; grid[(round(c[0] * 500), round(c[1] * 350))].append(n)


def near(n, r):
    c = coord[n]; gx, gy = round(c[0] * 500), round(c[1] * 350)
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for m in grid[(gx + dx, gy + dy)]:
                if m != n:
                    dd = dist(c, coord[m])
                    if dd <= r:
                        yield m, dd


walks = set()
def walk(a, b, dd):
    if (a, b) in walks or a == b:
        return
    ea, eb = ELE.get(a), ELE.get(b)
    climb = max(0, (eb - ea)) if ea is not None and eb is not None else 0
    if climb > 25:
        return
    walks.add((a, b))
    edges.append([a, b, 'walk', '', 0, dd, 20 + dd / 1.2 + climb * 6, [a, b]])

for bottom, top, _ in lift_ends:
    for m, dd in near(top, 90):        # off the top of a lift onto the pistes / next lift
        walk(top, m, dd)
    for m, dd in near(bottom, 90):     # from the pistes / other lifts into the lift queue
        walk(m, bottom, dd)
for n in piste_set:
    if out_deg[n] == 0:                # piste ends with nowhere to go: join what's close
        for m, dd in near(n, 45):
            walk(n, m, dd)
    if in_deg[n] == 0:                 # piste starts nothing leads into
        for m, dd in near(n, 45):
            walk(m, n, dd)

# keep only the part of the network joined to La Rosière (drops the Les Arcs lifts at the edge of the area)
adj = collections.defaultdict(set)
for e in edges:
    adj[e[0]].add(e[1]); adj[e[1]].add(e[0])
start = next(e[0] for e in edges if e[2] == 'lift' and e[3] == 'Roches Noires')
seen = {start}; st = [start]
while st:
    for m in adj[st.pop()]:
        if m not in seen:
            seen.add(m); st.append(m)
edges = [e for e in edges if e[0] in seen and e[1] in seen]


def lift_end(name, end):
    for e in edges:
        if e[2] == 'lift' and e[3] == name:
            return e[0] if end == 'bottom' else e[1]
    raise SystemExit('no lift ' + name)


DEST = [
    ['italy', 'Italy: La Thuile village', lift_end('DMC Les Suches', 'bottom')],
    ['eucherts', 'Les Eucherts', lift_end('Eucherts', 'bottom')],
    ['rochesnoires', 'Roches Noires lift (La Rosière centre)', lift_end('Roches Noires', 'bottom')],
    ['park', 'Snow park (Family Park, Poletta lift)', lift_end('Poletta 2', 'bottom')],
]

# compact output
ids = sorted({x for e in edges for x in (e[0], e[1])})
idx = {n: i for i, n in enumerate(ids)}
names = sorted({e[3] for e in edges})
nidx = {n: i for i, n in enumerate(names)}
KIND = {'piste': 0, 'lift': 1, 'walk': 2, 'down': 3}
TYPES = sorted({e[4] for e in edges if e[2] in ('lift', 'down')})


def enc(nums):
    out = []
    for v in nums:
        v = ~(v << 1) if v < 0 else v << 1
        while v >= 32:
            out.append(chr((32 | (v & 31)) + 63)); v >>= 5
        out.append(chr(v + 63))
    return ''.join(out)


def poly(seq):
    pa = pb = 0; nums = []
    for n in seq:
        a, b = round(coord[n][0] * 1e5), round(coord[n][1] * 1e5)
        nums += [a - pa, b - pb]; pa, pb = a, b
    return enc(nums)


net = {
    'v': 1,
    'src': 'OpenStreetMap contributors (ODbL), heights Open-Meteo',
    'nodes': [[round(coord[n][0], 5), round(coord[n][1], 5), ELE.get(n)] for n in ids],
    'names': names,
    'types': TYPES,
    'edges': [[idx[e[0]], idx[e[1]], KIND[e[2]], nidx[e[3]], (TYPES.index(e[4]) if e[2] in ('lift', 'down') else e[4]),
               round(e[5]), round(e[6]), poly(e[7]) if len(e[7]) > 2 else ''] for e in edges],
    'dest': [[k, label, idx[n]] for k, label, n in DEST],
}
json.dump(net, open('data/ski-net.json', 'w'), separators=(',', ':'), ensure_ascii=False)
print(len(net['nodes']), 'nodes', len(net['edges']), 'edges', len(json.dumps(net, separators=(',', ':'))) // 1024, 'KB')
