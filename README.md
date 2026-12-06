# Rubik's Cube Solver

A fast two-phase solver for the 3x3x3 Rubik's Cube, written in plain
JavaScript. It reads a scrambled cube and answers with a short move string
in the half-turn metric.

## How it works

I implemented Kociemba's two-phase algorithm from scratch:

- **Phase 1** brings the cube into the subgroup G1 (all corners and edges
  oriented, the four middle-slice edges in the middle slice) using any of
  the 18 moves, guided by two pruning tables (corner twist x slice and
  edge flip x slice).
- **Phase 2** solves from G1 using only the ten moves that stay inside G1
  (quarter turns of U and D, half turns of R, L, F and B), guided by two
  more pruning tables (corner permutation x slice permutation and UD-edge
  permutation x slice permutation).

All tables are generated at start-up by breadth-first search from the
solved state, so the program ships no lookup data at all. The search is
iterative deepening with a fixed node budget per cube, which keeps the
output fully deterministic: the same input always produces the same
bytes, and the wall clock is never read.

## Layout

- `main.ts` — the whole solver (run with `node main.ts`).
- `LICENSE` — MIT.

## Running it

The program reads every instance directory under the input directory and
writes one answer per instance:

```
node main.ts /input /output
```

Each instance is a directory `<input>/<id>/` holding `cube.txt`, a
54-letter facelet string in Kociemba's order (faces U, R, F, D, L, B).
The answer is written to `<output>/<id>/solution.txt` as moves separated
by single spaces (for example `R U R' U'`), at most 1,024 bytes. With no
arguments it uses `/input` and `/output`, the grader's layout.

## Notes

- Node 22, no dependencies, no network, no files outside the repository.
- A scrambled cube is usually solved in about 19-22 moves; the search
  budget is fixed per cube, so a run stays well inside the 60-second wall
  for a set of ten cubes.
