import os
HERE=os.path.dirname(os.path.abspath(__file__)); WORK=os.path.join(HERE,'..','..','.cache','bake')
import json,random
random.seed(4)
SE='searsia_lucida/1k/searsia_lucida.gltf'; RO='wild_rooibos_bush/1k/wild_rooibos_bush.gltf'; G1='grass_medium_01/1k/grass_medium_01.gltf'; G2='grass_medium_02/1k/grass_medium_02.gltf'
R=random.uniform
def bush(idx,n,wid,hs,dep=.4):
    r=[]
    for k in range(n):
        x=max(-.98,min(.98,(k+.5)/n*2-1+R(-.12,.12))); h=(1-abs(x)**2.2)**.5; i=random.choice(idx)
        r.append(dict(m=SE,i=i,dx=round(x*wid,3),dz=round(R(-dep,dep),3),s=round(hs*(.55+.45*h)*R(.85,1.1)*{3:1/1.4,4:1/1.0,5:1/.73,6:1/.78}[i],3),ry=random.randrange(360),rz=round(-x*30+R(-8,8)),rx=random.randrange(-12,12),dy=-.04))
    return r
sh=[dict(name=f'shrub_side_{i}',view='side',W=2048,H=1152,x0=-1.08,x1=1.08,v0=0,v1=1.215,parts=bush([3,4,5,6],17,.72,.98)) for i in range(2)]
sh+=[dict(name=f'shrub_top_{i}',view='top',W=1024,H=1024,x0=-1.0,x1=1.0,v0=-1.0,v1=1.0,parts=bush([3,4,5],34,.7,.8,.7)) for i in range(2)]
def heath(n,wid,dep): return [dict(m=RO,i=random.choice([0,1,1,2,2,3]),dx=round(R(-wid,wid),3),dz=round(R(-dep,dep),3),s=round(R(.8,1.15),2),sy=.8,ry=random.randrange(360)) for _ in range(n)]
sh+=[dict(name='heath_top_0',view='top',W=1024,H=1024,x0=-.8,x1=.8,v0=-.8,v1=.8,parts=heath(26,.52,.52)),dict(name='heath_side_0',view='side',W=1024,H=1024,x0=-.9,x1=.9,v0=0,v1=.9,parts=heath(20,.52,.4))]
def grass(n1,n2,tall):
    r=[dict(m=G1,i=random.choice([1,9,10,8,2,7]),dx=round(R(-.5,.5),3),dz=round(R(-.12,.12),3),s=round(R(1.0,1.6),2),sy=round(R(1.0,1.6),2),ry=random.randrange(360),dy=-.01) for k in range(n1)]
    r+=[dict(m=G2,i=random.choice([1,2,3,4,4]),dx=round(R(-.5,.5),3),dz=round(R(-.12,.12),3),s=round(R(.8,1.1)*tall,2),ry=random.randrange(360),dy=-.01) for k in range(n2)]
    r+=[dict(m=G1,i=random.choice([3,4,5]),dx=round(R(-.55,.55),3),dz=0,s=round(R(1.0,1.5)*tall,2),ry=random.randrange(360),dy=-.01) for k in range(n2)]
    return r
for i,(a,b,t) in enumerate([(26,8,1),(22,12,1.15),(14,16,1.2),(18,6,.9)]): sh.append(dict(name=f'grass_{i}',view='side',W=2048,H=960,x0=-.72,x1=.72,v0=0,v1=.45,parts=grass(a,b,t)))
json.dump(sh,open('h/shots_m.json','w'))
