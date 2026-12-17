#!/usr/bin/env python3
"""TASK-166 round C: gather the items that at least two helpers judged 'app_incomplete' (a real route missing in the app)
into batch files for the fix helpers. Output: out-166/missing-G<n>.json (45 items each, grouped by item)."""
import json, os, collections, sys

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out-166')
PER = int(sys.argv[1]) if len(sys.argv) > 1 else 45
items = collections.OrderedDict()

def add(prefix, rounds, chunk_pat, letter):
    rows = {}
    for n in rounds:
        for r in json.load(open(os.path.join(OUT, chunk_pat % n))):
            rows[r['id']] = r
    ver = {}
    for h in ('codex', 'mistral', 'agy'):
        for n in rounds:
            f = os.path.join(OUT, prefix, '%s-%s%d-verdicts.json' % (h, letter, n))
            if os.path.exists(f):
                for v in json.load(open(f)):
                    ver.setdefault(v['id'], {})[h] = v
    for i, vs in ver.items():
        agree = [h for h, v in vs.items() if v['verdict'] == 'app_incomplete']
        if len(agree) < 2:
            continue
        r = rows[i]
        entry = items.setdefault(r['item'], {'item': r['item'], 'category': r.get('category'), 'wikiFacts': [], 'appToday': r.get('appToday') or [], 'whyMissing': []})
        wf = r.get('wikiFact')
        if wf:
            entry['wikiFacts'].append(str(wf)[:400])
        for f in (r.get('wikiFacts') or [])[:4]:
            entry['wikiFacts'].append('%s: %s' % (f.get('kind'), str(f.get('detail'))[:400]))
        for h in agree[:2]:
            entry['whyMissing'].append(vs[h]['reason'][:300])

add('roundA', range(1, 7), 'verify-chunk-%d.json', 'A')
add('roundB', range(1, 8), 'verifyB-chunk-%d.json', 'B')
# Enkaus parts, Karak/Latron Wraith parts: Enkaus is already fixed.
for gone in ('Enkaus Barrel', 'Enkaus Receiver', 'Enkaus Stock'):
    items.pop(gone, None)
routes = json.load(open(os.path.join(OUT, 'app-routes.json')))
by_name = {}
for path, v in routes.items():
    by_name.setdefault(v['name'], []).append({'path': path, 'category': v['category']})
for e in items.values():
    e['candidatePaths'] = by_name.get(e['item'], [])
    e['wikiFacts'] = list(dict.fromkeys(e['wikiFacts']))[:6]
    e['whyMissing'] = list(dict.fromkeys(e['whyMissing']))[:3]
rows = sorted(items.values(), key=lambda e: (str(e['category']), e['item']))
n = (len(rows) + PER - 1) // PER
for k in range(n):
    json.dump(rows[k * PER:(k + 1) * PER], open(os.path.join(OUT, 'missing-G%d.json' % (k + 1)), 'w'), indent=1)
    print('G%d' % (k + 1), len(rows[k * PER:(k + 1) * PER]))
print('items', len(rows), 'batches', n)
