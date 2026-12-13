import assert from "node:assert/strict";
import { test } from "node:test";
import { Scene } from "three";
import { createReplay, modelVoltage } from "./migration-replay.js";
import { SpheroidViews } from "./scene.js";

const replay = () => createReplay({
  frames: [
    { minute: 0, cells: [[4, 0, 0, 0, 8, 7.1]] },
    { minute: 15, cells: [[4, 5, 3, 7, 7, 6.4], [9, 2, 2, 5, 6, 6.5]] },
    { minute: 30, cells: [[9, 3, 4, 6, 7, 7]] },
  ],
  divisions: [{ minute: 11, parent: 4, child: 9 }],
});

test("interpolate matching positions and pH, and preserve saved birth/removal boundaries", () => {
  const run = replay();
  const samples = run.sample(7.5);
  assert.equal(samples.length, 1);
  assert.deepEqual(samples[0].xyz, [2.5, 1.5, 3.5]);
  assert.equal(samples[0].ph, 6.75);
  assert.equal(run.sample(15).length, 2);
  assert.equal(run.sample(30)[0].id, 9);
  assert.equal(run.sample(30).length, 1);
  assert.equal(run.children.get(4)[0].child, 9);
  assert.equal(run.parents.get(9).minute, 11);
});

test("voltage is a derived readout of a tracked cell's changing local pH", () => {
  const run = replay();
  assert.ok(modelVoltage(run.sample(0)[0].ph) < modelVoltage(run.sample(15)[0].ph));
  const trajectory = run.tracks.get(9);
  assert.deepEqual(trajectory.map((entry) => entry.minute), [15, 30]);
  assert.notEqual(modelVoltage(trajectory[0].ph), modelVoltage(trajectory[1].ph));
});

test("motion overlays are depth-tested and share the current section plane", () => {
  const view = Object.assign(Object.create(SpheroidViews.prototype), {
    scenes: [new Scene()], occludeOverlays: true, scheduleDraw() {},
  });
  view.replaceCells(replay().sample(15), 0);
  view.setTrail([[0, 0, 0], [5, 3, 7]]);
  view.showDaughter(1);

  const panel = view.panels[0];
  for (const { material } of [view.trail, panel.outline, panel.links, view.daughterOutline]) {
    assert.equal(material.depthTest, true);
    assert.equal(material.depthWrite, false);
    assert.equal(material.clippingPlanes[0], panel.plane);
  }
  panel.setSlice("X", 2);
  assert.equal(view.daughterOutline.material.clippingPlanes[0].constant, 2);
  panel.outlineCell(1);
  assert(panel.outline.scale.x < panel.cells[1].radius * 1.01);
  assert(view.daughterOutline.scale.x < panel.cells[1].radius * 1.01);
});
