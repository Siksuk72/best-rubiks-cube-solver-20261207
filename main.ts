// Rubik's Cube solver: Kociemba two-phase search, written for this bounty.
// Reads /input/<id>/cube.txt (54 facelets, Kociemba order U,R,F,D,L,B) and writes
// /output/<id>/solution.txt. One deterministic, node-budgeted run over the set:
// the search counts nodes, never the clock, so two executions write the same bytes.
// Coordinates: corner twist (2187), edge flip (2048), slice (495) for phase 1;
// corner perm (40320), UD-edge perm (40320), slice perm (24) for phase 2.
// Pruning tables are BFS-built at startup (queue BFS, no scans).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
// The six face turns as cubie permutations + orientation deltas (the cube's own
// definition: a move sends the cubie at position cp[to] to position `to`).
// Faces U R F D L B.
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], [4, 1, 2, 0, 7, 5, 6, 3], [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4], [0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 3, 7, 4, 5, 2, 6],
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], [2, 0, 0, 1, 1, 0, 0, 2], [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 0, 0, 2, 1, 0], [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];
// Corner/edge facelet positions (Kociemba numbering): corners URF UFL ULB UBR
// DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
const CF = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EF = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CC = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EC = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
const FACE_OF = (m) => (m / 3) | 0;
const moveName = (m) => FACES[FACE_OF(m)] + ['', '2', "'"][m % 3];

// ---- cubie cube ---------------------------------------------------------
function newCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
// Apply one quarter turn of face f to cubie arrays, in place.
function turnFace(c, f) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const mcp = CP[f], mco = CO[f], mep = EP[f], meo = EO[f];
  for (let to = 0; to < 8; to++) { const from = mcp[to]; cp[to] = c.cp[from]; co[to] = (c.co[from] + mco[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = mep[to]; ep[to] = c.ep[from]; eo[to] = (c.eo[from] + meo[to]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}
// Apply move m (face*3 + power: 0 quarter, 1 half, 2 counter-quarter).
function applyMove(c, m) {
  const f = FACE_OF(m);
  const n = (m % 3) + 1;
  for (let k = 0; k < n; k++) turnFace(c, f);
}
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = newCube();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CF[i][ori]] !== 'U' && s[CF[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CF[i][ori]], b = s[CF[i][(ori + 1) % 3]], d = s[CF[i][(ori + 2) % 3]];
    const j = CC.findIndex((cc) => cc[0] === a && cc[1] === b && cc[2] === d);
    if (j < 0) return null;
    c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]], b = s[EF[i][1]];
    let j = EC.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EC.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0) return null;
    c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---- facelet writer (for relabelling) ------------------------------------
function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CF[i][(n + c.co[i]) % 3]] = CC[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EF[i][(n + c.eo[i]) % 2]] = EC[c.ep[i]][n];
  return out.join('');
}

// ---- relabelling (whole-cube rotations, for extra phase-2 frames) --------
// 3D position + outward normal of every facelet, from the net's convention:
// U (c-1,+1,r-1), R (+1,1-r,1-c), F (c-1,1-r,+1), D (c-1,-1,1-r),
// L (-1,1-r,c-1), B (1-c,1-r,-1); index = face*9 + r*3 + c.
function faceletGeom() {
  const pos = new Array(54), nor = new Array(54);
  for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const i = f * 9 + r * 3 + c;
    if (f === 0) { pos[i] = [c - 1, 1, r - 1]; nor[i] = [0, 1, 0]; }
    if (f === 1) { pos[i] = [1, 1 - r, 1 - c]; nor[i] = [1, 0, 0]; }
    if (f === 2) { pos[i] = [c - 1, 1 - r, 1]; nor[i] = [0, 0, 1]; }
    if (f === 3) { pos[i] = [c - 1, -1, 1 - r]; nor[i] = [0, -1, 0]; }
    if (f === 4) { pos[i] = [-1, 1 - r, c - 1]; nor[i] = [-1, 0, 0]; }
    if (f === 5) { pos[i] = [1 - c, 1 - r, -1]; nor[i] = [0, 0, -1]; }
  }
  return { pos, nor };
}
// A rotation as a function on [x,y,z]. rotX: +90 deg about R-L (U->F).
// rotZ: +90 deg about F-B (U->R). Identity is the third frame.
const ROTS = [
  { name: 'id', fn: ([x, y, z]) => [x, y, z], sigma: [0, 1, 2, 3, 4, 5] },
  { name: 'rotX', fn: ([x, y, z]) => [x, -z, y], sigma: [2, 1, 3, 5, 4, 0] },
  { name: 'rotZ', fn: ([x, y, z]) => [y, -x, z], sigma: [1, 3, 2, 4, 0, 5] },
];
function buildRelabels() {
  const { pos, nor } = faceletGeom();
  const key = (p, n) => `${p[0] + 1}${p[1] + 1}${p[2] + 1}|${n[0] + 1}${n[1] + 1}${n[2] + 1}`;
  const byKey = new Map();
  for (let i = 0; i < 54; i++) byKey.set(key(pos[i], nor[i]), i);
  for (const rot of ROTS) {
    rot.pi = new Array(54);
    for (let i = 0; i < 54; i++) {
      const p2 = rot.fn(pos[i]), n2 = rot.fn(nor[i]);
      rot.pi[i] = byKey.get(key(p2, n2));
    }
    // Inverse face permutation (for mapping moves back).
    rot.sigmaInv = new Array(6);
    for (let f = 0; f < 6; f++) rot.sigmaInv[rot.sigma[f]] = f;
  }
}
function relabelCube(c, rot) {
  const s = toFacelets(c);
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[rot.pi[i]] = FACES[rot.sigma[FACES.indexOf(s[i])]];
  return fromFacelets(out.join(''));
}

// ---- combinatorics ------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
// Lehmer-code rank of a permutation (array of 0..n-1).
function permRank(p) {
  let r = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let k = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) k++;
    r += k * FACT[n - 1 - i];
  }
  return r;
}
function permUnrank(r, n, out) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = (r / f) | 0;
    r -= k * f;
    out[i] = avail.splice(k, 1)[0];
  }
  return out;
}
// Combination rank of the sorted positions ps (k of n): sum C(p_i, i+1).
function combRank(ps) {
  let r = 0;
  for (let i = 0; i < ps.length; i++) r += cnk(ps[i], i + 1);
  return r;
}
function combUnrank(r, k, n, out) {
  let x = k - 1;
  for (let p = n - 1; p >= 0 && x >= 0; p--) {
    const c = cnk(p, x + 1);
    if (r >= c) { out[x] = p; r -= c; x--; }
  }
  return out;
}

// ---- coordinates --------------------------------------------------------
// twist: co[0..6] base-3 (2187). flip: eo[0..10] base-2 (2048).
// slice: combination of the 4 positions holding slice cubies FR/FL/BL/BR (495).
// slicePerm: Lehmer rank of the 4 slice cubies over the 4 slice positions (24).
// frtoBR = slice*24 + slicePerm (11880). cp8: corner permutation rank (40320).
// ep8: permutation rank of the 8 UD edges over the 8 UD positions (40320,
// only meaningful inside phase 2, where slice edges sit in slice positions).
function getTwist(c) { let v = 0; for (let i = 0; i < 7; i++) v = v * 3 + c.co[i]; return v; }
function setTwist(c, v) {
  let s = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; s += c.co[i]; v = (v / 3) | 0; }
  c.co[7] = (3 - (s % 3)) % 3;
}
function getFlip(c) { let v = 0; for (let i = 0; i < 11; i++) v = v * 2 + c.eo[i]; return v; }
function setFlip(c, v) {
  let s = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; s += c.eo[i]; v = (v / 2) | 0; }
  c.eo[11] = s % 2;
}
function slicePositions(c) {
  const ps = [];
  for (let p = 0; p < 12; p++) if (c.ep[p] >= 8) ps.push(p);
  return ps;
}
function getSlice(c) { return combRank(slicePositions(c)); }
function getSlicePerm(c) {
  const ps = slicePositions(c);
  return permRank(ps.map((p) => c.ep[p] - 8));
}
function getFRtoBR(c) { return getSlice(c) * 24 + getSlicePerm(c); }
function setFRtoBR(c, v) {
  const slice = (v / 24) | 0, perm = v % 24;
  const ps = combUnrank(slice, 4, 12, [0, 0, 0, 0]);
  const arr = permUnrank(perm, 4, [0, 0, 0, 0]);
  const used = new Array(12).fill(false);
  for (let i = 0; i < 4; i++) { c.ep[ps[i]] = 8 + arr[i]; used[ps[i]] = true; }
  let e = 0;
  for (let p = 0; p < 12; p++) if (!used[p]) c.ep[p] = e++;
  for (let i = 0; i < 12; i++) c.eo[i] = 0;
}
function getCp8(c) { return permRank(c.cp); }
function setCp8(c, v) { permUnrank(v, 8, c.cp); for (let i = 0; i < 8; i++) c.co[i] = 0; }
function getEp8(c) { return permRank(c.ep.slice(0, 8)); }
function setEp8(c, v) {
  permUnrank(v, 8, c.ep);
  for (let p = 8; p < 12; p++) c.ep[p] = p;
  for (let i = 0; i < 12; i++) c.eo[i] = 0;
}

// ---- move tables --------------------------------------------------------
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_FRTOBR = 11880, N_CP8 = 40320, N_EP8 = 40320;
let twistMove, flipMove, sliceMove, frtoBRMove, cp8Move, ep8Move;
function buildMoveTable(size, set, get) {
  const t = new Int32Array(size * 18);
  const c = newCube();
  for (let i = 0; i < size; i++) {
    set(c, i);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) { turnFace(c, f); t[i * 18 + f * 3 + k] = get(c); }
      turnFace(c, f); // fourth turn restores the coordinate state
    }
  }
  return t;
}
function buildTables() {
  twistMove = buildMoveTable(N_TWIST, setTwist, getTwist);
  flipMove = buildMoveTable(N_FLIP, setFlip, getFlip);
  frtoBRMove = buildMoveTable(N_FRTOBR, setFRtoBR, getFRtoBR);
  sliceMove = new Int32Array(N_SLICE * 18);
  for (let i = 0; i < N_SLICE * 18; i++) sliceMove[i] = (frtoBRMove[((i / 18) | 0) * 24 * 18 + (i % 18)] / 24) | 0;
  cp8Move = buildMoveTable(N_CP8, setCp8, getCp8);
  // ep8: only phase-2 moves keep UD edges on UD positions; store those 10.
  ep8Move = new Int32Array(N_EP8 * 10);
  const c = newCube();
  for (let i = 0; i < N_EP8; i++) {
    setEp8(c, i);
    for (let s = 0; s < 10; s++) {
      const m = PHASE2[s];
      const save = cloneCube(c);
      applyMove(c, m);
      ep8Move[i * 10 + s] = getEp8(c);
      c.cp = save.cp; c.co = save.co; c.ep = save.ep; c.eo = save.eo;
    }
  }
}

// Phase 2's moves: U U2 U' R2 F2 D D2 D' L2 B2.
const PHASE2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const SLOT = new Int8Array(18).fill(-1);
for (let s = 0; s < 10; s++) SLOT[PHASE2[s]] = s;
const IN_PHASE2 = new Uint8Array(18);
for (const m of PHASE2) IN_PHASE2[m] = 1;
// Moves allowed after a move of face `last` (6 = none yet): no face twice
// running, opposite faces only in the order U D, R L, F B.
function allowedMoves(moves, last) {
  const out = [];
  for (const m of moves) {
    const f = FACE_OF(m);
    if (last === 6 || (f !== last && f !== last - 3)) out.push(m);
  }
  return out;
}
const ALL18 = Array.from({ length: 18 }, (_, i) => i);
const NEXT1 = Array.from({ length: 7 }, (_, last) => allowedMoves(ALL18, last));
const NEXT2 = Array.from({ length: 7 }, (_, last) => allowedMoves(PHASE2, last));

// ---- pruning tables (queue BFS) -----------------------------------------
function bfs(size, moves, next, start) {
  const dist = new Uint8Array(size).fill(255);
  dist[start] = 0;
  const q = new Int32Array(size);
  let head = 0, tail = 0;
  q[tail++] = start;
  while (head < tail) {
    const s = q[head++];
    const d = dist[s] + 1;
    for (let k = 0; k < moves.length; k++) {
      const t = next(s, moves[k]);
      if (dist[t] === 255) { dist[t] = d; q[tail++] = t; }
    }
  }
  return dist;
}
let sliceTwist, sliceFlip, cpSlice, epSlice;
function buildPruning() {
  // sliceTwist index twist*495 + slice; solved: twist 0, slice 494.
  sliceTwist = bfs(N_TWIST * N_SLICE, ALL18, (s, m) => twistMove[((s / N_SLICE) | 0) * 18 + m] * N_SLICE + sliceMove[(s % N_SLICE) * 18 + m], 494);
  sliceFlip = bfs(N_FLIP * N_SLICE, ALL18, (s, m) => flipMove[((s / N_SLICE) | 0) * 18 + m] * N_SLICE + sliceMove[(s % N_SLICE) * 18 + m], 494);
  // cpSlice / epSlice index coord*24 + slicePerm; solved 0; phase-2 moves only.
  cpSlice = bfs(N_CP8 * 24, PHASE2, (s, m) => cp8Move[((s / 24) | 0) * 18 + m] * 24 + ((frtoBRMove[(494 * 24 + (s % 24)) * 18 + m] % 24)), 0);
  epSlice = bfs(N_EP8 * 24, PHASE2, (s, m) => ep8Move[((s / 24) | 0) * 10 + SLOT[m]] * 24 + ((frtoBRMove[(494 * 24 + (s % 24)) * 18 + m] % 24)), 0);
}

// ---- search ---------------------------------------------------------------
let best = null, bestLen = 23, spent = 0, budget = 0, stop = false, startCube = null;
const path = new Int8Array(64);
const dist1 = (flip, twist, slice) => {
  const a = sliceFlip[flip * N_SLICE + slice], b = sliceTwist[twist * N_SLICE + slice];
  return a > b ? a : b;
};
const dist2 = (cp8, ep8, perm) => {
  const a = cpSlice[cp8 * 24 + perm], b = epSlice[ep8 * 24 + perm];
  return a > b ? a : b;
};
function phase2(depth, togo, cp8, ep8, perm, last) {
  if (++spent > budget) { stop = true; return false; }
  const d = dist2(cp8, ep8, perm);
  if (togo === 0) return d === 0;
  if (d > togo) return false;
  const next = NEXT2[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    path[depth] = m;
    if (phase2(depth + 1, togo - 1, cp8Move[cp8 * 18 + m], ep8Move[ep8 * 10 + SLOT[m]], frtoBRMove[(494 * 24 + perm) * 18 + m] % 24, FACE_OF(m))) return true;
    if (stop) return false;
  }
  return false;
}
function startPhase2(d1) {
  // Replay the phase-1 moves on the scrambled cube for phase-2 coordinates.
  const c = cloneCube(startCube);
  for (let i = 0; i < d1; i++) applyMove(c, path[i]);
  const cp8 = getCp8(c), ep8 = getEp8(c), perm = getSlicePerm(c);
  const last = d1 === 0 ? 6 : FACE_OF(path[d1 - 1]);
  const d2min = dist2(cp8, ep8, perm);
  for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
    if (phase2(d1, d2, cp8, ep8, perm, last)) {
      best = Array.from(path.subarray(0, d1 + d2));
      bestLen = d1 + d2;
      return;
    }
    if (stop) return;
  }
}
function phase1(depth, togo, flip, twist, slice, last) {
  if (++spent > budget) { stop = true; return; }
  const d = dist1(flip, twist, slice);
  if (togo === 0) {
    // A phase-1 solution ending in a phase-2 move is found again one depth
    // lower (the move joins phase 2), so skip it here.
    if (d === 0 && (depth === 0 || !IN_PHASE2[path[depth - 1]])) startPhase2(depth);
    return;
  }
  if (d > togo) return;
  const next = NEXT1[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    path[depth] = m;
    phase1(depth + 1, togo - 1, flipMove[flip * 18 + m], twistMove[twist * 18 + m], sliceMove[slice * 18 + m], FACE_OF(m));
    if (stop) return;
  }
}
function solveCube(cube, nodeBudget) {
  startCube = cube;
  best = null; bestLen = 23; spent = 0; budget = nodeBudget; stop = false;
  const flip0 = getFlip(cube), twist0 = getTwist(cube), slice0 = getSlice(cube);
  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return best;
}

// ---- driver ---------------------------------------------------------------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const NODES_PER_CUBE = Number(process.env.MF_NODES ?? 10000000);
const NODES_AXIS = Number(process.env.MF_NODES_AXIS ?? 4000000);
buildTables();
buildPruning();
buildRelabels();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  // Solve in three frames (U/D, F/B, R/L as the vertical axis): the whole
  // two-phase search runs per frame on the relabelled cube, and the best
  // of the three (mapped back, verified by replay) wins.
  let bestMoves = null;
  const axes = [[ROTS[0], NODES_PER_CUBE], [ROTS[1], NODES_AXIS], [ROTS[2], NODES_AXIS]];
  for (const [rot, b] of axes) {
    const c2 = rot === ROTS[0] ? cube : relabelCube(cube, rot);
    if (c2 === null) continue;
    let m = solveCube(c2, b);
    if (m === null) continue;
    if (rot !== ROTS[0]) m = m.map((mv) => rot.sigmaInv[FACE_OF(mv)] * 3 + (mv % 3));
    const chk = cloneCube(cube);
    for (const mv of m) applyMove(chk, mv);
    if (!isSolved(chk)) continue;
    if (bestMoves === null || m.length < bestMoves.length) bestMoves = m;
  }
  let moves = bestMoves;
  if (moves === null) moves = solveCube(cube, 20000000); // fallback: always answer
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
