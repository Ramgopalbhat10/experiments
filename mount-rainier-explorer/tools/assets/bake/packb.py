import os
HERE=os.path.dirname(os.path.abspath(__file__)); WORK=os.path.join(HERE,'..','..','.cache','bake')
import sys,json,os,numpy as np
sys.path.insert(0,'/home/user/experiments/mount-rainier-explorer/tools/assets/bake')
from pack_cards import shrink,push_pull
from PIL import Image,ImageFilter
from scipy.ndimage import gaussian_filter
S=WORK+'/'; OUT=os.path.join(HERE,'..','..','..','assets','tex')+'/'
sh={x['name']:x for x in json.load(open(HERE+'/shots.json'))}
W=H=2048
L=[('bough_top_0',0,0,1024,512),('bough_top_1',1024,0,1024,512),('bough_top_2',0,512,1024,512),('bough_top_3',1024,512,1024,512),
 ('bough_side_0',0,1024,1024,384),('bough_side_1',1024,1024,1024,384),('bough_side_2',0,1408,1024,384),('bough_side_3',1024,1408,1024,384),
 ('lead_0',0,1792,1024,256),('lead_1',1024,1792,1024,256)]
col=np.zeros((H,W,3),np.float32); al=np.zeros((H,W),np.float32); nor=np.zeros((H,W,3),np.float32)+(.5,.5,1)
rect=json.load(open(OUT+'cards.json')); rect={k:v for k,v in rect.items() if not k.startswith('bough_cards')}
ld=lambda n,k:np.asarray(Image.open(f'{S}bake/c_{n}_{k}.png').convert('RGBA')).astype(np.float32)/255
for i,(n,x,y,w,h) in enumerate(L):
    c=ld(n,'color'); d=ld(n,'depth')[...,0]*3-1.5; a=c[...,3]
    # crevice shading: how far a needle lies under the local canopy surface
    s=c.shape[1]/70; top=gaussian_filter(np.where(a>0,d,0),s)/np.maximum(gaussian_filter(a,s),1e-3)
    dens=gaussian_filter(a,s*1.6)
    ao=np.clip(1-np.clip(top-d+0.02,0,.25)*2.6,.35,1)*(1-.28*np.clip(dens-.35,0,.6)/.6)
    c=c.copy(); c[...,:3]*=ao[...,None]
    c=shrink(c,(w,h)); nn=shrink(ld(n,'normal'),(w,h))[...,:3]*2-1
    nn=np.stack([gaussian_filter(nn[...,k],1.2) for k in range(3)],-1); nn[...,2]=np.abs(nn[...,2])+.35; nn/=np.linalg.norm(nn,axis=-1,keepdims=True)
    # keep a clean gutter
    m=np.zeros((h,w),np.float32); m[3:-3,:-3]=1; aa=c[...,3]*m
    aa=np.clip(aa*1.25,0,1)
    col[y:y+h,x:x+w]=c[...,:3]; al[y:y+h,x:x+w]=aa; nor[y:y+h,x:x+w]=np.where(aa[...,None]>.02,nn*.5+.5,(.5,.5,1))
    q=sh[n]; sp=[q['x1'],q['v1']-q['v0']]
    rect[f'bough_cards/{i}']=dict(card=n,uv=[x/W,1-(y+h)/H,w/W,h/H],size=[round(sp[0],4),round(sp[1],4)],axis=round(-q['v0']/sp[1],4))
rgb=push_pull(col,al)
# below the leaves keep the fill close to the needles' colour so mips never go dark or pale
o=np.concatenate([rgb,al[...,None]],-1); Image.fromarray((np.clip(o,0,1)*255+.5).astype(np.uint8),'RGBA').save(OUT+'bough_cards_c.webp',quality=86,alpha_quality=88,method=6)
Image.fromarray((np.clip(nor,0,1)*255+.5).astype(np.uint8)).save(OUT+'bough_cards_n.webp',quality=80,method=6)
json.dump(rect,open(OUT+'cards.json','w'),indent=1)
bg=Image.new('RGB',(W,H),(150,170,190)); im=Image.open(OUT+'bough_cards_c.webp'); bg.paste(im,(0,0),im); bg.resize((1400,1400),Image.LANCZOS).save(S+'bc.jpg',quality=88)
print([os.path.getsize(OUT+f'bough_cards_{k}.webp')//1024 for k in 'cn'])
