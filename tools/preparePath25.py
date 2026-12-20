"""Extract private training windows from a reviewed session.

python3 -B tools/preparePath25.py SESSION DAILY.jsonl > private.json
The sequence numbers below are specific to the Dec 20 Path 24 review.
No note text, preset names or device identifiers are exported.
"""
import json
import math
import statistics
import sys

from decode_motion import records

HALTS = {41,61,76,91,119,149,180,288,293,312,333,388,419,448,458,464,515,
         558,597,679,694,863,881}
NOISE = {246,259,403,409,487}
LIKES = {51,169,217,231,271,280,307,319,326,350,359,368,381,508,529,575,
         585,591,609,619,630,645,652,661,671,724,732,743,754,765,774,781,
         793,817,831,843,859}
# 802 is a change to boundary handling. 91 is about repeated halts.
# 149 is short, 487 mixed, 831 approved despite some reversal.
WEIGHT = {91:.45,149:.4,319:.75,487:.6,831:.7}


def distance(x, y, n, wrap):
    d = x-y
    return d-n*round(d/n) if wrap else d


def measure(a, b, canvas, previous):
    dt = b['tick'] - a['tick']
    wrap = a['current']['boundaryConditions'] == b['current']['boundaryConditions'] == 1
    bodies = b['bodies']
    moves = {}
    still = stops = starts = reverse = overlaps = 0
    separation, aligned = [], []
    for k, (p, q) in enumerate(zip(a['bodies'], bodies)):
        if not p or not q:
            continue
        dx, dy = (distance(q[j], p[j], n, wrap)/dt for j,n in enumerate(canvas))
        speed = math.hypot(dx, dy)
        if speed > 30:  # likely an edge reset
            continue
        moves[k] = dx, dy, speed
        still += speed < 1/14
        if k in previous:
            x,y,old = previous[k]
            stops += old > 2/14 and speed < 1/14
            starts += speed > 2/14 and old < 1/14
            reverse += min(old, speed)>1/14 and x*dx+y*dy < -.5*old*speed
            overlaps += 1
        # Weak auxiliary target: sparse, locally uncorrelated trails.
        near = [(math.hypot(*(distance(q[j], other[j], n, wrap)
                  for j,n in enumerate(canvas))),other) for i,other in enumerate(bodies)
                if i != k and other]
        if near:
            dist, nb = min(near)
            separation.append(dist/math.sqrt(canvas[0]*canvas[1]/len(bodies)))
            u,v = q[4:6], nb[4:6]
            aligned.append((u[0]*v[0]+u[1]*v[1]) / (1e-10+math.hypot(*u)*math.hypot(*v)))
    if len(moves) < 16 or not separation:
        return {}, None
    noise = min(1,statistics.median(separation)*2.2)*(1-max(0,statistics.mean(aligned)))
    return moves, [still/len(moves), *[x/overlaps if overlaps else None for x in
                                      (stops,starts,reverse)], noise]


def windows(sid, paths):
    result = []
    for mark, trace in records(paths):
        seq = mark['seq']
        if mark['sid'] != sid or seq not in HALTS | NOISE | LIKES:
            continue
        assert mark['evolve']['planner']=='path24'
        frames = trace['frames']
        previous, rows = {}, []
        for a,b in zip(frames,frames[1:]):
            if not 6 <= b['tick']-a['tick'] <= 24:
                previous = {}
                continue
            previous,y = measure(a,b,trace['canvas'],previous)
            if y:
                rows.append([a['current'],b['current'],y])
        if rows:
            result.append(dict(seq=seq, legs=sorted(set(f['leg'] for f in frames)),
                               halt=int(seq in HALTS), noise=int(seq in NOISE),
                               weight=WEIGHT.get(seq,1.), rows=rows))
    assert sorted(x['seq'] for x in result)==sorted(HALTS|NOISE|LIKES)
    return sorted(result,key=lambda x:x['seq'])


if __name__=='__main__':
    print(json.dumps(windows(sys.argv[1],sys.argv[2:]),allow_nan=False))
