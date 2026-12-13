import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace } from "three";
import { paintTrace } from "./trace.js";

const WIDTH = 1000;
const STATIC_HEIGHT = 850;
const GROWTH_HEIGHT = 1010;
const INK = "#14273b";
const MUTED = "#465b6e";

export class XrPanel {
  constructor(hasGrowth) {
    this.height = hasGrowth ? GROWTH_HEIGHT : STATIC_HEIGHT;
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = this.height;
    this.ctx = canvas.getContext("2d");
    this.texture = new CanvasTexture(canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.mesh = new Mesh(
      new PlaneGeometry(0.78, 0.78 * (this.height / WIDTH)),
      new MeshBasicMaterial({ map: this.texture, toneMapped: false }),
    );
    this.mesh.position.set(0.35, 0, 0);
    this.controls = [];
  }

  text(value, x, y, size, color = INK, weight = 500) {
    this.ctx.font = weight + " " + size + "px Segoe UI, sans-serif";
    this.ctx.textAlign = "left";
    this.ctx.fillStyle = color;
    this.ctx.fillText(value, x, y);
  }

  control(label, x, y, width, height, action, emphasized = false) {
    const ctx = this.ctx;
    ctx.fillStyle = emphasized ? "#075f65" : "#e7eef4";
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, 13);
    ctx.fill();
    ctx.font = "650 32px Segoe UI, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = emphasized ? "#ffffff" : INK;
    ctx.fillText(label, x + width / 2, y + height / 2 + 11);
    this.controls.push({ x, y, width, height, action });
  }

  hit(ray) {
    const hit = ray.intersectObject(this.mesh, false)[0];
    if (!hit?.uv) return null;
    const x = hit.uv.x * WIDTH;
    const y = (1 - hit.uv.y) * this.height;
    const control = this.controls.find((item) =>
      x >= item.x && x <= item.x + item.width && y >= item.y && y <= item.y + item.height);
    return { distance: hit.distance, action: control?.action, fraction: control ? (x - control.x) / control.width : 0 };
  }

  draw(state) {
    const ctx = this.ctx;
    this.controls = [];
    ctx.fillStyle = "#f8fbfd";
    ctx.fillRect(0, 0, WIDTH, this.height);
    ctx.fillStyle = "#dbe7ed";
    ctx.fillRect(0, 0, WIDTH, 10);

    this.text("Cell " + state.cellId, 42, 73, 55, INK, 750);
    this.text("Point + trigger to select · thumbstick up/down to slice", 42, 117, 30, MUTED);
    this.text(state.reference + "  " + state.leftMv.toFixed(3) + " mV", 42, 176, 34, "#53647d", 650);
    this.text("Full 3D  " + state.rightMv.toFixed(3) + " mV", 535, 176, 34, "#087d78", 650);
    ctx.save();
    ctx.translate(35, 202);
    ctx.scale(2, 2);
    paintTrace(ctx, 465, 131, state.times, state.traces, state.frame);
    ctx.restore();

    this.text("Electrical time  " + Math.round(state.times[state.frame] * 1000) + " ms", 42, 493, 31, INK, 650);
    this.text(state.edgeCount + " shown neighbors · assumed links", 490, 493, 29, MUTED);
    this.control(state.playing ? "Pause" : "Play", 42, 513, 161, 63, "play", true);
    this.control("− 1 step", 217, 513, 188, 63, "back");
    this.control("+ 1 step", 419, 513, 188, 63, "next");
    this.control("Core cell", 621, 513, 337, 63, "core");

    this.text("Slice  " + state.axis + " ≤ " + Math.round(state.cut) + " µm", 42, 627, 31, INK, 650);
    this.text("Shown in 3D  " + state.shown, 490, 627, 29, MUTED);
    this.control("− Slice", 42, 646, 187, 63, "slice-back");
    this.control("+ Slice", 243, 646, 187, 63, "slice-next");
    this.control("Axis " + state.axis, 444, 646, 180, 63, "axis");
    this.control("Center slice", 638, 646, 320, 63, "center");

    this.control("Switch 3D view", 42, 731, 309, 68, "graph", true);
    if (state.stage) this.control("Show whole", 365, 731, 374, 68, "whole");
    else this.control("Change comparison", 365, 731, 374, 68, "comparison");
    this.control("Exit VR", 753, 731, 205, 68, "exit");
    if (state.stage) this.drawGrowth(state.stage);
    this.texture.needsUpdate = true;
  }

  drawGrowth(stage) {
    this.text("Growth  " + stage.time + " · " + stage.cellCount.toLocaleString() + " cells",
      42, 848, 37, INK, 700);
    this.text(stage.missingId ? "Cell " + stage.missingId + " absent · showing core" :
      "Saved stage " + (stage.index + 1) + " / " + stage.count,
      42, 886, 29, MUTED);
    this.control("− Stage", 42, 902, 165, 69, "stage-back");
    this.control("+ Stage", 793, 902, 165, 69, "stage-next");
    const x = 225, y = 903, width = 550, height = 69;
    this.control("", x, y, width, height, "stage-scrub");
    const ctx = this.ctx;
    ctx.fillStyle = "#9cb0c2";
    ctx.fillRect(x + 12, y + height / 2 - 2, width - 24, 4);
    for (let i = 0; i < stage.count; i++) {
      ctx.fillStyle = i === stage.index ? "#087d78" : "#5e758d";
      const center = x + 12 + i * (width - 24) / (stage.count - 1);
      ctx.beginPath();
      ctx.arc(center, y + height / 2, i === stage.index ? 12 : 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
