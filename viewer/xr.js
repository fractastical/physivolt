import {
  BufferGeometry, Color, Float32BufferAttribute, Group, Line, LineBasicMaterial,
  PerspectiveCamera, Quaternion, Raycaster, Scene, Vector3,
} from "three";
import { AXES, CellVolume, SCENE_BACKGROUND, cellGeometry, lightSpheroid } from "./cell-volume.js";
import { XrPanel } from "./xr-panel.js";
import { growthLabel } from "./growth-replay.js";

const AXIS_ORDER = ["Z", "X", "Y"];
const COMPARISON_ORDER = ["layer", "matched", "off"];
const FRONT = new Vector3(0, 0, 1);
const SLICE_STEP_UM = 7;
const RAY_LENGTH_M = 2.4;

export class ImmersiveSpheroid {
  constructor(renderer, replay, cases, full, afterEnd, onFailure, growth) {
    this.renderer = renderer;
    this.replay = replay;
    this.cases = cases;
    this.full = full;
    this.afterEnd = afterEnd;
    this.onFailure = onFailure;
    this.growth = growth;
    this.geometry = cellGeometry(replay.cells);
    this.scene = new Scene();
    this.scene.background = new Color(SCENE_BACKGROUND);
    lightSpheroid(this.scene);
    this.camera = new PerspectiveCamera(50, 1, 0.03, 15);
    this.workspace = new Group();
    this.workspace.visible = false;
    this.scene.add(this.workspace);
    this.volumeMount = new Group();
    this.workspace.add(this.volumeMount);
    this.volumeMount.position.set(-0.39, 0, 0);

    this.sceneCenter = replay.sceneCenter ? new Vector3(...replay.sceneCenter) : this.geometry.center;
    this.scale = 0.315 / (replay.sceneExtent ?? this.geometry.extent);
    this.mountVolume();

    this.panel = new XrPanel(Boolean(growth));
    this.workspace.add(this.panel.mesh);
    this.ray = new Raycaster();
    this.origin = new Vector3();
    this.direction = new Vector3();
    this.controllers = [0, 1].map((index) => this.makeController(index));
  }

  mountVolume() {
    if (this.volume) {
      this.volume.group.removeFromParent();
      this.volume.dispose();
    }
    this.volume = new CellVolume(this.replay.cells, this.geometry.positions, this.replay.model.restMv, "#ffdb7f", [12, 8]);
    this.volume.group.scale.setScalar(this.scale);
    this.volume.group.position.copy(this.sceneCenter).multiplyScalar(-this.scale);
    this.volumeMount.add(this.volume.group);
  }

  loadStage(index) {
    if (index === this.stageIndex) return;
    this.stageIndex = index;
    ({ replay: this.replay, cases: this.cases, full: this.full } = this.growth.at(index));
    this.geometry = cellGeometry(this.replay.cells);
    this.mountVolume();
  }

  changeStage(request) {
    const index = Math.max(0, Math.min(this.growth.count - 1, request));
    if (index === this.stageIndex) return;
    this.playing = false;
    this.traces = null;
    this.loadStage(index);
    this.visibleCut = undefined;
    this.moveSlice(0);
    this.restoreTrackedCell();
    this.setFrame(this.frame);
  }

  restoreTrackedCell() {
    const found = this.replay.cells.findIndex((cell) => cell.id === this.trackedId);
    this.select(found < 0 ? this.replay.coreIndex : found, true);
  }

  makeController(index) {
    const target = this.renderer.xr.getController(index);
    const geometry = new BufferGeometry().setAttribute("position", new Float32BufferAttribute([0, 0, 0, 0, 0, -1], 3));
    const line = new Line(geometry, new LineBasicMaterial({ color: "#7cd8e3" }));
    line.scale.z = RAY_LENGTH_M;
    // Irrespective of the ray endpoint, its unit-length bounds must not cull the pointer.
    line.frustumCulled = false;
    target.add(line);
    this.scene.add(target);
    const controller = { target, line, source: null };
    target.addEventListener("connected", (event) => {
      controller.source = event.data;
    });
    target.addEventListener("disconnected", () => {
      controller.source = null;
    });
    target.addEventListener("select", () => this.trigger(controller));
    return controller;
  }

  async start(session, selection, frame, comparison, stageIndex, cellId) {
    this.session = session;
    this.failure = null;
    if (this.growth) this.loadStage(stageIndex);
    this.trackedId = cellId ?? this.replay.cells[selection].id;
    this.selected = selection;
    this.frame = frame;
    this.comparison = comparison;
    this.showFull = true;
    this.playing = false;
    this.axis = "Z";
    this.cut = 0;
    this.lastTick = undefined;
    this.nextProbe = 0;
    this.workspace.visible = false;
    this.traces = null;
    this.orientSlice();
    this.restoreTrackedCell();
    this.setFrame(frame);

    session.addEventListener("end", () => this.finish(), { once: true });
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType("local");
    this.renderer.setScissorTest(false);
    try {
      await this.renderer.xr.setSession(session);
    } catch (error) {
      await session.end().catch(() => {});
      this.finish();
      throw error;
    }
    this.renderer.xr.setFoveation(0.75);
    this.renderer.setAnimationLoop((now, xrFrame) => {
      try {
        this.render(now, xrFrame);
      } catch (error) {
        this.failure = error;
        this.renderer.setAnimationLoop(null);
        this.session?.end().catch(() => this.finish());
      }
    });
  }

  finish() {
    if (!this.session) return;
    this.session = null;
    this.renderer.setAnimationLoop(null);
    this.renderer.xr.enabled = false;
    this.workspace.visible = false;
    this.afterEnd(this.failure);
  }

  get reference() { return this.cases[this.comparison]; }
  get shown() { return this.showFull ? this.full : this.reference; }

  place(xrFrame) {
    const space = this.renderer.xr.getReferenceSpace();
    const pose = space && xrFrame.getViewerPose(space);
    if (!pose) return;
    const { position, orientation } = pose.transform;
    const headRotation = new Quaternion(orientation.x, orientation.y, orientation.z, orientation.w);
    const forward = new Vector3(0, 0, -1).applyQuaternion(headRotation);
    forward.y = 0;
    if (forward.lengthSq() < 1e-5) forward.set(0, 0, -1);
    forward.normalize();
    this.workspace.position.set(position.x, position.y - 0.13, position.z).addScaledVector(forward, 1.32);
    this.workspace.rotation.y = Math.atan2(-forward.x, -forward.z);
    this.workspace.visible = true;
    this.volume.syncPlane();
    this.workspace.updateWorldMatrix(true, true);
  }

  render(now, xrFrame) {
    if (!xrFrame || !this.session) return;
    if (!this.workspace.visible) this.place(xrFrame);
    const dt = this.lastTick === undefined ? 0 : Math.min(0.04, (now - this.lastTick) / 1000);
    this.lastTick = now;
    if (this.workspace.visible) {
      const stick = this.controllers
        .map(({ source }) => source?.gamepad?.axes[3] ?? 0)
        .find((value) => Math.abs(value) > 0.27);
      if (stick !== undefined && dt > 0) {
        this.moveSlice(-Math.sign(stick) * (Math.abs(stick) - 0.27) / 0.73 * 90 * dt);
      }
      if (this.playing) {
        const interval = this.replay.timeSeconds[1] * 8000;
        const frame = Math.min(this.replay.timeSeconds.length - 1, this.playFrom + Math.floor((now - this.playEpoch) / interval));
        if (frame !== this.frame) this.setFrame(frame);
        if (frame === this.replay.timeSeconds.length - 1) {
          this.playing = false;
          this.redraw();
        }
      }
      if (now >= this.nextProbe) {
        this.nextProbe = now + 42;
        this.controllers.forEach((controller) => {
          if (!controller.source || !controller.target.visible) return;
          const hit = this.hit(controller);
          controller.line.scale.z = hit?.distance ?? RAY_LENGTH_M;
          controller.line.material.color.set(hit ? "#ffd785" : "#7cd8e3");
        });
      }
    }
    this.renderer.render(this.scene, this.camera);
  }

  hit(controller) {
    controller.target.updateWorldMatrix(true, false);
    this.origin.setFromMatrixPosition(controller.target.matrixWorld);
    this.direction.set(0, 0, -1).transformDirection(controller.target.matrixWorld);
    this.ray.set(this.origin, this.direction);
    this.ray.far = RAY_LENGTH_M;

    const panel = this.panel.hit(this.ray);
    const cell = this.volume.hit(this.ray);
    return panel && (!cell || panel.distance < cell.distance) ? panel : cell;
  }

  trigger(controller) {
    if (!this.workspace.visible) return;
    const hit = this.hit(controller);
    if (hit?.index !== undefined) this.select(hit.index);
    else if (hit?.action) this.applyControl(hit.action, hit.fraction);
  }

  moveSlice(change) {
    const { min, max } = this.geometry.bounds[AXES[this.axis]];
    this.cut = Math.max(min, Math.min(max, this.cut + change));
    const visible = Math.round(this.cut);
    if (this.visibleCut === visible) return;
    this.visibleCut = visible;
    this.volume.setSlice(this.axis, visible);
    this.redraw();
  }

  orientSlice() {
    const axis = AXES[this.axis];
    this.volumeMount.quaternion.setFromUnitVectors(new Vector3().setComponent(axis, 1), FRONT);
    this.visibleCut = undefined;
    this.cut = this.sceneCenter.getComponent(axis) + 3;
    this.moveSlice(0);
  }

  setFrame(index) {
    this.frame = Math.max(0, Math.min(this.replay.timeSeconds.length - 1, index));
    this.volume.setVoltages(this.shown.history[this.frame]);
    this.redraw();
  }

  select(index, preserveTracking = false) {
    this.selected = index;
    if (!preserveTracking) this.trackedId = this.replay.cells[index].id;
    this.traces = [this.reference, this.full].map((entry) => entry.history.map((frame) => frame[index]));
    this.volume.select(index, this.shown.neighbors[index], true);
    this.redraw();
  }

  redraw() {
    if (!this.traces) return;
    this.panel.draw({
      cellId: this.replay.cells[this.selected].id,
      reference: this.reference.name,
      shown: this.shown.name,
      leftMv: this.traces[0][this.frame],
      rightMv: this.traces[1][this.frame],
      times: this.replay.timeSeconds,
      traces: this.traces,
      frame: this.frame,
      axis: this.axis,
      cut: this.visibleCut,
      playing: this.playing,
      edgeCount: this.shown.neighbors[this.selected].length,
      stage: this.growth && {
        index: this.stageIndex,
        count: this.growth.count,
        time: growthLabel(this.replay.source.time),
        cellCount: this.replay.cells.length,
        missingId: this.replay.cells[this.selected].id === this.trackedId ? null : this.trackedId,
      },
    });
  }

  applyControl(action, fraction) {
    switch (action) {
      case "play":
        this.playing = !this.playing;
        if (this.playing) {
          if (this.frame === this.replay.timeSeconds.length - 1) this.setFrame(0);
          this.playFrom = this.frame;
          this.playEpoch = this.lastTick ?? performance.now();
        }
        this.redraw();
        break;
      case "back":
      case "next":
        this.playing = false;
        this.setFrame(this.frame + (action === "next" ? 1 : -1));
        break;
      case "core":
        this.select(this.replay.coreIndex);
        this.orientSlice();
        break;
      case "slice-back":
      case "slice-next":
        this.moveSlice(action === "slice-next" ? SLICE_STEP_UM : -SLICE_STEP_UM);
        break;
      case "axis":
        this.axis = AXIS_ORDER[(AXIS_ORDER.indexOf(this.axis) + 1) % AXIS_ORDER.length];
        this.orientSlice();
        break;
      case "center":
        this.orientSlice();
        break;
      case "graph":
        this.showFull = !this.showFull;
        this.setFrame(this.frame);
        this.select(this.selected, true);
        break;
      case "comparison":
        this.comparison = COMPARISON_ORDER[(COMPARISON_ORDER.indexOf(this.comparison) + 1) % COMPARISON_ORDER.length];
        this.select(this.selected);
        this.setFrame(this.frame);
        break;
      case "whole":
        this.moveSlice(this.geometry.bounds[AXES[this.axis]].max - this.cut);
        break;
      case "stage-back":
        this.changeStage(this.stageIndex - 1);
        break;
      case "stage-next":
        this.changeStage(this.stageIndex + 1);
        break;
      case "stage-scrub":
        this.changeStage(Math.round(fraction * (this.growth.count - 1)));
        break;
      case "exit":
        this.session?.end().catch((error) => this.onFailure(error));
        break;
    }
  }
}
