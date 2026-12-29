"""Every wheel gets a joint of its own axle: axles.py DIR name...
The garage marks front wheels 2 and rear wheels 3. On anything with more than one front wheel the two steer each about itself (4 right, 5 left),
and where there are two rear axles the hindmost turns about its own (6)."""
import sys, json, numpy as np
d = sys.argv[1]
for n in sys.argv[2:]:
    V = np.fromfile(f'{d}/{n}.v', np.float32).reshape(-1, 12); J = json.load(open(f'{d}/{n}.json')); j = J['joints']; k = V[:, 9]; mid = lambda q: ((q.min(0)+q.max(0))/2).tolist()
    while len(j) < 8: j.append([0, 0, 0])
    f = k == 2
    if f.any() and V[f, 0].max() > .4 and not any(j[2]):
        for part, side in ((4, f & (V[:, 0] > 0)), (5, f & (V[:, 0] <= 0))): c = mid(V[side, :3]); V[side, 9] = part; j[part+1] = c
    r = k == 3; z = np.sort(np.unique(np.round(V[r, 2], 2))); gap = np.diff(z)
    if r.any() and len(gap) and gap.max() > .08 or n == 'lorry':
        cut = (z[gap.argmax()]+z[gap.argmax()+1])/2 if gap.max() > .08 else (z[0]+z[-1])/2; back = r & (V[:, 2] < cut); V[back, 9] = 6; j[7] = [0]+mid(V[back, :3])[1:]; j[3] = [0]+mid(V[r & ~back, :3])[1:]
    V.astype(np.float32).tofile(f'{d}/{n}.v'); json.dump(J, open(f'{d}/{n}.json', 'w')); print(n, {int(p): np.round(mid(V[V[:, 9] == p, :3]), 2).tolist() for p in np.unique(V[:, 9]) if p}, [np.round(x, 2).tolist() for x in j])
