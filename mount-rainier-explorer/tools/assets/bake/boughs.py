import os
HERE=os.path.dirname(os.path.abspath(__file__)); WORK=os.path.join(HERE,'..','..','.cache','bake')
import json,numpy as np,sys,os
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
D=os.path.join(HERE,'..','..','.cache','polyhaven')
CT={5123:np.uint16,5125:np.uint32,5126:np.float32,5121:np.uint8}; NC={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}
def load(n,r):
    g=json.load(open(f'{D}/{n}/{r}/{n}.gltf')); bufs=[np.fromfile(f'{D}/{n}/{r}/'+b['uri'],np.uint8) for b in g['buffers']]
    def acc(i):
        a=g['accessors'][i]; bv=g['bufferViews'][a['bufferView']]; t=CT[a['componentType']]; c=NC[a['type']]
        off=bv.get('byteOffset',0)+a.get('byteOffset',0); return bufs[bv['buffer']][off:off+a['count']*c*np.dtype(t).itemsize].view(t).reshape(-1,c)
    out=[]
    for nd in g['nodes']:
        if 'mesh' not in nd: continue
        T=np.array(nd.get('translation',[0,0,0]),np.float32); prims={}
        for p in g['meshes'][nd['mesh']]['primitives']:
            at=p['attributes']; prims[g['materials'][p['material']]['name']]=dict(P=acc(at['POSITION'])+0,N=acc(at['NORMAL']),U=acc(at.get('TEXCOORD_0',at.get('TEXCOORD_1',at['POSITION'])))[:,:2],I=acc(p['indices']).reshape(-1,3).astype(np.int64))
        out.append((nd['name'],T,nd.get('rotation'),nd.get('scale'),prims))
    return g,out
def comps(P,I):
    # weld by position
    q=np.round(P*2000).astype(np.int64); _,w=np.unique(q,axis=0,return_inverse=True); w=w.ravel(); J=w[I]
    n=w.max()+1; m=coo_matrix((np.ones(len(J)*2),(np.r_[J[:,0],J[:,1]],np.r_[J[:,1],J[:,2]])),shape=(n,n)); k,l=connected_components(m,directed=False)
    return k,l[w]
if __name__=='__main__':
    for n,r in [('fir_tree_01','1k'),('fir_sapling_medium','2k')]:
        g,o=load(n,r)
        for name,T,R,S,pr in o[:2]:
            print(name,T,R,S)
            for k,p in pr.items():
                if 'twig' in k:
                    c=p['P']; print('  ',k,len(p['I']),c.min(0),c.max(0)); continue
                kk,l=comps(p['P'],p['I']); sz=np.bincount(l); print('  ',k,len(p['I']),p['P'].min(0),p['P'].max(0),'comps',kk,np.sort(sz)[-8:])
