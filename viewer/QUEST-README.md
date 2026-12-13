# PhysiCell spheroid on Quest

This is a WebXR replay of a fixed 859-cell PhysiCell spheroid. The scene and
trace panel use the same numerical records as the desktop viewer, with
simulated voltages and assumed electrical connections.

## Test over USB

1. Connect the Quest to this computer over USB. Developer Mode and the
   Quest's USB debugging authorization are needed for the local preview.
2. On the computer, run **START-QUEST.cmd** from this folder. If more than one
   Android device is connected, select the Quest you will wear.
3. Open the exact localhost URL printed by the launcher in **Quest Browser**,
   then choose **Enter VR**. Keep the launcher open while testing.
4. Exit VR when done. Press Ctrl+C in the launcher to stop the server and
   remove its USB port mapping.

The launcher serves only this page on the computer's loopback interface and
uses a serial-scoped USB reverse mapping. An existing trusted HTTPS site can
also serve index.html as-is. The file includes its scripts and replay data.
The Quest does not need an application install.

## In VR

- Point at a cell and press either controller's trigger. The panel shows the
  cell's PhysiCell ID, its two voltage traces and the current voltages.
  The selected cell and its modeled neighbors are highlighted in the spheroid.
- Push a controller thumbstick up or down to move the slice. The **− Slice**
  and **+ Slice** buttons move it in 7 µm steps. **Axis** changes the slice
  orientation and **Center slice** returns to the center.
- **Switch 3D view** shows the full graph or the selected reference graph.
  **Change comparison** cycles the within-layer, same-edge-count and
  uncoupled replays. The panel plots both traces while the scene shows the
  active graph.
- **Core cell** finds the cell nearest the center. **Play** runs the replay
  slowly, and **− 1 step** and **+ 1 step** step it one saved sample at a time.

The first-session scene is placed in front of where you look when entering VR.
Turn your head toward the scene or move physically to inspect it from another
angle. The model uses Touch-style controller rays and thumbsticks.

The [Meta browser debugging guide](https://developers.meta.com/vr/documentation/web/browser-remote-debugging/)
describes the USB localhost route. The separate desktop replay and Simularium
exports continue to use the underlying numeric data.

## Moving spheroid in VR

The standalone `migration.html` build also supports WebXR. Serve it as the
entry page in the serial-scoped USB launcher, open the printed URL in Quest
Browser, and press **Enter VR**.

~~~sh
python serve_quest.py /output/migration.html --serial <selected-Quest-serial>
~~~

Point and pull the trigger to select a cell or use the panel. The thumbstick
slices the tissue. The panel plays or scrubs the growth timeline, finds the
next division, follows the daughter, and switches between voltage and pH.
The timeline and selected cell carry over from desktop when entering VR
on the same browser page.
