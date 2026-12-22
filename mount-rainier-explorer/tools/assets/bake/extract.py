import os
HERE=os.path.dirname(os.path.abspath(__file__)); WORK=os.path.join(HERE,'..','..','.cache','bake')
import sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from boughs import *
OUT=WORK
sel=[]
def run(asset,res,idx,trunkR,want,tag):
    g,o=load(asset,res); name,T,_,_,pr=o[idx]
    bk=[k for k in pr if k.endswith('bark') or k.endswith('branches')][0]; tk=[k for k in pr if 'twig' in k][0]
    B=pr[bk]; W=pr[tk]
    k,l=comps(B['P'],B['I']); 
    P=B['P']; rad=np.hypot(P[:,0],P[:,2]); n=np.bincount(l)
    rmin=np.full(k,9e9); np.minimum.at(rmin,l,rad); rmax=np.zeros(k); np.maximum.at(rmax,l,rad)
    prim=np.where((rmin<trunkR)&(n<600)&(rmax>0.35))[0]
    print(name,'primary',len(prim),'of',k)
    # chain other tubes to the nearest already assigned tube
    own=np.full(k,-1); own[prim]=prim
    for it in range(4):
        a=own[l]>=0
        if a.all(): break
        t=cKDTree(P[a]); d,j=t.query(P[~a]); best={}
        lo=l[~a]; ow=own[l[a]][j]
        order=np.argsort(d)
        for q in order:
            c=lo[q]
            if c not in best and d[q]<0.12: best[c]=ow[q]
        if not best: break
        for c,v in best.items(): own[c]=v
    ok=own[l]>=0
    # twigs: components assigned by their closest vertex to a tube
    kt,lt=comps(W['P'],W['I']); print(' twig comps',kt)
    t=cKDTree(P[ok]); d,j=t.query(W['P'],workers=-1); ow=own[l[ok]][j]
    order=np.lexsort((d,lt)); first=np.r_[True,lt[order][1:]!=lt[order][:-1]]; co=np.empty(kt,int); co[lt[order][first]]=ow[order][first]
    tri_o=co[lt[W['I'][:,0]]]; btri=own[l[B['I'][:,0]]]
    cnt=np.bincount(tri_o,minlength=k)
    info=[]
    for b in prim:
        v=P[l==b]; r=np.hypot(v[:,0],v[:,2]); a=v[r.argmin()]; e=v[r.argmax()]; L=r.max()-r.min(); info.append((b,a[1],L,cnt[b],cnt[b]/max(L,.1)**2))
    H=P[:,1].max()
    for lo,hi,num in want:
        c=[x for x in info if lo<=x[1]/H<hi]; c.sort(key=lambda x:-x[2]*x[3]**0.5)
        for x in c[:num]:
            b=x[0]; v=P[l==b]; r=np.hypot(v[:,0],v[:,2]); a=v[r.argmin()]; e=v[r.argmax()]
            ang=np.arctan2(e[2]-a[2],e[0]-a[0]); ca,sa=np.cos(ang),np.sin(ang)
            R=np.array([[ca,0,sa],[0,1,0],[-sa,0,ca]],np.float32)
            nm=f'{tag}_{len([s for s in sel if s["name"].startswith(tag)])}'; ent=dict(name=nm,L=float(x[2]),y=float(x[1]/H),drop=float(e[1]-a[1]),prims=[])
            for kind,M,tr in (('bark',B,btri==b),('twig',W,tri_o==b)):
                I=M['I'][tr]; u,inv=np.unique(I,return_inverse=True)
                p=((M['P'][u]-a)@R.T).astype(np.float32); nn=(M['N'][u]@R.T).astype(np.float32); uv=M['U'][u].astype(np.float32)
                p.tofile(f'{OUT}/{nm}_{kind}_p.bin'); nn.tofile(f'{OUT}/{nm}_{kind}_n.bin'); uv.tofile(f'{OUT}/{nm}_{kind}_u.bin'); inv.astype(np.uint32).tofile(f'{OUT}/{nm}_{kind}_i.bin')
                ent['prims'].append(kind)
                ent['tex_'+kind]=[i['uri'] for i in g['images'] if 'uri' in i and ('diff' in i['uri']) and (('twig' in i['uri'])==(kind=='twig'))][0]
            ent['asset']=f'{asset}/{res}'; ent['tris']=int(x[3]); sel.append(ent); print(' ',nm,round(x[1]/H,2),'L',round(x[2],2),'tris',x[3],'drop',round(ent['drop'],2))
run('fir_tree_01','1k',0,0.35,[(0.45,0.7,5),(0.7,0.95,3)],'fir')
run('fir_sapling_medium','2k',0,0.25,[(0.15,0.6,4),(0.6,0.95,2)],'sap')
json.dump(sel,open(OUT+'/sel.json','w'),indent=1)
# leaders: the top of each sapling, laid along +x (base at 0)
def leader(asset,res,idx,top,nm):
    g,o=load(asset,res); name,T,_,_,pr=o[idx]; tk=[k for k in pr if 'twig' in k][0]; bk=[k for k in pr if k.endswith('bark') or k.endswith('branches')][0]
    H=pr[tk]['P'][:,1].max(); V=pr[bk]['P']; m=V[:,1]>H-top; ax=np.array([V[m,0].mean(),H-top,V[m,2].mean()],np.float32)
    ent=dict(name=nm,prims=[],asset=f'{asset}/{res}')
    for kind,k in (('bark',bk),('twig',tk)):
        M=pr[k]; c=M['P'][M['I']].mean(1); I=M['I'][c[:,1]>H-top]; u,inv=np.unique(I,return_inverse=True)
        R=np.array([[0,1,0],[-1,0,0],[0,0,1]],np.float32)
        ((M['P'][u]-ax)@R.T).astype(np.float32).tofile(f'{OUT}/{nm}_{kind}_p.bin'); (M['N'][u]@R.T).astype(np.float32).tofile(f'{OUT}/{nm}_{kind}_n.bin'); M['U'][u].astype(np.float32).tofile(f'{OUT}/{nm}_{kind}_u.bin'); inv.astype(np.uint32).tofile(f'{OUT}/{nm}_{kind}_i.bin')
        ent['prims'].append(kind); ent['tex_'+kind]=[i['uri'] for i in g['images'] if 'uri' in i and ('diff' in i['uri']) and (('twig' in i['uri'])==(kind=='twig'))][0]
    sel.append(ent)
leader('fir_sapling_medium','2k',0,2.6,'lead_0'); leader('fir_sapling_medium','2k',1,2.6,'lead_1'); leader('fir_sapling_medium','2k',2,2.6,'lead_2')
json.dump(sel,open(OUT+'/sel.json','w'),indent=1)
