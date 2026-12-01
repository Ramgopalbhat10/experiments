import {defineGame, installNodeHost} from '@threert/gameplay';
import {DirectionalLight, GLTFModel, PerspectiveCamera, Scene, SkyAtmosphere} from '@threert/scene';

// The browser prepends capture data before this self-contained ThreeRT script.
installNodeHost(defineGame({
  state: {},
  handlers: {},
  setup() {
    const {eye, target, up, fov, aspect, sunPosition, golden} = globalThis.homesteadSnapshot;
    const scene = new Scene();
    const sun = new DirectionalLight(0xffffff, golden ? 55000 : 95000);
    sun.name = 'Sun';
    sun.position.set(...sunPosition);
    scene.add(sun);
    scene.environment = new SkyAtmosphere({sun, groundAlbedo: 0x809064});

    const house = new GLTFModel('assets/homestead.glb');
    house.name = 'Homestead';
    scene.add(house);

    const camera = new PerspectiveCamera(fov, aspect, 0.08, 350);
    camera.name = 'Captured view';
    camera.position.set(...eye);
    camera.up.set(...up);
    camera.lookAt(...target);
    camera.setAutoExposure(-0.35, 7, 15);
    scene.add(camera);
    const width = Math.round(1280 * Math.min(1, aspect));
    const height = Math.round(1280 * Math.min(1, 1 / aspect));
    return {scene, camera, options: {name: 'Homestead snapshot', width, height}};
  },
}));
