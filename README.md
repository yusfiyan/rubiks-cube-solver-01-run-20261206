# rubiks-cube-solver-01-run-20261206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/yusfiyan/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/yusfiyan/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A from-scratch Kociemba two-phase Rubik's Cube solver in a single dependency-free `main.ts` (Node 22). It reads `/input/<id>/cube.txt` for the 10 cubes of a set and writes `/output/<id>/solution.txt` for each: a move string in the half-turn metric, as short as the search can make it.

How it works:

- Cubie model (corners + edges with orientation) derived from the competition's facelet format, cross-checked against the kit's cube model on 500 random move sequences plus all 18 single moves.
- Coordinates: twist (2187), flip (2048), slice (495), corner permutation (40320), UD-edge permutation (40320) and slice-edge permutation (24), with move tables built from representative cubes and BFS pruning tables.
- Phase 1 is guided by the true combined distances of the (slice, twist), (slice, flip) and (twist, flip) coordinate pairs — much stronger than the separate single-coordinate distances (it cuts the phase-1 enumeration roughly threefold).
- Phase 2 is guided by the true combined distances of the (corner-perm, slice-perm) and (UD-edge-perm, slice-perm) pairs.
- The search enumerates phase-1 solutions by iterative deepening (to depth 12) and, at each leaf, tries phase 2 for every depth that could still beat the best total found, so the U/D axis is solved to completion on ordinary cubes; then the F/B and R/L axes are tried with the remaining node budget, keeping the shortest solution on any axis.
- The edge array is rebuilt from the path only at phase-1 leaves instead of being maintained at every node, roughly doubling search speed.
- Every budget is a node count, never the wall clock, so two runs write byte-identical outputs.

Practice score (kit scorer, practice set): **697,332 / 1,000,000** — solutions of 19, 20, 19, 20, 19, 19, 20, 18, 19, 18 moves, in 15.4 s of the 60 s wall budget. The house baseline (two-phase 1.0.0) scores 585,405 on the same set; the previous run's entry scored 610,892.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`RUBIKS_NODE_BUDGET` sets the per-cube node budget (default 26000000). `RUBIKS_VERBOSE=1` prints each cube's move count and node use; `RUBIKS_SELFTEST=1` runs the internal consistency checks instead of solving.

SPDX-License-Identifier: MIT
