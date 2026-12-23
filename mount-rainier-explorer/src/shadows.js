import * as THREE from 'three';

/*
 * The sun's two shadow maps, redrawn only when they would change. The sun
 * stands still unless the clock is running and nothing in the shadow pass
 * sways, so a map stays good until the hiker has walked out of its middle.
 *
 * Each map is centred on a point of a grid laid out in the light's own view, a
 * whole number of texels apart, so its shadows never crawl as it moves along.
 * What casts into which: the near map takes everything around the hiker, the
 * far one only what is large enough to show at two metres a texel.
 */
const _q = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _m = new THREE.Matrix4(), _o = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

export class SunShadows {
  constructor(renderer, scene, near, far, view) {
    Object.assign(this, { renderer, scene, near, far, view });
    this.mark = () => {};
    this.state = [this._state(near, 400, 12), this._state(far, 4000, 10)];
    this.frame = 0;
    this.drawn = [0, 0];         // how often each has been redrawn, for the benchmark
    const map = renderer.shadowMap, draw = map.render;
    // one light at a time, each with its own cast
    map.render = (lights, sc, camera) => {
      // (what the hiker holds is a scene of its own, with a sun and a small shadow map of its own)
      if (sc !== scene) { map.needsUpdate = true; draw.call(map, lights, sc, camera); map.needsUpdate = false; return; }
      const due = lights.filter((l) => l.shadow.needsUpdate);
      // (a lake's mirrored view, with half the scene hidden, must not redraw them)
      if (!due.length || camera !== view) return;
      this.mark('shadows');
      for (const l of due) {
        const undo = this._cast(l === far);
        map.needsUpdate = true;
        draw.call(map, [l], sc, camera);
        for (const f of undo) f();
      }
      map.needsUpdate = false;
      for (const s of this.state) s.map = s.light.shadow.map;
      this.mark('scene');
    };
    map.autoUpdate = false;
    near.shadow.autoUpdate = far.shadow.autoUpdate = false;
  }

  _state(light, dist, texels) {
    return { light, dist, texels, dir: new THREE.Vector3(0, -1, 0), c: new THREE.Vector3(1e9, 0, 0), size: 0, map: null };
  }

  /** Set who casts: shadow-only stand-ins in the near map, nothing small in the far one. */
  _cast(isFar) {
    const undo = [];
    const off = (o) => { if (o.visible) { o.visible = false; undo.push(() => { o.visible = true; }); } };
    this.scene.traverse((o) => {
      if (isFar) { if (o.userData.small) off(o); }
      else if (o.userData.shadowOnly) { o.visible = true; undo.push(() => { o.visible = false; }); }
    });
    return undo;
  }

  /** Something that casts has changed (new trees, a gorge finished building). */
  touch() { for (const s of this.state) s.c.x = 1e9; }

  /**
   * focus: the hiker; L: toward the light; opts.live: something that casts is moving nearby;
   * opts.all: redraw whatever is due this frame rather than spreading it out.
   */
  update(focus, L, { live = false, all = false, version = 0 } = {}) {
    this.frame++;
    let budget = all ? 2 : 1;
    if (version !== this.version) { this.version = version; this.state[1].c.x = 1e9; this.state[0].c.x = 1e9; }
    for (let i = 0; i < 2; i++) {
      const s = this.state[i], { light } = s;
      if (!light.castShadow || !light.visible) continue;
      const cam = light.shadow.camera, texel = (cam.right - cam.left) / light.shadow.mapSize.x, grid = texel * s.texels;
      // the light's axes, and the hiker's place on its grid
      _m.lookAt(L, _o, _up);
      _x.setFromMatrixColumn(_m, 0); _y.setFromMatrixColumn(_m, 1); _q.setFromMatrixColumn(_m, 2);
      const u = Math.round(focus.dot(_x) / grid) * grid, v = Math.round(focus.dot(_y) / grid) * grid, w = Math.round(focus.dot(_q) / 8) * 8;
      _q.multiplyScalar(w).addScaledVector(_x, u).addScaledVector(_y, v);
      const turned = s.dir.angleTo(L), fresh = light.shadow.map !== s.map || !s.map;
      const due = fresh || s.c.x > 1e8 ? 3
        : s.c.distanceToSquared(_q) > 1e-4 ? 2
          : turned > 1e-5 ? ((this.frame + i) % (i ? 6 : 2) === 0 || turned > 0.01 ? 2 : 0)
            : live && i === 0 && this.frame % 2 === 0 ? 1 : 0;
      if (!due || (!fresh && budget <= 0)) continue;
      budget--;
      s.c.copy(_q);
      s.dir.copy(L);
      light.target.position.copy(_q);
      light.position.copy(_q).addScaledVector(L, s.dist);
      light.updateMatrixWorld();
      light.target.updateMatrixWorld();
      light.shadow.needsUpdate = true;
      this.drawn[i]++;
    }
  }
}
