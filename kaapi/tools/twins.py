"""Panels that a model has twice, face and back in one plane: of two that face the same way one goes; a dark one amid sound paint takes the paint round it. usage: twins.py DIR name..."""
import numpy as np, json, sys
from PIL import Image
from scipy.spatial import cKDTree
D=sys.argv[1]+'/'
for n in sys.argv[2:]:
    V=np.fromfile(D+n+'.v',np.float32).reshape(-1,12); F=np.fromfile(D+n+'.f',np.uint32).reshape(-1,3); J=json.load(open(D+n+'.json')); T=[np.asarray(Image.open(f'{D}{n}_c{i}.png').convert('RGB')).astype(float) for i in range(J['pages'])]
    k=np.ones(len(F),bool)
    for p in J['parts']:
        if p['alpha']: k[p['f0']:p['f0']+p['nf']]=False
    P=V[F][:,:,:3].astype(float); c=P.mean(1); g=np.cross(P[:,1]-P[:,0],P[:,2]-P[:,0]); a=np.linalg.norm(g,axis=1)/2; g/=2*a[:,None]+1e-12; u=V[F][:,:,6:8]; um=u.mean(1); pg=((um[:,0]-16)//8).astype(int); uu=um[:,0]-16-8*pg; col=np.zeros(len(F))
    for i in range(J['pages']):
        m=pg==i; R=T[i].shape[0]; col[m]=T[i][(um[m,1]*R).astype(int).clip(0,R-1),(uu[m]*R).astype(int).clip(0,R-1)].mean(-1)
    ii=np.where(k&(a>1e-7))[0]; t=cKDTree(c[ii]); pr=t.query_pairs(2.5e-4,output_type='ndarray'); A,B=ii[pr[:,0]],ii[pr[:,1]]; same=np.abs(a[A]-a[B])<.05*np.maximum(a[A],a[B]); dot=(g[A]*g[B]).sum(1); s=same&(dot>.98); lose=np.unique(np.maximum(A[s],B[s])); tw=np.zeros(len(F),bool); q=same&(np.abs(dot)>.98); tw[A[q]]=tw[B[q]]=True
    F[lose]=F[lose][:,:1]; k[lose]=False
    ok=np.where(k&(a>1e-5))[0]; tr=cKDTree(c[ok]); hid=np.fromfile(D+n+'.hid',np.uint8); cand=np.where(k&(col<150)&(hid==0))[0]; m=0; ar=0
    _,near=tr.query(c[cand],k=400,distance_upper_bound=.22)
    for i,w in zip(cand,near):
        w=ok[w[w<len(ok)]]; w=w[((g[w]@g[i])>.80)&(w!=i)&~((np.abs(c[w]-c[i]).max(1)<3e-4))]
        if len(w)<4: continue
        br=w[col[w]>max(165,col[i]*1.35)]
        need=.45 if tw[i] else .72
        if a[br].sum()<need*a[w].sum(): continue
        b=br[0]; mu=u[b].mean(0); V=np.vstack([V,V[F[i]]]); V[-3:,6:8]=mu+(u[b]-mu)*.35; F[i]=[len(V)-3,len(V)-2,len(V)-1]; m+=1; ar+=a[i]
    V.astype(np.float32).tofile(D+n+'.v'); F.astype(np.uint32).tofile(D+n+'.f'); print(n,'twins',int(tw.sum()),'dropped',len(lose),'painted',m,'area %.3f'%ar)
