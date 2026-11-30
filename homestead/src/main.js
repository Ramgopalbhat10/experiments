import './style.css';
import { createWorld } from './world.js';
import { homeWorkspace,loadHomeWorkspace } from './home-workspaces.js';
import {WELLS_BRANCH} from './homes/wells-branch.js';
import { Player } from './player.js';
import { Building } from './building.js';
import { createUI } from './ui.js';
import { Feedback } from './feedback.js';
import { createDetailedModelStream } from './models.js';
import {modelDemand} from './lod.js';

import { assetsReady as texturesReady } from './assets.js';
import { HOTBAR } from './catalog.js';


export const game={};
const workspace=homeWorkspace(location.search),STORAGE=workspace.storage;
let toastTimer;
function notify(message){const el=document.getElementById('toast');el.textContent=message;el.classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('visible'),3000);}
try {
  const loaded=loadHomeWorkspace({getItem:key=>localStorage.getItem(key)},workspace);let project=loaded.project,loadMessage=loaded.message,canSave=loaded.canSave;
  const world=createWorld(document.getElementById('world'));const feedback=new Feedback();let ui,builder,saveTimer;
  try{world.setQuality(localStorage.getItem('homestead-quality')||'auto');}catch{world.setQuality('auto');}
  try{world.setOcclusion(localStorage.getItem('homestead-occlusion')||'ssao');}catch{world.setOcclusion('ssao');}
  const player=new Player(world.camera,world.renderer.domElement,locked=>ui?.lock(locked));player.reset();
  function save(show=false){if(!canSave){ui?.saved(false);if(show)notify('The original unreadable save is protected. Export your work or confirm a reset first.');return false;}try{localStorage.setItem(STORAGE,project.serialize());ui?.saved(true);if(show)notify('Your home is saved on this device.');return true;}catch{ui?.saved(false);if(show)notify('Local storage is unavailable. Export your project to keep it.');return false;}}
  const hasReference=()=>project.objects.some(o=>o.item.startsWith('wb-'));
  function referenceView(name='exterior'){if(!hasReference())return;const view=WELLS_BRANCH.views[name]||WELLS_BRANCH.views.exterior;world.setInspectionCut(view.cut??null);world.camera.fov=view.fov||65;world.camera.updateProjectionMatrix();world.camera.position.fromArray(view.position);world.camera.lookAt(...view.target);player.yaw=world.camera.rotation.y;player.pitch=world.camera.rotation.x;player.clearMotion();builder?.clearPreview();ui?.view(name);}
  let requestDetails, threeRTModuleFailed=false;
  function changed(){if(!hasReference())world.setInspectionCut(null);ui?.update(project,builder);ui?.workspace({property:workspace.property,reference:hasReference()});requestDetails?.();clearTimeout(saveTimer);saveTimer=setTimeout(()=>save(),180);}
  builder=new Building(world,project,changed,notify);builder.onSpatialChange=()=>player.invalidateSpatial();builder.onFeedback=kind=>feedback.play(kind);builder.onAim=state=>ui?.placement(state);
  function level(delta){builder.setHeight(builder.height+delta);ui.level(builder.height);notify(builder.height?`Building at ${builder.height} m`:'Building at ground level');}
  ui=createUI({
    item(id){builder.setItem(id);ui.update(project,builder);requestDetails?.();},
    mode(mode){builder.setMode(mode);ui.update(project,builder);},
    color(color){builder.color=color;},finish(finish,color){builder.finish=finish;builder.color=color;},
    async walk(){try{world.setInspectionCut(null);if(hasReference()){world.camera.fov=65;world.camera.updateProjectionMatrix();world.camera.position.fromArray(WELLS_BRANCH.spawn);world.camera.rotation.set(0,0,0,'YXZ');player.yaw=0;player.pitch=0;player.clearMotion();ui.view('exterior');}await player.enter();}catch(err){notify(err.message);}},release(){player.leave();},
    home(name){if(!save(true))return;const url=new URL(location.href);if(name==='wells-branch')url.searchParams.set('home',name);else url.searchParams.delete('home');url.searchParams.delete('view');location.assign(url.href);},view:referenceView,
    save(){save(true);},undo(){builder.undo();},paint(){builder.paintSelected();},move(){builder.moveSelected();},remove(){builder.remove();},level,
    quality(mode){world.setQuality(mode);ui.quality(world.quality);ui.occlusion(world.stats.occlusion);try{localStorage.setItem('homestead-quality',mode);}catch{}},occlusion(preference){world.setOcclusion(preference);ui.occlusion(world.stats.occlusion);try{localStorage.setItem('homestead-occlusion',preference);}catch{}},sound(enabled){feedback.setEnabled(enabled);try{localStorage.setItem('homestead-sound',String(enabled));}catch{}},
    grid(){world.grid.visible=!world.grid.visible;return world.grid.visible;},light(mode){world.lighting(mode);},notify,
    cancel(){builder.cancelMove();builder.setMode('select');ui.setMode('select',false);ui.update(project,builder);},
    export(){save();const blob=new Blob([project.serialize()],{type:'application/json'});const link=document.createElement('a');const url=URL.createObjectURL(blob);link.href=url;link.download=hasReference()?'10593-wells-branch.homestead.json':'my-homestead.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),5000);notify('Your project is ready to take with you.');},
    threeRTUnavailable(){
      if(threeRTModuleFailed)return 'Couldn’t load the ThreeRT exporter. Reload Homestead before trying again. Your home hasn’t changed.';
      if(world.inspectionCut!==null)return 'Switch to a full view before exporting. ThreeRT snapshots include the roof and all floors.';
      if(!globalThis.crypto?.subtle)return 'Open Homestead over HTTPS or localhost to export a ThreeRT snapshot.';
      return '';
    },
    async threeRT(){
      const capture=world.captureThreeRT(), records=structuredClone(project.objects);
      const module=import('./threert/export.js').catch(error=>{
        // Browsers can cache a failed module load for the lifetime of the page.
        threeRTModuleFailed=true;
        throw error;
      });
      const fullModels=stream(modelDemand(records,world.camera),{fullOnly:true});
      const [{exportThreeRT}]=await Promise.all([module,fullModels]);
      // Replace procedural templates published before a full model arrived.
      flushDetails();
      const bytes=await exportThreeRT({records,...capture});
      const url=URL.createObjectURL(new Blob([bytes],{type:'application/zip'}));
      const link=document.createElement('a');link.href=url;link.download='homestead-threert.zip';link.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
    },
    import(text){try{const data=JSON.parse(text);project.replace(data);canSave=true;builder.cancelMove();builder.selected=null;builder.sync();world.setInspectionCut(null);player.reset();if(hasReference())referenceView('exterior');ui.title('My Homestead');save();notify('Welcome back. Your home has been imported.');}catch(error){notify(error instanceof SyntaxError?'This file isn’t valid JSON. Your current home is safe.':error.message);}},
    reset(kind){builder.cancelMove();canSave=true;project.replace(kind==='blank'?{version:1,objects:[]}:workspace.create());builder.selected=null;builder.sync();world.setInspectionCut(null);player.reset();if(hasReference())referenceView('exterior');builder.setHeight(0);ui.level(0);ui.title(kind==='blank'?'A New Beginning':workspace.title);save();notify(kind==='blank'?'A blank canvas. Make yourself at home.':`${workspace.title} is ready to explore.`);},
  });
  Object.assign(game,{world,project,player,builder,ui,referenceView});ui.title(workspace.title);ui.workspace({property:workspace.property,reference:hasReference()});if(hasReference())referenceView(new URLSearchParams(location.search).get('view')||'exterior');ui.quality(world.quality);ui.occlusion(world.stats.occlusion);try{feedback.enabled=localStorage.getItem('homestead-sound')==='true';}catch{}ui.sound(feedback.enabled);
  const pending=new Map();let detailTimer,lastDemand;
  function flushDetails(){clearTimeout(detailTimer);detailTimer=null;if(pending.size){builder.refreshModelDetails(pending);pending.clear();}}
  function detailReady(item,tier){if(pending.get(item)!=='full')pending.set(item,tier);detailTimer??=setTimeout(flushDetails,32);}
  const stream=createDetailedModelStream({renderer:world.renderer,onProgress:p=>ui.loading(p),onLoaded:item=>detailReady(item,'full'),onLow:item=>detailReady(item,'low')});
  const requested=new Set();
  requestDetails=()=>{
    const items=modelDemand(project.objects,world.camera,builder.item),key=items.join(',');if(key===lastDemand)return;lastDemand=key;
    for(const item of items)requested.add(item);
    game.assetsReady=stream([...items,...requested]).then(async results=>{flushDetails();await texturesReady();return results;});
  };requestDetails();
  ui.update(project,builder);save();
  if(loadMessage)notify(loadMessage);
  const canvas=world.renderer.domElement;
  let keyboardAim=false;
  function setKeyboardAim(on){
    if(keyboardAim===on)return;
    keyboardAim=on;document.body.classList.toggle('keyboard-aim',on);document.getElementById('plot-keys').hidden=!on;
    builder.hovering=on;if(on)builder.pointer.set(0,0);
  }
  canvas.addEventListener('focus',()=>setKeyboardAim(canvas.matches(':focus-visible')));
  canvas.addEventListener('blur',()=>setKeyboardAim(false));
  canvas.addEventListener('pointerdown',()=>setKeyboardAim(false));
  canvas.addEventListener('mousemove',e=>{setKeyboardAim(false);if(!player.locked){builder.pointer.set(e.clientX/innerWidth*2-1,-e.clientY/innerHeight*2+1);builder.hovering=true;}});
  canvas.addEventListener('mouseleave',()=>{if(!keyboardAim)builder.hovering=false;});
  canvas.addEventListener('click',e=>{if(e.button!==0||player.dragging)return;builder.pointer.set(player.locked?0:e.clientX/innerWidth*2-1,player.locked?0:-e.clientY/innerHeight*2+1);builder.hovering=true;builder.aim(player.locked);builder.act();});
  addEventListener('keydown',e=>{
    if(e.target.matches('input,select,textarea')||document.querySelector('dialog[open]'))return;
    if(!e.altKey&&!e.ctrlKey&&!e.metaKey){
      if(e.code==='KeyF'){e.preventDefault();canvas.focus({preventScroll:true});setKeyboardAim(true);return;}
      if(e.target===canvas&&(e.key.startsWith('Arrow')||e.key==='Enter')){
        e.preventDefault();setKeyboardAim(true);builder.pointer.set(0,0);builder.hovering=true;
        const step=e.shiftKey ? .008 : .075;
        player.look(e.key==='ArrowLeft'?step:e.key==='ArrowRight'?-step:0,e.key==='ArrowUp'?step:e.key==='ArrowDown'?-step:0);
        builder.aim(player.locked);if(e.key==='Enter'&&!e.repeat)builder.act();return;
      }
    }
    const number=Number(e.key);if(number>=1&&number<=8){ui.setItem(HOTBAR[number-1]);e.preventDefault();}
    if(e.code==='KeyR'){builder.rotate();notify('Rotated 90°');}
    if(e.code==='KeyB'){if(player.locked)player.leave();if(keyboardAim){setKeyboardAim(false);ui.search();}else ui.toggleCatalog();}
    if(e.code==='KeyV'){ui.setMode('select');}
    if(e.code==='KeyP'){ui.setMode('paint');}
    if(e.code==='PageUp'){e.preventDefault();level(3);}
    if(e.code==='PageDown'){e.preventDefault();level(-3);}
    if(e.code==='Delete'||e.code==='Backspace'){e.preventDefault();builder.remove();}
    if((e.ctrlKey||e.metaKey)&&e.code==='KeyZ'){e.preventDefault();builder.undo();}
    if(e.code==='Slash'&&!player.locked){e.preventDefault();setKeyboardAim(false);ui.search();}
    if(e.code==='Escape'&&builder.moving){builder.cancelMove();builder.setMode('select');ui.setMode('select',false);ui.update(project,builder);}
  });
  let animationFrame,last=performance.now(),bearingTime=0,statsTime=0;
  document.addEventListener('visibilitychange',()=>{if(document.hidden){player.clearMotion?.();player.keys.clear();cancelAnimationFrame(animationFrame);save();}else{last=performance.now();animationFrame=requestAnimationFrame(tick);}});addEventListener('pagehide',()=>save());
  function tick(now){if(document.hidden)return;const dt=Math.max(0,(now-last)/1000);last=now;player.advance(dt,project.objects);builder.updateLOD(dt);builder.aim(player.locked);if(!builder.preview?.visible)ui.placement(null);world.render(dt);if(now-bearingTime>250){ui.compass(player.yaw);bearingTime=now;}if(now-statsTime>1000){ui.performance(world.stats);ui.quality(world.quality);ui.occlusion(world.stats.occlusion);statsTime=now;}animationFrame=requestAnimationFrame(tick);}
  animationFrame=requestAnimationFrame(tick);
} catch(error) {
  console.error(error);const el=document.getElementById('failure');el.hidden=false;el.innerHTML='<h1>Let’s make room for your world.</h1><p>Homestead needs a browser with WebGL enabled.<br>Try a current desktop browser with hardware acceleration turned on.</p>';
}
