import { BufferGeometry, Float32BufferAttribute, Group, Line, LineBasicMaterial,
  PerspectiveCamera, Quaternion, Raycaster, Vector3 } from "three";
import { AXES } from "./cell-volume.js";
import { paintMigrationTrace } from "./trace.js";
import { XrPanel } from "./xr-panel.js";

const FRONT = new Vector3(0, 0, 1);
const REACH = 2.4;

class MigrationPanel extends XrPanel {
  drawMotion(s) {
    const ctx = this.ctx;
    this.controls = [];
    ctx.fillStyle = "#f8fbfd";
    ctx.fillRect(0, 0, 1000, this.height);
    this.text("Cell " + s.id, 42, 68, 53, "#14273b", 750);
    this.text(s.stamp + " · " + s.count + " simulated cells", 380, 65, 33);
    this.text(s.cell ? s.voltage.toFixed(2) + " mV · pH " + s.cell.ph.toFixed(2) :
      "Cell absent at this time", 42, 122, 38, "#087d78", 650);
    this.text("Modeled voltage and pH", 42, 164, 27);
    ctx.save();
    ctx.translate(35, 178);
    ctx.scale(2, 2);
    paintMigrationTrace(ctx, 465, 123, s);
    ctx.restore();
    this.text("Amber: division  ·  Dark line: current time  ·  Teal dot: current voltage", 42, 455, 25);
    this.control("", 42, 491, 916, 65, "scrub");
    ctx.fillStyle = "#9cb0c2";
    ctx.fillRect(42, 521, 916, 4);
    ctx.fillStyle = "#087d78";
    ctx.beginPath();
    ctx.arc(42 + 916 * s.minute / s.duration, 523, 12, 0, Math.PI * 2);
    ctx.fill();
    this.control(s.playing ? "Pause" : "Play", 42, 577, 146, 62, "play", true);
    this.control("− 15 min", 202, 577, 175, 62, "back");
    this.control("+ 15 min", 391, 577, 175, 62, "next");
    this.control("Example lineage", 580, 577, 378, 62, "example");
    if (s.hasNextDivision) this.control("Next division", 42, 654, 398, 62, "division");
    if (s.daughter) this.control("Follow daughter " + s.daughter, 454, 654, 504, 62, "daughter");

    this.text("Slice " + s.axis + " ≤ " + s.cut + " µm", 42, 757, 31);
    this.text(s.field + " · " + s.range, 466, 757, 28);
    this.control("Axis " + s.axis, 42, 778, 164, 60, "axis");
    this.control("Center slice", 220, 778, 252, 60, "center");
    this.control("Show whole", 486, 778, 225, 60, "whole");
    this.control("Color by " + (s.field === "Voltage" ? "pH" : "voltage"), 725, 778, 233, 60, "field");
    this.text("Yellow line: path  ·  Yellow outline: selected  ·  Mint: daughter", 42, 877, 26);
    this.text("Point + trigger to select", 42, 924, 28);
    this.text("Thumbstick up/down to slice", 42, 959, 28);
    this.control("Exit VR", 744, 904, 214, 62, "exit");
    this.texture.needsUpdate = true;
  }
}

export class MigrationXR {
  constructor(view, action, advance, afterEnd) {
    this.view = view;
    this.action = action;
    this.advance = advance;
    this.afterEnd = afterEnd;
    this.renderer = view.renderer;
    this.scene = view.scenes[0];
    this.volume = view.panels[0];
    this.camera = new PerspectiveCamera(50, 1, 0.03, 15);
    this.workspace = new Group();
    this.mount = new Group();
    this.mount.position.x = -0.37;
    this.workspace.add(this.mount);
    this.panel = new MigrationPanel(true);
    this.workspace.add(this.panel.mesh);
    this.ray = new Raycaster();
    this.ray.far = REACH;
    this.origin = new Vector3();
    this.direction = new Vector3();
  }

  async start(session) {
    this.session = session;
    this.workspace.visible = false;
    this.scene.add(this.workspace);
    this.mount.add(this.volume.group);
    this.volume.group.scale.setScalar(0.44 / this.view.extent);
    this.volume.group.add(this.view.trail);
    this.controllers = [0, 1].map((i) => this.connectController(i));
    session.addEventListener("end", () => this.finish(), { once: true });
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType("local");
    this.renderer.setScissorTest(false);
    try {
      await this.renderer.xr.setSession(session);
      if (!this.session) return;
      this.renderer.xr.setFoveation(0.75);
      this.renderer.setAnimationLoop((now, frame) => {
        try {
          this.render(now, frame);
        } catch (error) {
          this.failure = error;
          this.session?.end().catch(() => this.finish());
        }
      });
    } catch (error) {
      await session.end().catch(() => {});
      this.finish();
      throw error;
    }
  }

  connectController(index) {
    const ray = this.renderer.xr.getController(index);
    const geometry = new BufferGeometry().setAttribute("position",
      new Float32BufferAttribute([0, 0, 0, 0, 0, -1], 3));
    const line = new Line(geometry, new LineBasicMaterial({ color: "#7cd8e3" }));
    line.scale.z = REACH;
    line.frustumCulled = false;
    ray.add(line);
    this.scene.add(ray);
    const controller = { ray, line, source: null };
    controller.listeners = {
      connected: (event) => { controller.source = event.data; },
      disconnected: () => { controller.source = null; },
      select: () => {
        if (!this.workspace.visible) return;
        const hit = this.hit(ray);
        if (hit?.index !== undefined) this.action("pick", hit.index);
        else if (hit?.action === "exit") this.session.end().catch((error) => { this.failure = error; });
        else if (hit?.action) this.action(hit.action, hit.fraction);
      },
    };
    for (const [name, listener] of Object.entries(controller.listeners)) ray.addEventListener(name, listener);
    return controller;
  }

  hit(ray) {
    ray.updateWorldMatrix(true, false);
    this.ray.set(this.origin.setFromMatrixPosition(ray.matrixWorld),
      this.direction.set(0, 0, -1).transformDirection(ray.matrixWorld));
    const panel = this.panel.hit(this.ray);
    const cell = this.volume.hit(this.ray);
    return panel && (!cell || panel.distance < cell.distance) ? panel : cell;
  }

  update(state) {
    if (this.axis !== state.axis) {
      this.axis = state.axis;
      this.mount.quaternion.setFromUnitVectors(new Vector3().setComponent(AXES[state.axis], 1), FRONT);
      this.volume.syncPlane();
    }
    this.panel.drawMotion(state);
  }

  render(now, frame) {
    if (!frame || !this.session) return;
    if (!this.workspace.visible) {
      const space = this.renderer.xr.getReferenceSpace();
      const pose = space && frame.getViewerPose(space);
      if (!pose) return;
      const { position, orientation } = pose.transform;
      const direction = new Vector3(0, 0, -1).applyQuaternion(
        new Quaternion(orientation.x, orientation.y, orientation.z, orientation.w));
      direction.y = 0;
      if (direction.lengthSq() < 1e-5) direction.set(0, 0, -1);
      direction.normalize();
      this.workspace.position.set(position.x, position.y - 0.13, position.z).addScaledVector(direction, 1.32);
      this.workspace.rotation.y = Math.atan2(-direction.x, -direction.z);
      this.workspace.visible = true;
      this.volume.syncPlane();
    }
    this.advance(now);
    if (now >= (this.nextProbe ?? 0)) {
      this.nextProbe = now + 42;
      let stick = 0;
      for (const { ray, line, source } of this.controllers) {
        if (!source || !ray.visible) continue;
        const hit = this.hit(ray);
        line.scale.z = hit?.distance ?? REACH;
        line.material.color.set(hit?.action || hit?.index !== undefined ? "#ffd785" : "#7cd8e3");
        const y = source.gamepad?.axes[3] ?? 0;
        if (Math.abs(y) > Math.abs(stick)) stick = y;
      }
      if (Math.abs(stick) > 0.27) this.action("slice", -Math.round(stick * 4));
    }
    this.renderer.render(this.scene, this.camera);
  }

  finish() {
    if (!this.session) return;
    this.session = null;
    this.renderer.setAnimationLoop(null);
    this.renderer.xr.enabled = false;
    this.scene.add(this.volume.group, this.view.trail);
    this.volume.group.scale.setScalar(1);
    this.volume.syncPlane();
    this.workspace.removeFromParent();
    this.panel.texture.dispose();
    this.panel.mesh.material.dispose();
    this.panel.mesh.geometry.dispose();
    for (const { ray, line, listeners } of this.controllers) {
      for (const [name, listener] of Object.entries(listeners)) ray.removeEventListener(name, listener);
      line.removeFromParent();
      line.geometry.dispose();
      line.material.dispose();
      ray.removeFromParent();
    }
    this.afterEnd(this.failure);
  }
}
