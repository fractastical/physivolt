import {
  AmbientLight, BufferGeometry, CircleGeometry, Color, DirectionalLight, DoubleSide,
  Float32BufferAttribute, Group, IcosahedronGeometry, InstancedMesh, LineBasicMaterial,
  LineSegments, MeshBasicMaterial, MeshLambertMaterial, Object3D, Plane, SphereGeometry,
  Vector3, WireframeGeometry,
} from "three";

export const AXES = { X: 0, Y: 1, Z: 2 };
export const SCENE_BACKGROUND = "#101b2b";
const Z = new Vector3(0, 0, 1);
const PALETTE = [
  [0, new Color("#526795")],
  [1, new Color("#477dd0")],
  [5, new Color("#4dc1c4")],
  [32, new Color("#ffd785")],
];

function voltageColor(target, delta) {
  const value = Math.max(0, Math.min(32, delta));
  for (let i = 1; i < PALETTE.length; i++) {
    const [high, end] = PALETTE[i];
    if (value <= high) {
      const [low, start] = PALETTE[i - 1];
      return target.copy(start).lerp(end, (value - low) / (high - low));
    }
  }
  return target.copy(PALETTE.at(-1)[1]);
}

export function cellGeometry(cells) {
  const positions = cells.map((cell) => new Vector3(...cell.xyz));
  const center = positions.reduce((sum, point) => sum.add(point), new Vector3()).divideScalar(cells.length);
  const extent = Math.max(...positions.map((point, i) => point.distanceTo(center) + cells[i].radius));
  const bounds = [0, 1, 2].map((axis) => ({
    min: Math.floor(Math.min(...cells.map(({ xyz, radius }) => xyz[axis] - radius))),
    max: Math.ceil(Math.max(...cells.map(({ xyz, radius }) => xyz[axis] + radius))),
  }));
  return { positions, center, extent, bounds };
}

export function lightSpheroid(scene) {
  scene.add(new AmbientLight(0xc4d8ff, 1.45));
  const light = new DirectionalLight(0xfff2d9, 1.65);
  light.position.set(-1, 2, 3);
  scene.add(light);
}

export class CellVolume {
  constructor(cells, positions, restMv, linkColor, segments = [14, 10], capacity = cells.length,
    { occludeOverlays = false } = {}) {
    this.cells = cells;
    this.positions = positions;
    this.restMv = restMv;
    this.group = new Group();
    this.plane = new Plane(new Vector3(0, 0, -1), 0);
    this.localPlane = this.plane.clone();
    this.object = new Object3D();
    this.color = new Color();
    this.capCells = [];

    this.balls = new InstancedMesh(new SphereGeometry(1, ...segments), new MeshLambertMaterial({
      color: 0xffffff, clippingPlanes: [this.plane],
    }), capacity);
    this.setCellPositions(cells, positions);
    for (let i = 0; i < cells.length; i++) this.balls.setColorAt(i, PALETTE[0][1]);
    this.group.add(this.balls);

    this.caps = new InstancedMesh(new CircleGeometry(1, 18), new MeshBasicMaterial({
      color: 0xffffff, side: DoubleSide,
    }), capacity);
    this.caps.count = 0;
    this.caps.frustumCulled = false;
    this.group.add(this.caps);

    const overlayDepth = { depthTest: occludeOverlays, depthWrite: !occludeOverlays };
    // Match the rendered cell surface when the wireframe participates in occlusion.
    const outlineSurface = occludeOverlays ? this.balls.geometry : new IcosahedronGeometry(1, 1);
    this.outlineScale = occludeOverlays ? 1.001 : 1.09;
    this.outline = new LineSegments(new WireframeGeometry(outlineSurface),
      new LineBasicMaterial({ color: 0xffe9a3, transparent: true, opacity: 0.92,
        clippingPlanes: [this.plane], ...overlayDepth }));
    this.outline.renderOrder = 3;
    this.outline.visible = false;
    this.group.add(this.outline);

    this.links = new LineSegments(new BufferGeometry(),
      new LineBasicMaterial({ color: linkColor, transparent: true, opacity: 0.87,
        clippingPlanes: [this.plane], ...overlayDepth }));
    this.links.renderOrder = 2;
    this.links.visible = false;
    this.group.add(this.links);
  }

  dispose() {
    for (const mesh of this.group.children) {
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose?.();
    }
    this.group.clear();
  }

  syncPlane() {
    this.group.updateWorldMatrix(true, true);
    this.plane.copy(this.localPlane).applyMatrix4(this.group.matrixWorld);
  }

  setCellPositions(cells, positions) {
    this.cells = cells;
    this.positions = positions;
    this.balls.count = cells.length;
    this.object.quaternion.identity();
    for (let i = 0; i < cells.length; i++) {
      this.object.position.copy(positions[i]);
      this.object.scale.setScalar(cells[i].radius);
      this.object.updateMatrix();
      this.balls.setMatrixAt(i, this.object.matrix);
    }
    this.balls.instanceMatrix.needsUpdate = true;
    this.balls.computeBoundingSphere();
    this.voltages = null;
  }

  setSlice(axis, cut) {
    const index = AXES[axis];
    this.localPlane.normal.set(0, 0, 0).setComponent(index, -1);
    this.localPlane.constant = cut;
    this.syncPlane();

    const direction = new Vector3().setComponent(index, 1);
    this.object.quaternion.setFromUnitVectors(Z, direction);
    this.capCells = [];
    for (let i = 0; i < this.cells.length; i++) {
      const offset = cut - this.positions[i].getComponent(index);
      const radius = this.cells[i].radius;
      if (Math.abs(offset) >= radius) continue;
      const section = Math.sqrt(radius ** 2 - offset ** 2);
      this.object.position.copy(this.positions[i]).setComponent(index, cut - 0.015);
      this.object.scale.set(section, section, 1);
      this.object.updateMatrix();
      this.caps.setMatrixAt(this.capCells.length, this.object.matrix);
      this.capCells.push(i);
    }
    this.caps.count = this.capCells.length;
    this.caps.instanceMatrix.needsUpdate = true;
    this.caps.boundingSphere = null;
    this.colorCaps();
  }

  colorCaps() {
    if (!this.voltages) return;
    for (let i = 0; i < this.capCells.length; i++) {
      const cell = this.capCells[i];
      this.caps.setColorAt(i, this.voltageColors?.[cell] ?? voltageColor(this.color, this.voltages[cell] - this.restMv));
    }
    if (this.caps.instanceColor) this.caps.instanceColor.needsUpdate = true;
  }

  setVoltages(values, colors) {
    if (values === this.voltages && colors === this.voltageColors) return;
    this.voltages = values;
    this.voltageColors = colors;
    for (let i = 0; i < this.cells.length; i++) {
      this.balls.setColorAt(i, colors?.[i] ?? voltageColor(this.color, values[i] - this.restMv));
    }
    this.balls.instanceColor.needsUpdate = true;
    this.colorCaps();
  }

  outlineCell(index) {
    this.outline.visible = index >= 0;
    if (index < 0) return;
    const point = this.positions[index];
    this.outline.position.copy(point);
    this.outline.scale.setScalar(this.cells[index].radius * this.outlineScale);
  }

  select(index, neighbors, showEdges) {
    this.outlineCell(index);
    const point = this.positions[index];
    const points = [];
    for (const neighbor of neighbors) {
      points.push(...point.toArray(), ...this.positions[neighbor].toArray());
    }
    this.links.geometry.dispose();
    this.links.geometry = new BufferGeometry();
    this.links.geometry.setAttribute("position", new Float32BufferAttribute(points, 3));
    this.links.visible = showEdges && points.length > 0;
  }

  hit(ray) {
    const hits = ray.intersectObjects([this.balls, this.caps], false);
    const hit = hits.find((entry) => entry.object === this.caps || this.plane.distanceToPoint(entry.point) >= -1e-6);
    if (!hit) return null;
    const index = hit.object === this.caps ? this.capCells[hit.instanceId] : hit.instanceId;
    return { index, distance: hit.distance };
  }
}
