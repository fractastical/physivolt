# PhysiVolt

Gap-junction membrane voltage on [PhysiCell](https://github.com/MathCancer/PhysiCell) tumor spheroids.

PhysiCell supplies the cells, division, diffusion, and MultiCellDS output. PhysiVolt adds the electrical contact network and a membrane-voltage ODE on those cells, writes voltage back into `Cell::custom_data`, and emits a replay JSON. Two grammar projects let oxygen, pressure, or a drug change gap-junction conductance, and let depolarization change cycle entry. The `viewer/` directory is the offline replay browser.

This is a mathematical model on simulated geometries. A Lean receipt checks that the solver stayed inside the stated ODE hypotheses. It does not show that tumor tissue obeys those equations.

## License

BSD 3-Clause. See [LICENSE](LICENSE). PhysiCell itself is a separate BSD 3-Clause project and is not included in this repository.

## What is not in this repository

- The PhysiCell engine. Clone [MathCancer/PhysiCell](https://github.com/MathCancer/PhysiCell) and check out the commit in [PHYSCELL_PIN](PHYSCELL_PIN).
- The anatomical-compiler review, source library, and manuscript. Those stay a separate research workspace. This repo is the simulator they can cite.
- Run archives of other published PhysiCell models. Those stay with the campaign that produced them.
- The Lean proofs. They live in [leanbio](https://github.com/fractastical/leanbio) (`PassiveRCNetwork`, `BioelectricMemory`).

## PhysiCell pin

Written against MathCancer/PhysiCell branch `development` at:

`49d7cc54d9367431ae3f51814621258fdbbb736d`

That commit is ahead of the 1.14.2 tag. Current `master` was later put back at the 1.14.2 tree, so a clone of `master` is the wrong base. Use `development` at the pin above.

```sh
git clone https://github.com/MathCancer/PhysiCell.git
cd PhysiCell
git checkout 49d7cc54d9367431ae3f51814621258fdbbb736d
/path/to/physivolt/scripts/install-into-physicell.sh .
make bioelectric-spheroid-sample
make                    # macOS Homebrew GCC: PHYSICELL_CPP=g++-15 make
./bioelectric_spheroid
```

Outputs land in `./output/`, including `bioelectric_replay.json` for five contact graphs: `full_3d`, `within_layers`, `edge_matched`, `degree_preserving_rewire`, and `uncoupled`.

Grammar projects, after the same install:

```sh
make load PROJ=bioelectric_hypoxia && make -j8 && ./bioelectric_hypoxia
make load PROJ=bioelectric_epi_caf && make -j8 && ./bioelectric_epi_caf
```

Details of the ODE, the grammar channels, and the ensemble driver are in [addons/PhysiVolt/README.md](addons/PhysiVolt/README.md).

## Viewer

`viewer/` builds an offline HTML replay (Three.js) from a PhysiVolt JSON file. See [viewer/README.md](viewer/README.md). The same replay can be opened in a headset; the Quest notes are in [viewer/QUEST-README.md](viewer/QUEST-README.md).

```sh
cd viewer
npm ci
node --test
```

![A person wearing a headset at the Bari symposium, with a spheroid of cells colored gold, teal, and navy beside them](viewer/bari-headset-voltage.gif)

Photograph from the Bari Onco-Bioelectricity Symposium, 11 December 2026. The spheroid is composited on the photograph, not captured from the headset display. Gold is the seeded face, teal is the voltage front, and navy is rest.

## Parity

`addons/PhysiVolt/test_parity.cpp` compares the C++ trace with an external reference fixture. Build notes are at the top of that file. It needs a PhysiCell tree because `PhysiVolt.h` includes `core/PhysiCell.h`.
