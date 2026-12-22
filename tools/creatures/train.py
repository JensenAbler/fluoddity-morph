#!/usr/bin/env python3
"""Fit the behavior predictor and the creature judge.

    python3 tools/creatures/train.py <folder from makeCreatures.mjs> [--write]

Prints how each does on creatures it has not seen, and with --write saves
src/creatures/predictorWeights.js and src/creatures/judgeWeights.js.
Needs numpy, scipy and scikit-learn.
"""
import base64, json, os, sys
import numpy as np
from scipy.stats import spearmanr
from sklearn.metrics import roc_auc_score
from sklearn.neural_network import MLPRegressor

FEATURES, TRAITS, GAIT = 144, 20, 12
NAMES = ('still stillest stop speed straight herd flow grain clump mass strand churn roam wander pulse fade shift color shimmer signal').split()
folder = sys.argv[1]
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')


def load(name):
    d = np.fromfile(f'{folder}/{name}.f32', np.float32).reshape(-1, FEATURES + TRAITS).astype(float)
    return d[:, :FEATURES], d[:, FEATURES:]


kids, kid_traits = load('children')
lib, lib_traits = load('library')
seen, seen_traits = load('rated')
parent = np.loadtxt(f'{folder}/parents.txt', dtype=int)[:len(kids)]
ok = np.isfinite(kid_traits).all(1)
kids, kid_traits, parent = kids[ok], kid_traits[ok], parent[ok]

# Units. Traits are measured against the library, fingerprints against everything.
mean, spread = lib_traits.mean(0), lib_traits.std(0)
every = np.vstack([kids, lib])
center, width = every.mean(0), every.std(0) + 0.05
normal = lambda f: np.clip((f - center) / width, -5, 5)
units = lambda t: np.clip((t - mean) / spread, -3, 3)

# The gait: where fingerprints differ most.
x = normal(every)
_, s, v = np.linalg.svd(x - x.mean(0), full_matrices=False)
axes, scale = v[:GAIT], s[:GAIT] / np.sqrt(len(x))
gait = lambda f: np.clip(normal(f) @ axes.T / scale, -3, 3)


def net(x, y, seed):
    return MLPRegressor(hidden_layer_sizes=(128, 64), alpha=0.1, learning_rate_init=2e-3, batch_size=64, max_iter=400, early_stopping=True,
                        validation_fraction=0.1, n_iter_no_change=20, random_state=seed).fit(x, y)


def pack(m):
    """One signed byte a weight, with a scale for every output."""
    out = []
    for w, b in zip(m.coefs_, m.intercepts_):
        size = np.abs(w).max(0) / 127 + 1e-12
        q = np.round(w / size).astype(np.int8)
        out.append({'w': base64.b64encode(q.T.tobytes()).decode(), 'scale': [float('%.5g' % a) for a in size], 'bias': [float('%.5g' % a) for a in b]})
    return out


def unpack_run(layers, x):
    for i, l in enumerate(layers):
        q = np.frombuffer(base64.b64decode(l['w']), np.int8).reshape(len(l['scale']), -1)
        x = x @ (q * np.array(l['scale'])[:, None]).T + l['bias']
        if i < len(layers) - 1:
            x = np.maximum(x, 0)
    return x


# --- the predictor, on children of parents it has never seen -----------------
SEEDS = 3
names = np.unique(parent)
np.random.default_rng(1).shuffle(names)
away = np.isin(parent, names[:len(names) // 7])
fx, fy = normal(kids), units(kid_traits)
nets = [net(fx[~away], fy[~away], i) for i in range(SEEDS)]
guess = np.mean([unpack_run(pack(m), fx[away]) for m in nets], 0)
r2 = 1 - ((guess - fy[away]) ** 2).mean(0) / fy[away].var(0)
print(f'predictor: {(~away).sum()} children to learn from, {away.sum()} of unseen parents to test')
print('  share of the variation explained: %.2f on average' % r2.mean())
print('  ' + '  '.join('%s %.2f' % (n, v) for n, v in zip(NAMES, r2)))
rest = kid_traits[away][:, 0] > 0.4
print('  tells mostly-still children from moving ones: AUC %.2f' % roc_auc_score(rest, guess[:, 0]))
alone = seen_traits, np.mean([unpack_run(pack(m), normal(seen)) for m in nets], 0)
r2s = 1 - ((alone[1] - units(alone[0])) ** 2).mean(0) / units(alone[0]).var(0)
print('  on the 130 rated creatures: %.2f' % r2s.mean())

# --- the judge, on families it has never seen ---------------------------------
info = json.load(open(f'{folder}/rated.json'))
y = np.array([r['y'] for r in info])
line = np.array([r['line'].split(' · ')[0].split(':')[0] for r in info])
z = np.hstack([units(seen_traits), gait(seen)])
NOISE, PRIOR = 0.45, 0.45 / 40


def judge(z, y):
    x = np.hstack([np.ones((len(z), 1)), z])
    p = np.diag([1.0] + [1 / PRIOR] * z.shape[1])
    cov = np.linalg.inv(x.T @ x / NOISE + p)
    return cov @ x.T @ y / NOISE, cov


p = np.zeros(len(y))
for k in np.unique(line):
    m, _ = judge(z[line != k], y[line != k])
    p[line == k] = m[0] + z[line == k] @ m[1:]
sure = np.abs(y) > 0.35
order = np.argsort(-p)
third = len(y) // 3
print(f'judge: {len(y)} ratings, {len(np.unique(line))} families, each judged by a model that never saw its family')
print('  liked from disliked: AUC %.2f, rank correlation %.2f' % (roc_auc_score(y[sure] > 0, p[sure]), spearmanr(p, y)[0]))
print('  he liked %.0f%% of its top third, %.0f%% of its bottom third, %.0f%% of all' % tuple(100 * np.mean(a > 0.35) for a in (y[order[:third]], y[order[-third:]], y)))

if '--write' in sys.argv:
    # The creatures the judge compares newborns with should be known by heart.
    known = np.vstack([lib, seen]), np.vstack([lib_traits, seen_traits])
    fx, fy = np.vstack([fx] + 4 * [normal(known[0])]), np.vstack([fy] + 4 * [units(known[1])])
    final = [net(fx, fy, i) for i in range(SEEDS)]
    r = lambda a, d=5: [float(f'%.{d}g' % v) for v in np.ravel(a)]
    out = {'mean': r(mean), 'spread': r(spread), 'center': r(center), 'width': r(width),
           'gait': [{'axis': r(a, 4), 'scale': float('%.5g' % c)} for a, c in zip(axes, scale)], 'nets': [pack(m) for m in final]}
    head = '// Written by tools/creatures/train.py. Do not edit by hand.\n'
    open(f'{root}/src/creatures/predictorWeights.js', 'w').write(f'{head}// Learned from {len(kids)} children.\nexport default {json.dumps(out, separators=(",", ":"))};\n')
    m, c = judge(z, y)
    low = c[np.tril_indices(len(c))]
    out = {'mean': r(m, 4), 'cov': r(low, 4), 'noise': NOISE}
    open(f'{root}/src/creatures/judgeWeights.js', 'w').write(f'{head}// Learned from {len(y)} ratings.\nexport default {json.dumps(out, separators=(",", ":"))};\n')
    off = np.mean([unpack_run(pack(m), normal(known[0])) for m in final], 0) - units(known[1])
    print('written. The library and the rated creatures are now forecast to within %.2f, in the units of `distance`' % np.median(np.sqrt((off ** 2).sum(1) / 64)))
