"""Read a Radiance picture (.hdr): 32-bit colour, run-length coded."""
import numpy as np
def read(p):   # Radiance RGBE, run-length coded -> h, w, 3
    b = open(p, 'rb').read(); i = b.index(b'\n\n')+2; j = b.index(b'\n', i); h, w = [int(x) for x in b[i:j].split()[1::2]]; a = np.frombuffer(b, np.uint8); k = j+1; out = np.empty((h, 4, w), np.uint8)
    for y in range(h):
        assert a[k] == 2 and a[k+1] == 2; k += 4
        for c in range(4):
            x = 0; row = out[y, c]
            while x < w:
                n = int(a[k])
                if n > 128: row[x:x+n-128] = a[k+1]; x += n-128; k += 2
                else: row[x:x+n] = a[k+1:k+1+n]; x += n; k += n+1
    o = out.transpose(0, 2, 1); return o[..., :3].astype(np.float32)*np.exp2(o[..., 3].astype(np.float32)-136)[..., None]
