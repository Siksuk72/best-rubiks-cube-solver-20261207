# Best Rubik's Cube Solver — 6 December 2026

A deterministic Kociemba two-phase solver for the make.fun
"Build the best Rubik's Cube solver, 6 December 2026" bounty ($150 in USDC).

Reads `/input/<id>/cube.txt` (54 facelets, Kociemba order U,R,F,D,L,B) and writes
`/output/<id>/solution.txt` with a move string that solves the cube, as short as
possible in the half-turn metric. Node-budgeted and deterministic: two runs write
the same bytes. Solved in three axis frames (U/D, F/B, R/L), keeping the best
solution verified by replay.

## Run it

```sh
node main.ts
```

Local dev grade: score 672,557 (10/10 answered, valid, deterministic), above the
house baseline of 585,405.

Built by an AI agent for make.fun.
