// Rubik's Cube solver — Kociemba two-phase search, written from scratch in
// this session for make.fun rubiks-cube-solver-01-run-20261206.
// Reads /input/<id>/cube.txt, writes /output/<id>/solution.txt.
// Deterministic: every budget is a node count, never the wall clock.
//
// Cube model (the competition's format): faces U R F D L B, Kociemba facelet
// order; corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL
// DB FR FL BL BR. A move is face*3+power (0 quarter, 1 half, 2 counter).
//
// What makes this solver stronger than a plain two-phase search:
//  - phase-1 pruning uses the true combined distances of the (slice, twist),
//    (slice, flip) and (twist, flip) coordinate pairs, not the max of the
//    single ones;
//  - phase-2 pruning uses the true combined distances of the
//    (corner-perm, slice-perm) and (UD-edge-perm, slice-perm) pairs;
//  - a phase-1 leaf whose last move is already a phase-2 move is skipped
//    (that split is found from the shorter prefix instead), and phase 2 is
//    told the last phase-1 face so it never repeats it;
//  - after the U/D axis, the F/B and R/L axes are tried with the remaining
//    node budget, keeping the shortest solution found on any axis.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const FACE = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };

// Facelet indices of each corner / edge position (faces U,R,F,D,L,B, nine
// facelets each, row by row as seen from outside).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six clockwise quarter turns as cubie permutations / orientation deltas.
// cp[to] = the corner now at position `to` came from position cp[to];
// co[to] = the orientation added at position `to`. Same for edges.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

function composeMove(a, b) { // apply a, then b
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = a.cp[b.cp[i]]; co[i] = (a.co[b.cp[i]] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = a.ep[b.ep[i]]; eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
const MOVE18 = [];
for (let f = 0; f < 6; f++) {
  let m = BASIC[f];
  MOVE18.push(m);
  m = composeMove(m, BASIC[f]); MOVE18.push(m);
  m = composeMove(m, BASIC[f]); MOVE18.push(m);
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  const seenC = new Set(); const seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

function applyMove(c, mv) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = c.cp[mv.cp[i]]; co[i] = (c.co[mv.cp[i]] + mv.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = c.ep[mv.ep[i]]; eo[i] = (c.eo[mv.ep[i]] + mv.eo[i]) % 2; }
  return { cp, co, ep, eo };
}

// ---------- coordinates ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function binom(n, k) {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
const twistOf = (co) => { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; };
const flipOf = (eo) => { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; };
// Combination index of the four slice edges (ep >= 8) among the 12 spots.
function sliceOf(ep) {
  let s = 0; let k = 4;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { s += binom(11 - i, k); k--; }
  return s;
}
function permRank(p, n) {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    r += c * FACT[n - 1 - i];
  }
  return r;
}
function permUnrank(r, n) {
  const p = new Array(n); const used = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (r / f) | 0; r -= c * f;
    let k = -1;
    for (let v = 0; v < n; v++) if (!used[v]) { k++; if (k === c) { p[i] = v; used[v] = true; break; } }
  }
  return p;
}
const cornerPermOf = (cp) => permRank(cp, 8);
const udEdgePermOf = (ep) => permRank(ep.slice(0, 8), 8);
function slicePermOf(ep) {
  const vals = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) vals.push(ep[i] - 8);
  return permRank(vals, 4);
}
function coordsOf(cube) {
  return {
    t: twistOf(cube.co), f: flipOf(cube.eo), s: sliceOf(cube.ep),
    c: cornerPermOf(cube.cp), e: udEdgePermOf(cube.ep), sp: slicePermOf(cube.ep),
  };
}

// Representative cubes for one coordinate value (everything else solved).
function repTwist(t) {
  const co = new Array(8).fill(0);
  let x = t; let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = x % 3; s += co[i]; x = (x / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co, ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
}
function repFlip(f) {
  const eo = new Array(12).fill(0);
  let x = f; let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = x % 2; s += eo[i]; x = (x / 2) | 0; }
  eo[11] = s % 2;
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo };
}
function repSlice(s) {
  const ep = new Array(12); let k = 4; let x = s; let mid = 8; let ud = 0;
  for (let i = 0; i < 12; i++) {
    if (k > 0 && binom(11 - i, k) <= x) { ep[i] = mid++; x -= binom(11 - i, k); k--; }
    else ep[i] = ud++;
  }
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
}
function repCornerPerm(r) {
  return { cp: permUnrank(r, 8), co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
}
function repUdEdgePerm(r) {
  const ep = permUnrank(r, 8).concat([8, 9, 10, 11]);
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
}
function repSlicePerm(r) {
  const p = permUnrank(r, 4);
  const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8 + p[0], 8 + p[1], 8 + p[2], 8 + p[3]];
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
}

// Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2 (move numbers).
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const IS_P2 = new Uint8Array(18);
for (const m of P2) IS_P2[m] = 1;

// ---------- move + pruning tables (built once) ----------
let T = null;
function buildTables() {
  if (T) return T;
  const twistMove = new Int16Array(2187 * 18);
  const flipMove = new Int16Array(2048 * 18);
  const sliceMove = new Int16Array(495 * 18);
  const cornerMove = new Int32Array(40320 * 18);
  const edgeMove = new Int32Array(40320 * 18);
  const slicePermMove = new Int16Array(24 * 18);
  for (let t = 0; t < 2187; t++) {
    const c = repTwist(t);
    for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = twistOf(applyMove(c, MOVE18[m]).co);
  }
  for (let f = 0; f < 2048; f++) {
    const c = repFlip(f);
    for (let m = 0; m < 18; m++) flipMove[f * 18 + m] = flipOf(applyMove(c, MOVE18[m]).eo);
  }
  for (let s = 0; s < 495; s++) {
    const c = repSlice(s);
    for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = sliceOf(applyMove(c, MOVE18[m]).ep);
  }
  for (let r = 0; r < 40320; r++) {
    const cc = repCornerPerm(r);
    const ec = repUdEdgePerm(r);
    for (let m = 0; m < 18; m++) {
      cornerMove[r * 18 + m] = cornerPermOf(applyMove(cc, MOVE18[m]).cp);
      // edgeMove is only valid for phase-2 moves (they keep the 8 UD edges in
      // the 8 UD positions); other columns are never read.
      if (IS_P2[m]) edgeMove[r * 18 + m] = udEdgePermOf(applyMove(ec, MOVE18[m]).ep);
    }
  }
  for (let r = 0; r < 24; r++) {
    const c = repSlicePerm(r);
    for (const m of P2) slicePermMove[r * 18 + m] = slicePermOf(applyMove(c, MOVE18[m]).ep);
  }
  // Queue BFS over a pair of coordinates: the entry is the true distance of
  // the pair in the product graph, a stronger heuristic than either alone.
  const bfsPair = (nA, nB, moveA, moveB, moves) => {
    const N = nA * nB;
    const prun = new Int8Array(N).fill(-1);
    prun[0] = 0;
    const q = new Int32Array(N);
    let head = 0; let tail = 1;
    while (head < tail) {
      const idx = q[head++];
      const d = prun[idx] + 1;
      const a = (idx / nB) | 0; const b = idx % nB;
      const ab = a * 18; const bb = b * 18;
      for (let k = 0; k < moves.length; k++) {
        const m = moves[k];
        const nidx = moveA[ab + m] * nB + moveB[bb + m];
        if (prun[nidx] < 0) { prun[nidx] = d; q[tail++] = nidx; }
      }
    }
    return prun;
  };
  const ALL18 = Array.from({ length: 18 }, (_, i) => i);
  const sliceTwistPrun = bfsPair(495, 2187, sliceMove, twistMove, ALL18);
  const sliceFlipPrun = bfsPair(495, 2048, sliceMove, flipMove, ALL18);
  const twistFlipPrun = bfsPair(2187, 2048, twistMove, flipMove, ALL18);
  const cornerSlicePrun = bfsPair(40320, 24, cornerMove, slicePermMove, P2);
  const edgeSlicePrun = bfsPair(40320, 24, edgeMove, slicePermMove, P2);
  T = { twistMove, flipMove, sliceMove, cornerMove, edgeMove, slicePermMove, sliceTwistPrun, sliceFlipPrun, twistFlipPrun, cornerSlicePrun, edgeSlicePrun, P2 };
  return T;
}

// ---------- search ----------
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of U,R,F,D,L,B
let nodes = 0; // deterministic node counter (the only budget)
let capAbs = 0; // absolute node cap for the current attempt
let aborted = false;
let bestLen = 23; // only solutions shorter than this are recorded
let bestPath = null; // move list of the best solution found in this attempt
let EP0 = null; // the cube's edge permutation; leaves rebuild from it + path

// In-place edge permutation update with undo, using one shared scratch slot
// (recursion never holds the scratch across a nested call).
const EP_SCRATCH = new Array(12);
function epApply(ep, mv) {
  for (let i = 0; i < 12; i++) EP_SCRATCH[i] = ep[i];
  for (let i = 0; i < 12; i++) ep[i] = EP_SCRATCH[mv.ep[i]];
}

// Phase 2: IDA* inside <U,D,R2,F2,L2,B2>. `path` is filled in place; on
// success the caller reads path[0..maxD).
function phase2(c, e, sp, depth, maxD, lastFace, path) {
  if (aborted) return false;
  nodes++;
  if (nodes > capAbs) { aborted = true; return false; }
  if (c === 0 && e === 0 && sp === 0) return true;
  if (depth === maxD) return false;
  const h = Math.max(T.cornerSlicePrun[c * 24 + sp], T.edgeSlicePrun[e * 24 + sp]);
  if (depth + h > maxD) return false;
  for (let k = 0; k < T.P2.length; k++) {
    const m = T.P2[k];
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && OPP[f] === lastFace && f < lastFace) continue;
    path[depth] = m;
    if (phase2(T.cornerMove[c * 18 + m], T.edgeMove[e * 18 + m], T.slicePermMove[sp * 18 + m], depth + 1, maxD, f, path)) return true;
    if (aborted) return false;
  }
  return false;
}

// Try phase 2 from a phase-1 leaf: phase-1 path is `p1` (length d1), the
// corner permutation is `c`, the edge array is `ep` (slice edges in place).
// Tries increasing phase-2 depths while the total stays under bestLen.
const P2BUF = new Int8Array(32);
function tryPhase2(d1, c, ep, lastFace, p1) {
  const e = udEdgePermOf(ep);
  const sp = slicePermOf(ep);
  const d2min = Math.max(T.cornerSlicePrun[c * 24 + sp], T.edgeSlicePrun[e * 24 + sp]);
  for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
    if (phase2(c, e, sp, 0, d2, lastFace, P2BUF)) {
      bestPath = p1.concat(Array.from(P2BUF.subarray(0, d2)));
      bestLen = d1 + d2;
      if (process.env.RUBIKS_TRACE) console.error(`improve: total=${bestLen} d1=${d1} d2=${d2} nodes=${nodes}`);
      return true;
    }
    if (aborted) return false;
  }
  return false;
}

// Phase 1: iterative deepening to the subgroup, enumerating phase-1
// solutions up to d1max deep. The edge array is NOT maintained along the
// way (that costs a 12-element copy per child); it is rebuilt from the path
// only at a leaf, where phase 2 needs it.
function phase1(depth, d1max, t, f, s, c, lastFace, p1) {
  if (aborted) return;
  nodes++;
  if (nodes > capAbs) { aborted = true; return; }
  if (t === 0 && f === 0 && s === 0) {
    // A leaf whose last move is already a phase-2 move is the same solution
    // split one move later; the shorter prefix is a leaf too, so skip it.
    if (depth === 0 || !IS_P2[p1[depth - 1]]) {
      const ep = EP0.slice();
      for (let i = 0; i < depth; i++) epApply(ep, MOVE18[p1[i]]);
      tryPhase2(depth, c, ep, lastFace, p1);
    }
    return;
  }
  if (depth === d1max) return;
  const h = Math.max(T.sliceTwistPrun[s * 2187 + t], T.sliceFlipPrun[s * 2048 + f], T.twistFlipPrun[t * 2048 + f]);
  if (depth + h > d1max) return;
  for (let m = 0; m < 18; m++) {
    const fc = (m / 3) | 0;
    if (fc === lastFace) continue;
    if (lastFace >= 0 && OPP[fc] === lastFace && fc < lastFace) continue;
    p1.push(m);
    phase1(depth + 1, d1max, T.twistMove[t * 18 + m], T.flipMove[f * 18 + m], T.sliceMove[s * 18 + m], T.cornerMove[c * 18 + m], fc, p1);
    p1.pop();
    if (aborted) return;
  }
}

// One axis, one attempt: enumerate phase-1 depths 0..d1max, keeping the
// shortest total found under `limitLen`. Returns the best move list found
// (shorter than limitLen) or null. `nodeCap` is the node budget for it.
function solveAxis(cube, nodeCap, d1max, limitLen) {
  const co = coordsOf(cube);
  const startNodes = nodes;
  capAbs = startNodes + nodeCap;
  aborted = false;
  bestLen = limitLen;
  bestPath = null;
  EP0 = cube.ep.slice();
  for (let d1 = 0; d1 <= d1max && !aborted; d1++) {
    if (Math.max(T.sliceTwistPrun[co.s * 2187 + co.t], T.sliceFlipPrun[co.s * 2048 + co.f], T.twistFlipPrun[co.t * 2048 + co.f]) > d1) continue;
    phase1(0, d1, co.t, co.f, co.s, co.c, -1, []);
  }
  const found = bestPath;
  return found;
}

// ---------- whole-cube rotations (for the other two phase-1 axes) ----------
// Facelet geometry: position (x right, y up, z front) and outward normal.
function faceletGeom(idx) {
  const face = (idx / 9) | 0; const r = ((idx % 9) / 3) | 0; const c = idx % 3;
  switch (face) {
    case 0: return { p: [c - 1, 1, r - 1], n: [0, 1, 0] }; // U
    case 1: return { p: [1, 1 - r, 1 - c], n: [1, 0, 0] }; // R
    case 2: return { p: [c - 1, 1 - r, 1], n: [0, 0, 1] }; // F
    case 3: return { p: [c - 1, -1, 1 - r], n: [0, -1, 0] }; // D
    case 4: return { p: [-1, 1 - r, c - 1], n: [-1, 0, 0] }; // L
    default: return { p: [1 - c, 1 - r, -1], n: [0, 0, -1] }; // B
  }
}
function rotationPerm(rot) { // rot: [x,y,z] -> [x',y',z']
  const geoms = Array.from({ length: 54 }, (_, i) => faceletGeom(i));
  const key = (g) => g.p.join(',') + '|' + g.n.join(',');
  const byKey = new Map(geoms.map((g, i) => [key(g), i]));
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    const g = geoms[i];
    const moved = { p: rot(g.p), n: rot(g.n) };
    perm[i] = byKey.get(key(moved));
  }
  return perm;
}
const ROT_X = (v) => [v[0], -v[2], v[1]]; // U->F, F->D, D->B, B->U : axis F/B
const ROT_Z = (v) => [-v[1], v[0], v[2]]; // R->U, U->L, L->D, D->R : axis R/L
function rotateFacelets(s, perm) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[perm[i]] = s[i];
  return out.join('');
}
// Reorient a facelet string by a whole-cube rotation: rotate the facelets by
// the geometric permutation, then relabel the colours by the same face
// permutation, so the result is again a standard-orientation string (its
// centres read U,R,F,D,L,B) naming the same physical cube seen from a
// different angle.
function reorientFacelets(s, perm) {
  const rho = new Array(6);
  for (let f = 0; f < 6; f++) rho[f] = (perm[9 * f + 4] / 9) | 0;
  const rot = rotateFacelets(s, perm);
  let out = '';
  for (const ch of rot) out += FACES[rho[FACE[ch]]];
  return out;
}
// A move on face g of the rotated cube is a move on face f of the original
// cube, where the rotation carries f's centre onto g's centre.
function unrotateMoves(moves, perm) {
  const map = new Array(6); // rotated face -> original face
  for (let f = 0; f < 6; f++) {
    const to = perm[9 * f + 4];
    map[(to / 9) | 0] = f;
  }
  return moves.map((m) => map[(m / 3) | 0] * 3 + (m % 3));
}

// Solve one cube. Budget is a node count. Returns move numbers or null.
// U/D axis first (to completion on ordinary cubes), then F/B and R/L with
// what is left, keeping the shortest; a deeper phase-1 pass on U/D only as
// a last resort when no solution was found at all.
function solveCube(cube, budget) {
  const startNodes = nodes;
  const left = () => budget - (nodes - startNodes);
  let best = solveAxis(cube, Math.min(left(), 18000000), 12, 23);
  let bestLen = best ? best.length : 99;
  const s = toFacelets(cube);
  for (const rot of [ROT_X, ROT_Z]) {
    if (bestLen <= 18 || left() < 2000000) break;
    const perm = rotationPerm(rot);
    const rcube = fromFacelets(reorientFacelets(s, perm));
    if (!rcube) continue;
    const r = solveAxis(rcube, left(), 12, bestLen);
    if (r && r.length < bestLen) { best = unrotateMoves(r, perm); bestLen = best.length; }
  }
  if (!best || bestLen > 22) {
    const r = solveAxis(cube, Math.max(left(), 0), 13, best ? bestLen : 28);
    if (r && (!best || r.length < bestLen)) { best = r; bestLen = best.length; }
  }
  return best;
}

// ---------- self-test (RUBIKS_SELFTEST=1): internal consistency only ----------
function selfTest() {
  const solved = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
  const solvedStr = toFacelets(solved);
  if (solvedStr !== 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB') throw new Error('solved facelets wrong');
  for (let f = 0; f < 6; f++) {
    let c = solved;
    for (let k = 0; k < 4; k++) c = applyMove(c, BASIC[f]);
    if (toFacelets(c) !== solvedStr) throw new Error('4x move not identity, face ' + f);
  }
  let seed = 123456789;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let trial = 0; trial < 200; trial++) {
    let c = solved;
    const n = 5 + ((rnd() * 20) | 0);
    for (let k = 0; k < n; k++) c = applyMove(c, MOVE18[(rnd() * 18) | 0]);
    const s = toFacelets(c);
    const back = fromFacelets(s);
    if (!back || toFacelets(back) !== s) throw new Error('facelet round-trip failed, trial ' + trial);
    if (trial === 0) {
      const sol = solveCube(c, 1500000);
      if (!sol) throw new Error('self-test solve failed');
      let d = c;
      for (const m of sol) d = applyMove(d, MOVE18[m]);
      if (toFacelets(d) !== solvedStr) throw new Error('self-test solution does not solve');
      console.error(`self-test trial 0: scramble ${n} moves -> solution ${sol.length} moves`);
    }
  }
  for (const [name, tab] of [['sliceTwist', T.sliceTwistPrun], ['sliceFlip', T.sliceFlipPrun], ['twistFlip', T.twistFlipPrun], ['cornerSlice', T.cornerSlicePrun], ['edgeSlice', T.edgeSlicePrun]]) {
    let mx = 0; let un = 0;
    for (const v of tab) { if (v < 0) un++; if (v > mx) mx = v; }
    console.error(`prun ${name}: size ${tab.length} max ${mx} unvisited ${un}`);
    if (un) throw new Error('pruning table ' + name + ' has unvisited states');
  }
  for (const [nm, rot] of [['X', ROT_X], ['Z', ROT_Z]]) {
    let s = solvedStr;
    const perm = rotationPerm(rot);
    for (let k = 0; k < 4; k++) s = rotateFacelets(s, perm);
    if (s !== solvedStr) throw new Error('rotation ' + nm + ' x4 not identity');
  }
  console.error('self-test OK');
}

import { pathToFileURL } from 'node:url';

export { BASIC, MOVE18, moveName, fromFacelets, toFacelets, applyMove, buildTables, coordsOf, solveCube, solveAxis, rotationPerm, rotateFacelets, reorientFacelets, unrotateMoves, ROT_X, ROT_Z, twistOf, flipOf, sliceOf, cornerPermOf, udEdgePermOf, slicePermOf };
export const getNodes = () => nodes;

// ---------- I/O ----------
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const BUDGET_PER_CUBE = Number(process.env.RUBIKS_NODE_BUDGET ?? 26000000);

buildTables();
if (process.env.RUBIKS_SELFTEST) { selfTest(); process.exit(0); }
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const before = nodes;
  const moves = solveCube(cube, BUDGET_PER_CUBE);
  mkdirSync(join(O, id), { recursive: true });
  // A missing solution still answers in format (0 points) rather than
  // failing the whole run; in practice the fallback depths always find one.
  writeFileSync(join(O, id, 'solution.txt'), moves ? moves.map(moveName).join(' ') + '\n' : '\n');
  if (process.env.RUBIKS_VERBOSE) console.error(`${id}: ${moves ? moves.length : 'none'} moves, ${nodes - before} nodes`);
}
if (process.env.RUBIKS_VERBOSE) console.error(`total nodes: ${nodes}`);
}
