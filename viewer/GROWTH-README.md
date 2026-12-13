# Growing PhysiCell spheroid on Quest

Open index.html in a desktop browser or use START-QUEST.cmd for USB preview.
The launcher prints the localhost address to open in Quest Browser. Select
**Enter VR**. If multiple headsets are connected, choose the one you will wear.
Keep the launcher open during testing, then use Ctrl+C to close its USB route.

## Controls in VR

- Point and press the trigger on the **Growth** timeline to jump to a saved
  stage. **− Stage** and **+ Stage** step through the same snapshots.
- Push the thumbstick up or down to move the slice. Use **Axis** to change
  direction, **Center slice** to return to the middle, or **Show whole**.
- Point at a cell and pull the trigger to see both voltage traces and
  highlight its modeled connections. Its PhysiCell ID stays selected across
  growth stages when present. If it is absent, the panel says which ID is
  missing and shows the current core cell until the selected ID reappears.
- **Switch 3D view** toggles the coupled graph and uncoupled control.
  **Play** and the step buttons run the short electrical replay at the current
  growth stage.

## What the replay represents

The nine stages are saved from the official PhysiCell 1.14.2 tumor–immune
example, configured for a 90 µm initial spheroid in a 360 µm cubic domain,
seed 713, and a first-day run with outputs at 0, 3, …, 24 simulated hours.
Cell counts grow from 859 to 1,968. The display uses a constant geometry scale
and the source positions and volumes. The sampled geometry changes between
stages, retaining the original IDs. New IDs have no asserted parent links.

Each stage has a separate 800 ms electrical replay. The same number of cells
at the negative X surface start depolarized at each stage. Candidate edges
are inferred from sphere radii and distances at the current geometry. Moving
the visual slice reveals cells without changing their electrical graph. The
coupled and uncoupled traces are passive circuit outputs under these assumptions.
They represent a comparison of voltage spread across saved growth stages.
Live voltage continuity through divisions and feedback from voltage to growth
would require subsequent models.

## Rebuild

Follow the main spheroid README for the pinned PhysiCell checkout, runtime
dependencies and browser bundler. Run the sample with the growth configuration.

~~~sh
python3 /path/to/spheroid/prepare_snapshot.py config/PhysiCell_settings.xml config/stage-zero.xml
mkdir -p growth
python3 /path/to/spheroid/prepare_growth.py config/stage-zero.xml config/growth.xml
./cancer_immune_3D config/growth.xml
~~~

With the saved growth XML files and their matching cell MAT files together,
run from the spheroid source directory.

~~~sh
python generate_growth.py /path/to/PhysiCell/growth /path/to/growth-replay.json
node build.mjs /path/to/growth-replay.json /path/to/index.html
~~~

The growth data include snapshot checksums, exact PhysiCell cell IDs, stage
times, sphere sizes, and separate electrical sample times. Each coupled trace
matrix is stored frame first, then cell index, as base64-encoded little-endian
unsigned 16-bit values. Convert each value by multiplying by 0.001 mV and
adding −70 mV. The uncoupled controls use the saved seed trace for the seeded
cells and −70 mV for the other cells.

## Optional desktop receipts

The [pinned LeanBio checker](https://github.com/fractastical/leanbio/blob/c600b2f4d414cba824a276fac051df9ca512ad16/scripts/spheroid/check-replay.mjs)
evaluates the saved samples on the full contact graph at each growth stage.
The [uncoupled receipt generator](check-uncoupled-growth.mjs) uses the viewer's
own replay decoder to evaluate the zero-edge control with the same checker.
The build binds both receipts to the exact replay SHA-256 and checks their
stage identities, graph and sample dimensions. It also checks the snapshot
and viewer decoder hashes for the uncoupled receipt. The desktop viewer
shows each graph's available verdicts as the selected stage changes.

The collaborator ZIP includes the matching replay and both receipts under
`data/`. To regenerate the receipts, use the same replay bytes and keep the
pinned LeanBio scripts' original line endings. Run these commands from the
spheroid source directory:

~~~sh
node /path/to/leanbio/scripts/spheroid/check-replay.mjs /output/growth-replay.json \
  --checker /path/to/leanbio/scripts/spheroid/bioelectric-check.mjs \
  --tolerance-mv 0.002 --out /output/growth-coupled-receipt.json
node check-uncoupled-growth.mjs /output/growth-replay.json . /path/to/leanbio \
  /output/growth-uncoupled-receipt.json
node build.mjs /output/growth-replay.json /output/index.html \
  --lean-verdicts /output/growth-coupled-receipt.json \
  --uncoupled-growth-receipt /output/growth-uncoupled-receipt.json
~~~

For the nine growth stages in the collaborator bundle, all 459 saved
full-graph frames stayed within the voltage envelope. The largest
whole-spheroid mean-decay residual was 0.000433 mV at the 3-hour stage,
below the 0.002 mV check tolerance. The uncoupled control also passed RC1 and
RC2 at all nine stages. RC3 found zero departure across 604,095 initially
resting cell readings, and it flagged a deliberately injected 0.010 mV shift.
The simulation sets initially resting uncoupled cells to rest by construction.
Each check covers a separate 800 ms replay on one saved geometry. The viewer
shows these verdicts on desktop.

## Optional HMT-3522 measurements

The desktop preview can include a separate measured-data section for Urazaev
and colleagues’ Figure 2A. Download the Table S1 workbook from the
[study’s supplementary materials](https://pmc.ncbi.nlm.nih.gov/articles/PMC10651101/).
With `openpyxl` installed, generate the fragment locally from the downloaded file.

~~~sh
python prepare_hmt_study.py /path/to/joces-137-260924-TableS1.xlsx /path/to/hmt-study.html
node build.mjs /path/to/growth-replay.json /path/to/index.html /path/to/hmt-study.html
~~~

The fragment shows numeric workbook entries and descriptive means, with a note
about the differing caption counts. The study section and simulated replay have
independent data. The workbook does not provide a join between measurements and
3D cell positions, or between rows and biological replicates. Keep the workbook,
the generated fragment, and the bundled study preview in local build storage.
