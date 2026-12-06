// Rubik's Cube solver: a two-phase solver written from scratch.
//
// Usage: node main.ts [inputDir] [outputDir]
//   Defaults: /input and /output (the grader's layout).
//   Each instance is a directory <inputDir>/<id>/ holding cube.txt, a 54-letter
//   facelet string in Kociemba's order (faces U, R, F, D, L, B). The answer for
//   each instance is written to <outputDir>/<id>/solution.txt as a move string
//   (moves separated by single spaces, half-turn metric).
//
// Method: Kociemba's two-phase algorithm.
//   Phase 1 brings the cube into the subgroup G1 (all corners and edges
//   oriented, the four middle-slice edges in the middle slice) using any of
//   the 18 moves, guided by two pruning tables (twist x slice, flip x slice).
//   Phase 2 solves from G1 using only the 10 moves that stay inside G1
//   (quarter turns of U and D, half turns of R, L, F and B), guided by two
//   pruning tables (corner permutation x slice permutation, UD-edge
//   permutation x slice permutation). All tables are generated at start-up
//   by breadth-first search from the solved state, so the program ships no
//   lookup data at all. The search is iterative deepening with a fixed
//   node budget per cube, so the output is fully deterministic: the same
//   input always produces the same bytes, and the wall clock is never read.

import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';

// ---------------------------------------------------------------- cube model
// Faces U, R, F, D, L, B. Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB.
// Edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const FACES = 'URFDLB';
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7;
const FR = 8, FL = 9, BL = 10, BR = 11;

// The six clockwise quarter turns, as cubie permutations and orientation
// deltas. newCp[to] = cp[m.cp[to]] and newCo[to] = (co[m.cp[to]] + m.co[to]) % 3
// (and likewise for edges, mod 2): the cubie now at position `to` came from
// position m.cp[to].
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// The 18 moves: move number m = face * 3 + power (0 quarter, 1 half, 2 counter).
// Each is the basic turn of its face applied power + 1 times.
function composeMove(face, times) {
  let cp = [0, 1, 2, 3, 4, 5, 6, 7];
  let co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const b = BASIC[face];
  for (let k = 0; k < times; k++) {
    const ncp = new Array(8), nco = new Array(8);
    for (let i = 0; i < 8; i++) { ncp[i] = cp[b.cp[i]]; nco[i] = (co[b.cp[i]] + b.co[i]) % 3; }
    const nep = new Array(12), neo = new Array(12);
    for (let i = 0; i < 12; i++) { nep[i] = ep[b.ep[i]]; neo[i] = (eo[b.ep[i]] + b.eo[i]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  return { cp, co, ep, eo };
}
const M18 = [];
for (let face = 0; face < 6; face++) for (let p = 0; p < 3; p++) M18.push(composeMove(face, p + 1));

// Apply move m to a cubie state, writing into the provided output arrays.
function applyMove(cp, co, ep, eo, m, ocp, oco, oep, oeo) {
  const mv = M18[m];
  for (let i = 0; i < 8; i++) { ocp[i] = cp[mv.cp[i]]; oco[i] = (co[mv.cp[i]] + mv.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { oep[i] = ep[mv.ep[i]]; oeo[i] = (eo[mv.ep[i]] + mv.eo[i]) % 2; }
}

// Facelet tables: which facelet of the string belongs to each cubie position.
const fidx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)], [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)], [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)], [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)], [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)], [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)], [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)], [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Parse a 54-letter facelet string into a cubie state, or null if invalid.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800];
const POW3 = [1, 3, 9, 27, 81, 243, 729];
const POW2 = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024];
const C = [];
for (let n = 0; n <= 12; n++) {
  C.push(new Array(13).fill(0));
  C[n][0] = 1;
  for (let k = 1; k <= n; k++) C[n][k] = C[n - 1][k - 1] + C[n - 1][k];
}

// Corner twist: base-3 number of co[0..6]; co[7] follows from the sum mod 3.
function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t += co[i] * POW3[6 - i]; return t; }
function coFromTwist(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; t = (t / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
// Edge flip: base-2 number of eo[0..10]; eo[11] follows from the parity.
function flipOf(eo) { let x = 0; for (let i = 0; i < 11; i++) x += eo[i] * POW2[10 - i]; return x; }
function eoFromFlip(x) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = x & 1; x >>= 1; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
// Slice (phase 1): rank of the positions of the four middle-slice edges
// (FR, FL, BL, BR) among the twelve edge positions, complemented so the
// solved cube (slice edges home, at positions 8..11) has coordinate 0:
// the plain combination rank of {8, 9, 10, 11} is 494, the maximum.
function sliceOf(ep) {
  let rank = 0, k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { rank += C[i][k + 1]; k++; }
  return 494 - rank;
}
function epFromSlice(coord) {
  const ep = new Array(12).fill(-1);
  const sl = [FR, FL, BL, BR];
  let r = 494 - coord;
  for (let j = 3; j >= 0; j--) {
    let p = j;
    while (p + 1 <= 11 && C[p + 1][j + 1] <= r) p++;
    ep[p] = sl[j];
    r -= C[p][j + 1];
  }
  const ud = [UR, UF, UL, UB, DR, DF, DL, DB];
  let u = 0;
  for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = ud[u++];
  return ep;
}
// Permutation coordinates (Lehmer code / factorial number system).
function permToIndex(arr) {
  let idx = 0;
  const n = arr.length;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function indexToPerm(idx, n) {
  const elems = [];
  for (let i = 0; i < n; i++) elems.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    out[i] = elems.splice(q, 1)[0];
  }
  return out;
}
// Phase-2 coordinates: permutation of the eight UD edges (0..40319) and
// permutation of the four slice edges among the slice positions (0..23).
function udEdgePermOf(ep) { return permToIndex(ep.filter((v) => v < 8)); }
function slicePermOf(ep) { return permToIndex(ep.filter((v) => v >= 8).map((v) => v - 8)); }
function epFromUdPerm(idx) {
  const sub = indexToPerm(idx, 8);
  const ep = new Array(12).fill(-1);
  const sl = [FR, FL, BL, BR];
  let u = 0, s = 0;
  // Non-slice positions, in order, take the UD edges; slice positions take
  // the slice edges in order. Which positions are slice positions depends
  // only on the representative: use the identity slice (positions 8..11).
  for (let i = 0; i < 12; i++) {
    if (i >= 8) ep[i] = sl[s++];
    else ep[i] = sub[u++];
  }
  return ep;
}
function epFromSlicePerm(idx) {
  const sub = indexToPerm(idx, 4).map((v) => v + 8);
  const ep = new Array(12).fill(-1);
  const ud = [UR, UF, UL, UB, DR, DF, DL, DB];
  let u = 0, s = 0;
  for (let i = 0; i < 12; i++) {
    if (i >= 8) ep[i] = sub[s++];
    else ep[i] = ud[u++];
  }
  return ep;
}

// ---------------------------------------------------------------- move tables
// Scratch buffers reused while building tables.
const sCp = new Array(8), sCo = new Array(8), sEp = new Array(12), sEo = new Array(12);
const oCp = new Array(8), oCo = new Array(8), oEp = new Array(12), oEo = new Array(12);
const ID_CP = [0, 1, 2, 3, 4, 5, 6, 7];
const ID_EP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const Z_CO = [0, 0, 0, 0, 0, 0, 0, 0];
const Z_EO = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

function buildTables() {
  // Phase-1 move tables: twist (2187 x 18), flip (2048 x 18), slice (495 x 18).
  const twistMove = new Int32Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = coFromTwist(t);
    for (let m = 0; m < 18; m++) {
      applyMove(ID_CP, co, ID_EP, Z_EO, m, oCp, oCo, oEp, oEo);
      twistMove[t * 18 + m] = twistOf(oCo);
    }
  }
  const flipMove = new Int32Array(2048 * 18);
  for (let x = 0; x < 2048; x++) {
    const eo = eoFromFlip(x);
    for (let m = 0; m < 18; m++) {
      applyMove(ID_CP, Z_CO, ID_EP, eo, m, oCp, oCo, oEp, oEo);
      flipMove[x * 18 + m] = flipOf(oEo);
    }
  }
  const sliceMove = new Int32Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const ep = epFromSlice(s);
    for (let m = 0; m < 18; m++) {
      applyMove(ID_CP, Z_CO, ep, Z_EO, m, oCp, oCo, oEp, oEo);
      sliceMove[s * 18 + m] = sliceOf(oEp);
    }
  }
  // Phase-2 move tables: the ten moves U, U2, U', D, D2, D', R2, L2, F2, B2.
  // Corner permutation (40320 x 10), UD-edge permutation (40320 x 10),
  // slice permutation (24 x 10).
  const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
  const cornerMove = new Int32Array(40320 * 10);
  for (let p = 0; p < 40320; p++) {
    const cp = indexToPerm(p, 8);
    for (let k = 0; k < 10; k++) {
      applyMove(cp, Z_CO, ID_EP, Z_EO, P2[k], oCp, oCo, oEp, oEo);
      cornerMove[p * 10 + k] = permToIndex(oCp);
    }
  }
  const edgeMove = new Int32Array(40320 * 10);
  for (let p = 0; p < 40320; p++) {
    const ep = epFromUdPerm(p);
    for (let k = 0; k < 10; k++) {
      applyMove(ID_CP, Z_CO, ep, Z_EO, P2[k], oCp, oCo, oEp, oEo);
      edgeMove[p * 10 + k] = udEdgePermOf(oEp);
    }
  }
  const slicePermMove = new Int32Array(24 * 10);
  for (let p = 0; p < 24; p++) {
    const ep = epFromSlicePerm(p);
    for (let k = 0; k < 10; k++) {
      applyMove(ID_CP, Z_CO, ep, Z_EO, P2[k], oCp, oCo, oEp, oEo);
      slicePermMove[p * 10 + k] = slicePermOf(oEp);
    }
  }
  return { twistMove, flipMove, sliceMove, cornerMove, edgeMove, slicePermMove, P2 };
}

// ---------------------------------------------------------------- pruning tables
// Breadth-first search from the solved state over (coordA, coordB) pairs.
// Depth fits in an Int8 (-1 = unvisited).
function buildPrune(tabA, sizeA, tabB, sizeB, stride, nSteps) {
  const n = sizeA * sizeB;
  const depth = new Int8Array(n);
  depth.fill(-1);
  const queue = new Int32Array(n);
  queue[0] = 0;
  depth[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const a = (s / sizeB) | 0;
    const b = s - a * sizeB;
    const nd = depth[s] + 1;
    const baseA = a * stride, baseB = b * stride;
    for (let k = 0; k < nSteps; k++) {
      const ns = tabA[baseA + k] * sizeB + tabB[baseB + k];
      if (depth[ns] < 0) { depth[ns] = nd; queue[tail++] = ns; }
    }
  }
  return depth;
}

// ---------------------------------------------------------------- search
// Node budget: one counter per cube, shared by both phases. `limit` is the
// cap in force (an attempt's share, or a single phase-2 call's share);
// `over` means the cube's whole budget is spent. Nothing here reads a clock.
function makeBudget(cap) { return { n: 0, cap, limit: cap, over: false, stopped: false }; }
function countNode(budget) {
  budget.n++;
  if (budget.n > budget.limit) {
    budget.stopped = true;
    if (budget.n > budget.cap) budget.over = true;
    return false;
  }
  return true;
}

const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of U, R, F, D, L, B

// Phase-2 depth-first search with iterative deepening. Returns the move
// numbers solving the phase-2 state (cp, ep, sp), or null.
function phase2Search(T, cp0, ep0, sp0, maxDepth, budget) {
  const h0 = Math.max(T.pruneC[cp0 * 24 + sp0], T.pruneE[ep0 * 24 + sp0]);
  for (let limit = h0; limit <= maxDepth; limit++) {
    const seq = new Array(limit);
    const found = dfs2(T, cp0, ep0, sp0, 0, limit, -1, -1, seq, budget);
    if (found) return found;
    if (budget.over || budget.stopped) return null;
  }
  return null;
}

function dfs2(T, cp, ep, sp, depth, limit, prevFace, prevPrevFace, seq, budget) {
  if (!countNode(budget)) return null;
  const h = Math.max(T.pruneC[cp * 24 + sp], T.pruneE[ep * 24 + sp]);
  if (h === 0) return seq.slice(0, depth);
  if (depth + h > limit || depth === limit) return null;
  for (let k = 0; k < 10; k++) {
    const m = T.P2[k];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (face === prevPrevFace && prevFace === OPP[face]) continue;
    seq[depth] = m;
    const r = dfs2(T, T.cornerMove[cp * 10 + k], T.edgeMove[ep * 10 + k],
      T.slicePermMove[sp * 10 + k], depth + 1, limit, face, prevFace, seq, budget);
    if (r) return r;
    if (budget.over || budget.stopped) return null;
  }
  return null;
}

// Try one phase-1 solution: solve the remaining phase-2 state within
// maxTotal - len(p1seq) moves, under a per-call node cap. Returns the full
// move list, or null.
function tryPhase1(T, cube, p1seq, maxTotal, budget, p2cap) {
  let cp = cube.cp.slice(), co = cube.co.slice(), ep = cube.ep.slice(), eo = cube.eo.slice();
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (const m of p1seq) {
    applyMove(cp, co, ep, eo, m, ncp, nco, nep, neo);
    cp = ncp.slice(); co = nco.slice(); ep = nep.slice(); eo = neo.slice();
  }
  const cpIdx = permToIndex(cp);
  const epIdx = udEdgePermOf(ep);
  const spIdx = slicePermOf(ep);
  const startN = budget.n;
  const savedLimit = budget.limit;
  budget.limit = Math.min(savedLimit, startN + p2cap);
  budget.stopped = false;
  const p2 = phase2Search(T, cpIdx, epIdx, spIdx, maxTotal - p1seq.length, budget);
  budget.limit = savedLimit;
  budget.stopped = false;
  if (p2) return p1seq.concat(p2);
  return null;
}

// Enumerate phase-1 solutions of exactly `limit` moves (iterative deepening
// drives `limit` from the lower bound up). For each solution, onSol is
// called; returning false from it stops the enumeration. Returns false when
// the enumeration must stop (solution accepted, or budget spent).
function enumPhase1(T, t, f, s, depth, limit, prevFace, prevPrevFace, seq, budget, onSol) {
  if (!countNode(budget)) return false;
  const h = Math.max(T.pruneT[t * 495 + s], T.pruneF[f * 495 + s]);
  if (h === 0) {
    if (depth === limit) return onSol(seq.slice(0, depth));
    return true; // a shorter solution: already enumerated at its own depth
  }
  if (depth + h > limit || depth === limit) return true;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (face === prevPrevFace && prevFace === OPP[face]) continue;
    seq[depth] = m;
    const ok = enumPhase1(T, T.twistMove[t * 18 + m], T.flipMove[f * 18 + m],
      T.sliceMove[s * 18 + m], depth + 1, limit, face, prevFace, seq, budget, onSol);
    if (!ok || budget.over || budget.stopped) return false;
  }
  return true;
}

// Search for a solution of at most maxTotal moves, giving this attempt a
// fixed share of the cube's node budget. Returns the move list, or null.
function searchTotal(T, cube, maxTotal, budget, attCap, p2cap, p1sols) {
  const t0 = twistOf(cube.co), f0 = flipOf(cube.eo), s0 = sliceOf(cube.ep);
  const h1 = Math.max(T.pruneT[t0 * 495 + s0], T.pruneF[f0 * 495 + s0]);
  const savedLimit = budget.limit;
  budget.limit = attCap;
  budget.stopped = false;
  let found = null;
  const d1max = Math.min(12, maxTotal);
  for (let d1 = h1; d1 <= d1max; d1++) {
    let tried = 0;
    const seq = new Array(d1);
    enumPhase1(T, t0, f0, s0, 0, d1, -1, -1, seq, budget, (p1seq) => {
      tried++;
      if (tried > p1sols) return false;
      const sol = tryPhase1(T, cube, p1seq, maxTotal, budget, p2cap);
      if (sol) { found = sol; return false; }
      if (budget.over || budget.stopped) return false;
      return true;
    });
    if (found || budget.over || budget.stopped) break;
  }
  budget.limit = savedLimit;
  budget.stopped = false;
  return found;
}

// Solve one cube. One pass enumerates phase-1 solutions in order of
// increasing depth and, for each, takes the shortest phase-2 completion it
// can find within a total of 22 moves, keeping the best total seen; the
// pass stops early on a solution of 19 moves or fewer, or when the node
// budget is spent. Enumerating this way never repeats work across
// different target totals, and the best solution found is always kept, so
// a spent budget still leaves a valid answer. A final generous attempt
// (totals up to 30, its own budget) guarantees an answer: phase 1 needs
// at most 12 moves and phase 2 at most 18.
function solveCube(T, cube, totalCap, onProgress) {
  const budget = makeBudget(totalCap);
  const t0 = twistOf(cube.co), f0 = flipOf(cube.eo), s0 = sliceOf(cube.ep);
  const h1 = Math.max(T.pruneT[t0 * 495 + s0], T.pruneF[f0 * 495 + s0]);
  let best = null;
  const MAX_TOTAL = 22;
  const TARGET = 18;
  const P2CAP = 120000;
  const P1SOLS_PER_D1 = 3000;
  for (let d1 = h1; d1 <= 12; d1++) {
    let tried = 0;
    const seq = new Array(d1);
    enumPhase1(T, t0, f0, s0, 0, d1, -1, -1, seq, budget, (p1seq) => {
      tried++;
      if (tried > P1SOLS_PER_D1) return false;
      // Only a completion shorter than the best so far is worth looking
      // for: cap the phase-2 depth at best - 1 - d1 once a best exists.
      const cap = best ? best.length - 1 : MAX_TOTAL;
      const sol = tryPhase1(T, cube, p1seq, cap, budget, P2CAP);
      if (sol) {
        if (!best || sol.length < best.length) best = sol;
        if (best.length <= TARGET) return false;
      }
      if (budget.over) return false;
      return true;
    });
    if (onProgress) onProgress({ d1, tried, best: best ? best.length : null, nodes: budget.n });
    if ((best && best.length <= TARGET) || budget.over) break;
  }
  if (best) return best;
  const fb = makeBudget(1500000);
  const sol = searchTotal(T, cube, 30, fb, fb.cap, 500000, 2000);
  if (sol) return sol;
  throw new Error('no solution found within the node budget');
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- main
function main() {
  // The harness's mount contract: the input and output directories come
  // from MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR (the process driver's
  // stand-ins for the /input and /output mounts), defaulting to those
  // paths; command-line arguments override both for local runs. The
  // directories never affect the answers, only where they are read from
  // and written to.
  const inputDir = process.argv[2] || process.env.MAKEFUN_INPUT_DIR || '/input';
  const outputDir = process.argv[3] || process.env.MAKEFUN_OUTPUT_DIR || '/output';
  const tables = buildTables();
  const T = {
    ...tables,
    pruneT: buildPrune(tables.twistMove, 2187, tables.sliceMove, 495, 18, 18),
    pruneF: buildPrune(tables.flipMove, 2048, tables.sliceMove, 495, 18, 18),
    pruneC: buildPrune(tables.cornerMove, 40320, tables.slicePermMove, 24, 10, 10),
    pruneE: buildPrune(tables.edgeMove, 40320, tables.slicePermMove, 24, 10, 10),
  };
  const ids = readdirSync(inputDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  for (const id of ids) {
    const facelets = readFileSync(`${inputDir}/${id}/cube.txt`, 'utf8').trim();
    const cube = fromFacelets(facelets);
    if (!cube) throw new Error(`${id}: cube.txt names no cube`);
    const moves = solveCube(T, cube, 30000000);
    mkdirSync(`${outputDir}/${id}`, { recursive: true });
    writeFileSync(`${outputDir}/${id}/solution.txt`, moves.map(moveName).join(' '));
  }
}

export { fromFacelets, twistOf, coFromTwist, flipOf, eoFromFlip, sliceOf, epFromSlice,
  permToIndex, indexToPerm, udEdgePermOf, slicePermOf, epFromUdPerm, epFromSlicePerm,
  applyMove, M18, BASIC, moveName, buildTables, buildPrune, solveCube };

const isEntry = typeof process.argv[1] === 'string'
  && (process.argv[1].endsWith('/main.ts') || process.argv[1] === 'main.ts');
if (isEntry) main();
