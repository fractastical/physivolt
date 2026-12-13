import { BufferGeometry, Color, Line, LineBasicMaterial, OrthographicCamera, Raycaster, Scene, Vector2, Vector3, WebGLRenderer } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { AXES, CellVolume, SCENE_BACKGROUND, cellGeometry, lightSpheroid } from "./cell-volume.js";

export class SpheroidViews {
  constructor(canvas, cells, restMv, pick, sceneScale) {
    this.canvas = canvas;
    this.pick = pick;
    const { center, extent } = cellGeometry(cells);
    this.center = sceneScale ? new Vector3(...sceneScale.center) : center;
    this.extent = sceneScale?.extent ?? extent;
    this.initialZoom = sceneScale?.zoom ?? 1;
    this.panelCount = sceneScale?.panels ?? 2;
    this.capacity = sceneScale?.capacity;
    this.occludeOverlays = sceneScale?.occludeOverlays ?? false;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.localClippingEnabled = true;
    this.ray = new Raycaster();
    this.camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, this.extent * 12);
    this.scenes = Array.from({ length: this.panelCount }, () => {
      const scene = new Scene();
      scene.background = new Color(SCENE_BACKGROUND);
      lightSpheroid(scene);
      return scene;
    });
    this.replaceCells(cells, restMv);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.minZoom = 0.65;
    this.controls.maxZoom = 6;
    this.controls.addEventListener("change", () => this.scheduleDraw());

    canvas.addEventListener("pointerdown", (event) => {
      this.pointer = { x: event.clientX, y: event.clientY, id: event.pointerId };
    });
    canvas.addEventListener("pointerup", (event) => {
      if (this.pointer?.id === event.pointerId && event.button === 0 &&
          Math.hypot(event.clientX - this.pointer.x, event.clientY - this.pointer.y) < 5) {
        this.pickAt(event.clientX, event.clientY);
      }
      this.pointer = null;
    });
    canvas.addEventListener("pointercancel", () => { this.pointer = null; });
    this.resize = new ResizeObserver(() => this.scheduleDraw());
    this.resize.observe(canvas);
    this.align("Z");
  }

  replaceCells(cells, restMv) {
    for (const panel of this.panels ?? []) {
      panel.group.removeFromParent();
      panel.dispose();
    }
    const { positions } = cellGeometry(cells);
    this.panels = this.scenes.map((scene, index) => {
      const volume = new CellVolume(cells, positions, restMv, index ? "#ffdb7f" : "#9cb8f6", undefined, this.capacity,
        { occludeOverlays: this.occludeOverlays });
      volume.scene = scene;
      volume.scene.add(volume.group);
      return volume;
    });
  }

  updateCells(cells, voltages, index, axis, cut, colors) {
    this.updatePanel(0, cells, voltages, index, axis, cut, colors);
  }

  updatePanel(panelIndex, cells, voltages, index, axis, cut, colors) {
    const panel = this.panels[panelIndex];
    panel.setCellPositions(cells, cells.map(({ xyz }) => new Vector3(...xyz)));
    panel.setSlice(axis, cut);
    panel.setVoltages(voltages, colors);
    panel.outlineCell(index);
    this.scheduleDraw();
  }

  setTrail(points) {
    if (!this.trail) {
      this.trail = new Line(new BufferGeometry(), new LineBasicMaterial({
        color: "#ffd47e", transparent: true, opacity: 0.9, depthTest: true, depthWrite: false,
        clippingPlanes: [this.panels[0].plane],
      }));
      this.trail.renderOrder = 2;
      this.scenes[0].add(this.trail);
    }
    this.trail.geometry.dispose();
    this.trail.geometry = new BufferGeometry().setFromPoints(points.map((xyz) => new Vector3(...xyz)));
    this.trail.visible = points.length > 1;
    this.scheduleDraw();
  }

  showDaughter(index) {
    const panel = this.panels[0];
    if (index < 0) {
      if (this.daughterOutline) this.daughterOutline.visible = false;
      return;
    }
    if (!this.daughterOutline) {
      this.daughterOutline = panel.outline.clone();
      this.daughterOutline.material = panel.outline.material.clone();
      // Three.js clones the planes with the material. Keep the live slice plane.
      this.daughterOutline.material.clippingPlanes = [panel.plane];
      this.daughterOutline.material.color.set("#a2f9eb");
      this.daughterOutline.renderOrder = panel.outline.renderOrder;
      panel.group.add(this.daughterOutline);
    }
    this.daughterOutline.position.copy(panel.positions[index]);
    this.daughterOutline.scale.setScalar(panel.cells[index].radius * (this.occludeOverlays ? panel.outlineScale : 1.12));
    this.daughterOutline.visible = true;
    this.scheduleDraw();
  }

  follow(xyz) {
    const position = new Vector3(...xyz);
    this.camera.position.add(position.clone().sub(this.controls.target));
    this.controls.target.copy(position);
    this.controls.update();
  }

  align(axis) {
    const offset = new Vector3().setComponent(AXES[axis], this.extent * 3.2);
    this.camera.up.set(0, axis === "Y" ? 0 : 1, axis === "Y" ? -1 : 0);
    this.camera.position.copy(this.center).add(offset);
    this.camera.zoom = this.initialZoom;
    this.controls.target.copy(this.center);
    this.controls.update();
    this.scheduleDraw();
  }

  setSlice(axis, cut) {
    this.panels.forEach((volume) => volume.setSlice(axis, cut));
    this.scheduleDraw();
  }

  setVoltages(left, right) {
    this.panels[0].setVoltages(left);
    this.panels[1]?.setVoltages(right);
    this.scheduleDraw();
  }

  setRestVoltage(restMv) {
    for (const panel of this.panels) panel.restMv = restMv;
  }

  select(index, neighbors, showEdges) {
    this.panels.forEach((volume, i) => volume.select(index, neighbors[i], showEdges));
    this.scheduleDraw();
  }

  setSpatialFrame(center, extent, axis) {
    this.center.copy(center);
    this.extent = extent;
    this.camera.far = extent * 12;
    this.width = undefined;
    this.align(axis);
  }

  screenRay(x, y, fixedPanel) {
    const rect = this.canvas.getBoundingClientRect();
    const panelWidth = Math.floor(rect.width / this.panelCount);
    const localX = x - rect.left;
    const panelIndex = fixedPanel ?? (this.panelCount === 2 && localX >= panelWidth ? 1 : 0);
    const width = panelIndex ? rect.width - panelWidth : panelWidth;
    const ndc = new Vector2(2 * (localX - panelIndex * panelWidth) / width - 1,
      1 - 2 * (y - rect.top) / rect.height);
    this.ray.setFromCamera(ndc, this.camera);
    return { panelIndex, ray: this.ray };
  }

  hitAt(x, y) {
    const { panelIndex, ray } = this.screenRay(x, y);
    return this.panels[panelIndex].hit(ray);
  }

  pickAt(x, y) {
    const hit = this.hitAt(x, y);
    if (hit) this.pick(hit.index);
  }

  scheduleDraw() {
    if (this.pending) return;
    this.pending = requestAnimationFrame(() => {
      this.pending = null;
      this.draw();
    });
  }

  draw() {
    if (this.renderer.xr?.isPresenting) return;
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (!width || !height) return;
    if (width !== this.width || height !== this.height) {
      this.width = width;
      this.height = height;
      this.renderer.setSize(width, height, false);
      const aspect = Math.floor(width / this.panelCount) / height;
      const v = this.extent * 1.14 / Math.min(1, aspect);
      this.camera.left = -v * aspect;
      this.camera.right = v * aspect;
      this.camera.top = v;
      this.camera.bottom = -v;
      this.camera.updateProjectionMatrix();
    }
    const half = Math.floor(width / this.panelCount);
    this.renderer.setScissorTest(true);
    for (let i = 0; i < this.panels.length; i++) {
      const x = i * half;
      const w = i ? width - half : half;
      this.renderer.setViewport(x, 0, w, height);
      this.renderer.setScissor(x, 0, w, height);
      this.renderer.render(this.panels[i].scene, this.camera);
    }
  }
}
