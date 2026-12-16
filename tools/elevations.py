"""Looks up the height of every lift and piste end in data/osm-ski-raw.json (Open-Meteo elevation API)
and writes data/osm-ski-elev.json as {node_id: metres}. Run by the GitHub workflow."""
import json, time, urllib.request
d = json.load(open('data/osm-ski-raw.json'))['elements']
pts = {}
for e in d:
    if e['type'] != 'way' or not e.get('geometry'):
        continue
    t = e.get('tags', {})
    if 'aerialway' not in t and t.get('piste:type') != 'downhill':
        continue
    for i in {0, len(e['nodes']) - 1, len(e['nodes']) // 2}:
        g = e['geometry'][i]
        pts[e['nodes'][i]] = (round(g['lat'], 5), round(g['lon'], 5))
ids = list(pts)
out = {}
for k in range(0, len(ids), 100):
    chunk = ids[k:k + 100]
    url = 'https://api.open-meteo.com/v1/elevation?latitude=' + ','.join(str(pts[i][0]) for i in chunk) + '&longitude=' + ','.join(str(pts[i][1]) for i in chunk)
    for attempt in range(5):
        try:
            el = json.load(urllib.request.urlopen(url, timeout=60))['elevation']
            break
        except Exception as ex:
            print('retry', ex); time.sleep(10)
    else:
        raise SystemExit('elevation service failed')
    out.update({str(i): round(v) for i, v in zip(chunk, el)})
    time.sleep(1)
json.dump(out, open('data/osm-ski-elev.json', 'w'))
print(len(out), 'heights')
