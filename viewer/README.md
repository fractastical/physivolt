# PhysiCell spheroid and voltage replay

Open OPEN-SPHEROID.html in a desktop browser. It contains the data and Three.js,
and works offline. Compare the full 3D network with the within-layer graph,
a graph with the same edge count sampled across depths, or the uncoupled control.
The views share the same camera, slice, electrical time and selected cell. Click
a cell to inspect both traces. Its neighbor buttons indicate which connections
are present on both sides. Download the replay records from the provenance panel
to recover the exact voltage samples and the graph used for each case.

## Bistable voltage comparison

Build `OPEN-BISTABLE.html` with the commands under [Bistable voltage comparison](#bistable-voltage-comparison). The prebuilt collaborator zip is not part of this repository. Choose **Bistable dynamics** under **Voltage
model**. Try the all-below-threshold start, then the mixed start. Expand the
coupling and seed-size comparison and choose **258 seeds at −20 mV · 1×
coupling**. Compare the full graph with the within-layer and matched graphs.
The cell IDs under the threshold counts jump to cells that crossed. The
orange line on each trace marks −42 mV. Slicing changes the view with all
electrical connections held fixed. **Passive spread** retains the original
replay and WebXR entry. The bistable mode is available on desktop.

The [Lean model](https://github.com/fractastical/leanbio/blob/37b99b5bb385779d5e7ed71bc14bfad1b351adac/lean/Delphi/BioelectricMemory.lean)
proves that if all voltages start strictly below the threshold, they stay
below it under the cubic dynamics and passive fixed coupling. The companion
theorem gives the corresponding guarantee for starts strictly above. The
viewer illustrates the below-threshold case on the same 859-cell geometry as
the passive experiment. Mixed starts are outside the theorem’s hypotheses.

The numerical model adds a local drift of
`−g(V − Vlow)(V − Vthreshold)(V − Vhigh)` to passive weighted voltage
differences. The equilibria are −65, −42 and −20 mV. We chose
`g = 2/1035 (mV² s)⁻¹` to match the passive model's local relaxation rate
near the low equilibrium, and inherited the 75 s⁻¹ base edge rate.
The two illustrative starts use the original 42-cell patch at −45 or
−38 mV, with the remaining cells at −65 mV. The nine sweep settings start
42, 126 or 258 cells at −20 mV and use 0.25×, 1× or 4× the base edge rate.
Larger patches include the original patch and add cells by ascending X
then cell ID, excluding the 14 core cells. Cells stay fixed and voltage has
no feedback into growth, migration or phenotype.

With 258 seeds at 1× coupling, five initially below-threshold cells crossed
in the full graph and six crossed in the single equal-edge-count sample.
The within-layer graph had zero crossings despite the largest mean core
shift (15.602 mV, compared with 13.672 mV for the full graph). At 800 ms all
cells in these three coupled cases were below threshold. This illustrates
why peak mean core shift and threshold crossing are distinct readouts.
It is a result for the specified geometry, parameters and time window.

The generator uses SciPy's sparse BDF integration with an analytic Jacobian.
It detects threshold outcomes on a 2 ms sample grid and saves browser frames
every 8 ms to 0.001 mV precision. The record includes the voltage frame data
(base64 little-endian unsigned 16-bit offsets from −65 mV), the input file
hash, and checks at tighter solver tolerances for the mixed full-graph replay
and the 258-cell, 1× comparison for both crossing graphs. Parameters and
connections are illustrative. No biological voltages were measured for this
fixture.

Build from the original viewer ZIP's `data/fixed-replay.json` or regenerate
that input as described below. The checked build used Python 3.12.10, NumPy
2.5.2 and SciPy 1.18.0.

~~~sh
python test_bistable_replay.py
python generate_bistable.py /path/to/fixed-replay.json /output/bistable-replay.json
npm ci
node --test
node build.mjs /output/bistable-replay.json /output/OPEN-BISTABLE.html
~~~

### Optional DELPHI Lean verification receipt

`build.mjs` accepts a separate `--lean-verdicts <receipt.json>` for the
fixed and growing spheroids. The viewer displays DELPHI's checks of the saved
voltage samples beside the mathematical assumptions. The
[passive RC network theorems](https://github.com/fractastical/leanbio/blob/d077319453202d7003138ca075aa805a2ed199d8/lean/Delphi/PassiveRCNetwork.lean)
cover the voltage envelope (RC1), tissue-mean decay for symmetric
coupling (RC2) and uncoupled rest invariance (RC3). BM3 checks each
bistable run for an exit from its starting side when it meets the same-side
hypothesis.

The consumer accepts schema `delphi.spheroid-lean-receipt/0.1.0`
with `replay.sha256` computed from the exact replay file bytes. Keep that
input file alongside the receipt. Passive results match by graph identity,
and bistable results match by `run_index`, run kind and graph key. The
viewer shows unavailable checks explicitly.

The offline ZIP includes a receipt generated with the
[pinned LeanBio checker](https://github.com/fractastical/leanbio/blob/c600b2f4d414cba824a276fac051df9ca512ad16/scripts/spheroid/check-replay.mjs)
and its bundled numerical evaluator. The receipt covers four passive graphs
and 11 bistable runs. Its input is the JSON from **Data and model provenance →
Download replay records**, with SHA-256
`6a267f7712fa1d5ee09e93d95c7fdc08ac2d394eb525076be001c97d9f9ed84f`.
Use the browser-exported file without resaving it. Extracting the raw inline
JSON from the earlier HTML preserves its original Windows line ending and
produces a different digest. The receipt records numerical checks against
the theorem formulas on saved simulation samples.

The build keeps the receipt separate from the replay data in the HTML.
Provide the receipt as a sidecar to the build. Plain fixed, bistable and
growth builds work without one. The [growth build](GROWTH-README.md#optional-desktop-receipts)
can use a second receipt to show checks for both graphs at the selected stage.

~~~sh
node /path/to/leanbio/scripts/spheroid/check-replay.mjs /output/physicell-spheroid-replay.json \
  --checker /path/to/leanbio/scripts/spheroid/bioelectric-check.mjs \
  --tolerance-mv 0.002 --v-thresh -42 --v-thresh -35 \
  --out /output/physicell-spheroid-replay-receipt.json
node build.mjs /output/physicell-spheroid-replay.json /output/OPEN-BISTABLE.html \
  --lean-verdicts /output/physicell-spheroid-replay-receipt.json
~~~

## Quest edition

The same page build can be served through the USB localhost launcher. See
[Quest setup and controls](QUEST-README.md). It uses the same dataset and
case definitions, with a controller-operated slice and a spatial trace panel.

The [growth edition](GROWTH-README.md) also loads saved geometry at successive PhysiCell stages and replays voltage on each stage's graph.

## U251 glioma desktop comparison

The U251 page reuses the slicer and cell inspector on a synthetic 100 µm
spheroid. The left view holds the baseline conductance. The right view can
remove the model’s pH-sensitive potassium conductance at time zero. Both start
at the same per-cell equilibrium. The test voltage then relaxes toward the
leak reversal with a 20 ms time constant. The pH profile stays fixed in both
views. All geometry, pH values, conductances and voltage traces are illustrative.

[Honasoge et al.](https://pmc.ncbi.nlm.nih.gov/articles/PMC4042621/) report
core-to-rim pH, relative voltage-sensitive fluorescence and proliferation
patterns in U251 spheroids. The study’s relative dye signal and drug exposure
provide a qualitative comparison for the simulated rim/core response.
The published assay and the simulation use different clocks. There is no
registered experimental geometry, dye-to-mV calibration, or growth model
in this example.

Build the optional page and point the desktop launcher at it. Use a shared
output directory so the two previews can link to each other.

~~~sh
node --test test-u251-model.mjs
node build.mjs --u251 /path/to/u251.html
node build.mjs /path/to/growth-replay.json /path/to/index.html --link-u251
python serve_quest.py /path/to/index.html --desktop --u251-page /path/to/u251.html
~~~

The index build also accepts the optional HMT study fragment described in the
[growth documentation](GROWTH-README.md).

## Moving spheroid desktop comparison

This case runs a motile configuration of the same PhysiCell sample. It records
tumor-cell positions and volumes, a diffusing acid-load field, and explicit
parent/daughter IDs from the simulator’s division callback. Cell centers are
interpolated between saved frames. New IDs appear at their first saved frame.
A selected cell’s path is the sum of displacements between saved centers.

The exported pH proxy is `7.4 − 1.5 × acid / (acid + 0.004)`. The scale
0.004 is illustrative. The displayed voltage is the potassium/leak equilibrium
at the cell’s local pH proxy. It uses the earlier U251 model’s conductances.
Voltage does not change how the cells grow or migrate. Neither the motion nor
the electrical layer was fit to a U251 experiment.

## Voltage through one recorded division

For the continuous desktop demo, **Play** drives the 3D geometry, voltage
colors, selected cell contacts and voltage cursor together. A slowed section
of the same simulation timeline makes the millisecond changes visible.

The default 3D colors show each cell's change from its pre-split voltage on
a fixed −4 to +4 mV scale. Daughter B uses the parent's reference. Switch
to **Voltage above rest** for the original spatial view. The trace cards
show voltage in mV in either mode. Each selected contact lists the modeled
junction current in pA. Positive current enters the selected cell.

The capture reruns the same motile PhysiCell example with seed 713. It
records cell positions and radii every 3 simulated seconds around the
66-minute division and also immediately before and after the callback.
The run reproduced parent ID 165 and new daughter ID 326. It preserved the
rest of the cells at the instant of this split. The post-split contact graph
gives daughter A two contacts and daughter B five. Positions and radii
interpolate between captures. The viewer eases the rendered separation
over 80 ms, while the voltage model changes graph at the recorded division
and at subsequent captures. The easing is a display convention.

The electrical model starts at steady state under a continuous illustrative
24 pA current to cell 112. Both daughters start at the parent's last voltage,
−56.92 mV in this run. The two daughters then evolve on the new graph.
The drive keeps the nearby voltage differences visible after the brief
division transient. PhysiCell supplies the morphology. The passive solver
uses the captured geometry to infer contacts and calculate voltage.
On a fixed contact graph, the passive circuit settles to equilibrium under
the constant drive.

### Oscillator comparison

The oscillator build adds two electrical runs to the same 39-second
PhysiCell window. Use **Electrical model** to switch at the current time
and camera position. All three modes use the same voltage colors by default.
**Next source pulse** cues the approach to a pulse. At **¼×** playback you
can inspect its spread, then switch to **Division close-up** for the split.
Click a visible cell to inspect its trace and contact currents. The visible
view covers 26 cells before division and 27 after. The solver uses the full
captured graph.

The illustrative active model uses [FitzHugh–Nagumo excitation and recovery](https://doi.org/10.1016/S0006-3495(61)86902-6).
Fast cubic voltage activation and slow recovery support a rhythm under a
constant bias applied only to cell 112. The other cells are excitable and
start at a stable rest. The coupled model uses the passive model's
capacitance, 0.75 nS junction conductance and timestamped contact graphs.
The uncoupled oscillator uses the same local dynamics with zero junction
conductance. At the recorded split, both daughters inherit both state
variables. Pulse timing, amplitude and junctions are illustrative. Voltage
does not feed back into the captured motion.

[Stimulated rat glioma recordings](https://pubmed.ncbi.nlm.nih.gov/1397096/)
motivate examining rhythmic membrane voltage. The model coefficients were
chosen to show repeated propagation and partial recruitment in this geometry.
They were not fitted to those recordings or to a spheroid experiment. The
generator records the active coefficients and exports voltage every 8 ms or
finer, on the same simulation clock as the passive trace.

To reproduce, use the already built, instrumented motile PhysiCell checkout
from the moving-spheroid example below. Run the capture helper in Linux or
WSL. It copies that checkout into a temporary directory, adds the targeted
geometry logging and stops the rerun after the window around division.

~~~sh
python3 capture_live_division.py /path/to/physicell-migration-checkout /output/capture
python generate_live_division.py /output/capture/physicell-geometry.txt /output/live-division.json
node build.mjs --division /output/live-division.json /output/OPEN-CONTINUOUS-DIVISION.html
python generate_live_division.py /output/capture/physicell-geometry.txt /output/oscillator-division.json --oscillator
node build.mjs --division /output/oscillator-division.json /output/OPEN-OSCILLATOR-COMPARISON.html --link-sandbox
node build.mjs --sandbox /output/oscillator-division.json /output/OPEN-LIVE-CELL-SANDBOX.html --link-division
~~~

Add `--growth-timeline /output/migration-replay.json` to the sandbox build to
include the full PhysiCell growth run. **24-hour growth** then opens as the
default. **Division close-up** and **Fixed layout** use the existing inputs.

The full run contains 98 saved snapshots and grows from 317 to 680 cells.
The geometry clock advances 15 PhysiCell minutes for every modeled
electrical second, at 1× playback. The controls show both clocks. Geometry
and inferred contacts refresh every 40 electrical milliseconds and at saved
frame boundaries. Positions and radii interpolate between snapshots.

**Follow two divisions** selects a lineage with two early divisions. The
inspector shows each daughter’s logged division time, first saved appearance
and inherited voltage. Handoffs occur at those appearances because the
long export supplies positions at roughly 15-minute intervals. The plot
follows the selected cell's ancestry and marks each handoff in its window.
**Fit spheroid** frames both panes at the same scale.
Move a cell in the edited pane to offset its trajectory and the trajectories
of its future daughters. Both solvers preserve their own electrical
state. Source cell 48 drives the oscillator in this capture and was chosen to
show propagation in multiple growth stages. The voltages and time-scale
mapping are illustrative.

Use **Growth time** to seek, or choose a division in the selected cell's
lineage list. A division jump selects the daughter at her first saved
appearance. The panes pause together with the preceding six electrical
seconds of traces. If the selected cell has yet to appear, the viewer
shows its ancestor at that point. Seeks replay timed position and coupling
edits. Editing after a rewind creates a new run from that point and replaces
later edits.

The growth build caches exact state checkpoints and sampled trace history for
the coupled baseline in both models. It reuses its local
`physicell-growth-seek-cache.json` while the input and solver match.
The browser recomputes from a matching checkpoint and carries on with the
live solvers after the seek. Seeking beyond the computed portion of an edited
run may take longer and can be canceled.

### Live cell sandbox

The prebuilt live-sandbox zip is not part of this repository. Build the page
with `capture_live_division.py` and `generate_live_division.py` in this
directory, then open `OPEN-LIVE-CELL-SANDBOX.html`.

**Recorded motion** uses the 39-second PhysiCell capture around the recorded
division at minute 66. Both live copies advance from −18 s through the split
to +21 s on a shared 4 ms clock. Each solver uses fourth-order Runge–Kutta
substeps no larger than 0.25 ms. The local neighborhood has 26 cells before
division and 27 after. **Fixed layout** uses the original +80 ms snapshot.
The two offline pages link to one another when built with the flags above.

Drag a visible cell on the left, or pick a cell from the list and edit its
coordinates in µm. The edited contact graph updates immediately using the
same distance rule as the replay. In recorded motion, positions and radii
interpolate between captures. The control follows that motion and each edit
adds an offset to the edited cell's path. The captured birth supplies both
daughter positions. Both receive the parent's voltage, recovery and any
edited path offset before their new contacts act on them. Both panes share
the camera, slice, selection and voltage scale. The inspector
compares voltage traces, changes in contacts and cells that cross −58 mV
after the latest source upstroke. Crossing times use each run's own source
upstroke as zero.

**Advance to 2 s before division** integrates the earlier portion before
pausing near the event. **Run daughter B demo** starts there and moves the
daughter away about 2.4 s after division, then brings her back about 7.4 s
after division. The fixed-layout version uses those times relative to the
start of its simulation. **Save run** exports the
initial settings, layout fingerprint, and timed moves and coupling changes.
**Open saved run** uses those events to recompute both traces from rest.
The record can be opened in an offline sandbox built from the same layout
and model settings.

The oscillator uses the same local equations as the replay. The live passive
mode drives its source toward −38 mV with a finite conductance so that
isolating the source still gives it a bounded equilibrium. Switching models
restarts electrical state on the edited geometry and its control in fixed
layout. Recorded motion starts a new run at the beginning of the capture.
The manual offsets affect geometry in the browser model. Positions of other
cells still come from the captured simulation. The output is illustrative.

### Snapshot-based division replay

The standalone desktop example uses the division at 66 simulated minutes in
the moving-spheroid replay. Cell 165 retains its ID as daughter A and cell
326 is daughter B. The recorded geometries at 60 and 75 minutes supply the
before and after contact graphs. For this demonstration the graph switches
at the logged division time. The saved geometry cannot resolve the instant
at which individual contacts formed. The post-division graph retains cells
already present and adds the focal daughter.

At −4 ms the parent starts at −38 mV and all other cells at −70 mV. The
passive solver advances to division, preserves survivors' voltages, and gives
both daughters the parent's last voltage. On the inferred post-division
graph, daughter A has one contact and daughter B has four. Both start at
−61.16 mV and differ most by 3.63 mV at +6.75 ms in the sampled window.
The model uses identical cell capacitances and leak conductances. Voltage
inheritance is a continuity assumption for this replay.

Use `data/migration-replay.json` from the collaborator viewer ZIP. From this
directory, with NumPy, SciPy and the browser build dependencies installed:

~~~sh
python test_division_replay.py
python generate_division.py /path/to/migration-replay.json /output/division-replay.json
node build.mjs --division /output/division-replay.json /output/OPEN-DIVISION.html
~~~

Open `OPEN-DIVISION.html`, scrub around the division, and select each
daughter to see its trace and contacts. **Slice at selected cell** reveals
the selected cell when it is hidden by the surrounding geometry.

### Regenerate the moving spheroid

After preparing the pinned cancer-immune sample in a disposable checkout, run
the following from that checkout. Keep the XML, MAT files and run log together.

~~~sh
python3 /path/to/spheroid/prepare_migration.py . /path/to/run
make -j 2
./cancer_immune_3D config/migration.xml > /path/to/run.log
~~~

From the viewer source directory, use Python with SciPy and NumPy.

~~~sh
python export_migration.py /path/to/run /path/to/run.log /output/migration-replay.json
node --test test-migration-replay.mjs
node build.mjs --migration /output/migration-replay.json /output/migration.html
node build.mjs /path/to/growth-replay.json /output/index.html --link-migration
python serve_quest.py /output/index.html --desktop --migration-page /output/migration.html
~~~

## What the comparison shows

The same passive circuit runs on a frozen 859-cell PhysiCell geometry. Each
active edge has the same assumed conductance. In every case, 42 surface cells
start at −38 mV and all others start at −70 mV.

| Electrical graph | Active edges | Peak mean change across 14 core cells | Electrical time at peak |
| --- | ---: | ---: | ---: |
| Full 3D | 3,680 | 1.387 mV | 64 ms |
| Within layers only | 2,218 | 2.107 mV | 72 ms |
| Same edge count, sampled across depths (seed 713) | 2,218 | 1.212 mV | 112 ms |
| Coupling off | 0 | 0.000 mV | — |

The core is defined before solving as all cell centers within 25% of the
maximum cell-center radius about the centroid. Each peak is taken over that
same group, at the sample time for that graph. The within-layer case retains
candidate contacts with an absolute Z difference of at most 0.01 µm. This tests
removing the connections between layers of the original geometry. The on-screen
slice has no effect on the graph used by the solver.

Eight fixed-seed samples with 2,218 edges gave peak core means between 1.103 and
1.410 mV. In this fixture the arrangement of retained edges mattered to the
result, even at equal total edge count. The samples do not control for individual
cell degree, path length, or local connectivity. The directional difference is
illustrative and depends on the contact rule, seed patch, and equal-conductance
assumption. A sparse matrix exponential independently reproduced the full and
within-layer numerical replays with a maximum difference below 0.00003 mV.

This is a simulation exchange example. A biological test would need registered
3D geometry and voltage traces from the same specimen, an estimate of sensor
sensitivity at depth, and a way to test which contacts actually conduct.
The model currently addresses voltage spread in fixed cells.

## Open the trajectories in Simularium

The .simularium files in the export folder can be loaded individually into the
[Simularium Viewer](https://simularium.allencell.org/viewer). They preserve the
PhysiCell cell IDs, XYZ positions, sphere radii and electrical times. Their
colors are binned by change from the resting voltage. The files include plots
for the central cell and the mean across the 14 core cells. Exact per-cell
voltages and modeled edges are kept in replay.json. The official reader
round-tripped every frame of each exported case.

## Regenerate

Source geometry comes from [PhysiCell 1.14.2](https://github.com/MathCancer/PhysiCell/tree/1.14.2/sample_projects/cancer_immune),
commit dbd3499250141b27600e91e501c54c46f68f2763, BSD 3-Clause. In a disposable
checkout, use Linux or WSL with Make and an OpenMP-capable C++ compiler.

~~~sh
make cancer-immune-sample
make -j 5
python3 /path/to/spheroid/prepare_snapshot.py config/PhysiCell_settings.xml config/spheroid.xml
./cancer_immune_3D config/spheroid.xml
~~~

The helper sets the initial tumor radius to 90 µm and the random seed to 713.
It shortens the run because the first snapshot suffices. Keep the generated
MultiCellDS XML and MAT files together.

In the demo source directory, install Python 3.12 dependencies in an isolated
environment and build the standalone HTML. Use a CPU PyTorch installation such
as 2.7.1 from the official CPU index. The versioned solver dependency is
[bioelectrics](https://github.com/tlcdv/bioelectrics), MIT.

~~~sh
python -m pip install "bioelectrics @ git+https://github.com/tlcdv/bioelectrics.git@7c061c5041c4a75b074f59d94235ff8cb7f24f50"
python generate_replay.py /path/to/PhysiCell/output/initial.xml /path/to/replay.json
npm ci
npm run build -- /path/to/replay.json /path/to/OPEN-SPHEROID.html
python -m pip install simulariumio==1.13.0
python export_simularium.py /path/to/replay.json /path/to/simularium
~~~

The builder embeds the Three.js MIT notice. The JSON records input checksums,
source time and units, model parameters, the analytic check, and topology
comparisons. Source cell IDs are strings. Each edge and replay column uses an
index into the stable, sorted cells array. Browser voltages are rounded to
0.001 mV. The Simularium exporter uses the official Apache-licensed I/O library.
