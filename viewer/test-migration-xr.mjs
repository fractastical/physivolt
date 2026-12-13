import assert from "node:assert/strict";
import { test } from "node:test";
import { Group, Scene } from "three";
import { MigrationXR } from "./migration-xr.js";

test("immersive playback mounts the desktop geometry and restores it when VR ends", async (t) => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({}) }) };
  t.after(() => { globalThis.document = previous; });

  const scene = new Scene();
  const volume = { group: new Group(), syncPlane() {} };
  const trail = new Group();
  scene.add(volume.group, trail);
  const controllers = [new Group(), new Group()];
  let assignedSession;
  let stopped = false;
  const view = {
    scenes: [scene], panels: [volume], trail, extent: 200,
    renderer: {
      xr: { getController: (i) => controllers[i], setReferenceSpaceType() {},
        async setSession(session) { assignedSession = session; }, setFoveation() {} },
      setScissorTest() {}, setAnimationLoop() {},
    },
  };
  const xr = new MigrationXR(view, () => {}, () => {}, () => { stopped = true; });
  const session = new EventTarget();
  await xr.start(session);
  assert.equal(assignedSession, session);
  assert.equal(trail.parent, volume.group);
  assert.notEqual(volume.group.parent, scene);
  assert.ok(volume.group.scale.x < 0.01);
  session.dispatchEvent(new Event("end"));
  assert.equal(volume.group.parent, scene);
  assert.equal(trail.parent, scene);
  assert.equal(volume.group.scale.x, 1);
  assert.equal(view.renderer.xr.enabled, false);
  assert.equal(controllers[0].children.length, 0);
  assert.equal(stopped, true);
});
