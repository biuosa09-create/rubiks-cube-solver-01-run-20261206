// Dev solver: my own two-phase implementation (Kociemba's algorithm, written fresh in this session).
// Cube model + coordinates + move/pruning tables + IDA* search + 6-view rotation.
// Test harness at the bottom (run with `node solver.mjs test`).

export const FACES = 'URFDLB';

// Faces: U=0 R=1 F=2 D=3 L=4 B=5. Facelet index = face*9 + (row*3+col), rows/cols as seen
// from outside the face, U up for R/F/L/B, F at the bottom of U's picture and at the top of D's.
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six face turns as cubie permutations. cp[to] = position the cubie at `to` came from;
// co[to] = orientation added. (Kociemba/cubejs standard tables.)
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

export class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() { return new Cube(this); }
  cornerMultiply(m) {
    const cp = new Array(8), co = new Array(8);
    for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = this.cp[from]; co[to] = (this.co[from] + m.co[to]) % 3; }
    this.cp = cp; this.co = co; return this;
  }
  edgeMultiply(m) {
    const ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = this.ep[from]; eo[to] = (this.eo[from] + m.eo[to]) % 2; }
    this.ep = ep; this.eo = eo; return this;
  }
  turn(m) {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  // Facelet string -> cube. Unlike the kit's, this does NOT require centres to match, so it
  // also converts strings of a rotated cube (used for multi-axis views).
  static fromFacelets(s) {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    const c = new Cube();
    const seenC = new Set();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j); c.cp[i] = j; c.co[i] = ori;
    }
    const seenE = new Set();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j); c.ep[i] = j; c.eo[i] = o;
    }
    return c;
  }
}

export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
export function parseMoves(text) {
  const out = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

// ---- coordinates ----
const Cnk = (n, k) => {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
};
const factorial = (n) => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };
const rotateLeft = (a, l, r) => { const t = a[l]; for (let i = l; i < r; i++) a[i] = a[i + 1]; a[r] = t; };
const rotateRight = (a, l, r) => { const t = a[r]; for (let i = r; i > l; i--) a[i] = a[i - 1]; a[l] = t; };

// Permutation index for cubies start..end (corners or edges), Kociemba's ranking.
function permutationIndex(corners, start, end, fromEnd = false) {
  const maxOur = end - start;
  const maxB = factorial(maxOur + 1);
  const maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array(maxOur + 1).fill(0);
  return {
    set(cube, index) {
      for (let i = 0; i <= maxOur; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = cube[name];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= maxOur; j++) {
        let k = b % (j + 1); b = (b / (j + 1)) | 0;
        while (k > 0) { rotateRight(our, 0, j); k--; }
      }
      let x = maxOur;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const c = Cnk(maxAll - j, x + 1);
          if (a - c >= 0) { perm[j] = our[maxOur - x]; a -= c; x--; }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const c = Cnk(j, x + 1);
          if (a - c >= 0) { perm[j] = our[x]; a -= c; x--; }
        }
      }
      return cube;
    },
    get(cube) {
      const perm = cube[name];
      for (let i = 0; i <= maxOur; i++) our[i] = -1;
      let a = 0, b = 0, x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) { a += Cnk(maxAll - j, x + 1); our[maxOur - x] = perm[j]; x++; }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) { a += Cnk(j, x + 1); our[x] = perm[j]; x++; }
        }
      }
      for (let j = maxOur; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) { rotateLeft(our, 0, j); k++; }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

export const COORD = {
  twist: {
    set(cube, twist) {
      let parity = 0;
      for (let i = 6; i >= 0; i--) { const ori = twist % 3; twist = (twist / 3) | 0; cube.co[i] = ori; parity += ori; }
      cube.co[7] = (3 - (parity % 3)) % 3; return cube;
    },
    get(cube) { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i]; return v; },
  },
  flip: {
    set(cube, flip) {
      let parity = 0;
      for (let i = 10; i >= 0; i--) { const ori = flip % 2; flip = (flip / 2) | 0; cube.eo[i] = ori; parity += ori; }
      cube.eo[11] = (2 - (parity % 2)) % 2; return cube;
    },
    get(cube) { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i]; return v; },
  },
  URFtoDLF: permutationIndex(true, 0, 5),
  URtoUL: permutationIndex(false, 0, 2),
  UBtoDF: permutationIndex(false, 3, 5),
  URtoDF: permutationIndex(false, 0, 5),
  FRtoBR: permutationIndex(false, 8, 11, true),
};

export const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

export const N_TWIST = 2187, N_FLIP = 2048, N_FRtoBR = 11880, N_SLICE1 = 495, N_SLICE2 = 24;
const N_URFtoDLF = 20160, N_URtoDF = 20160, N_URtoUL = 1320, N_UBtoDF = 1320, N_PARITY = 2;
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];
// Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
// Moves allowed after a move of face f (no face twice running, opposite faces only U D, R L, F B).
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return Int8Array.from(out);
});
const NEXT2 = Array.from({ length: 7 }, (_, last) => Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));

export const T = {};

function moveTable(corners, coord, size) {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = corners ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) { cube[apply](BASIC[j]); table[i * 18 + j * 3 + k] = COORD[coord].get(cube); }
      cube[apply](BASIC[j]);
    }
  }
  return table;
}

// Queue BFS pruning table: size entries, `moves` allowed, `next(i, m)` the neighbour.
function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = [0];
  let head = 0;
  while (head < queue.length) {
    const i = queue[head++];
    const d = table[i];
    for (const m of moves) {
      const j = next(i, m);
      if (table[j] === 255) { table[j] = d + 1; queue.push(j); }
    }
  }
  return table;
}

export function initTables() {
  if (T.ready) return;
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.FRtoBR = moveTable(false, 'FRtoBR', N_FRtoBR);
  T.URFtoDLF = moveTable(true, 'URFtoDLF', N_URFtoDLF);
  T.URtoDF = moveTable(false, 'URtoDF', N_URtoDF);
  T.URtoUL = moveTable(false, 'URtoUL', N_URtoUL);
  T.UBtoDF = moveTable(false, 'UBtoDF', N_UBtoDF);
  T.merge = new Int32Array(336 * 336);
  const a = new Cube(), b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let v = 0;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { v = -1; break; }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * 336 + y] = v === -1 ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  T.sliceTwist = pruningTable(N_SLICE1 * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE1, twist = (i / N_SLICE1) | 0;
    return T.twist[twist * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = pruningTable(N_SLICE1 * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE1, flip = (i / N_SLICE1) | 0;
    return T.flip[flip * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2, slice = ((i / 2) | 0) % N_SLICE2, c = ((i / 2 / N_SLICE2) | 0);
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2, slice = ((i / 2) | 0) % N_SLICE2, c = ((i / 2 / N_SLICE2) | 0);
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.ready = true;
}

// ---- the search ----
// Shortest solution of `cube` found within `nodes` search nodes (deterministic, counts nodes,
// never the clock). `maxLength` caps the total length tried.
export function solve(cube, { maxLength = 22, nodes = Infinity } = {}) {
  initTables();
  const flip0 = COORD.flip.get(cube), twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube), slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube), urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube), ubtodf0 = COORD.UBtoDF.get(cube);
  const path = new Int8Array(64);
  let best = null, bestLen = maxLength + 1, spent = 0, stop = false;

  const dist1 = (flip, twist, slice) => Math.max(T.sliceFlip[N_SLICE1 * flip + slice], T.sliceTwist[N_SLICE1 * twist + slice]);
  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(T.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity], T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity]);

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > nodes) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m], T.FRtoBR[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0, frtobr = frtobr0, parity = parity0, urtoul = urtoul0, ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodes) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], (T.FRtoBR[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}

// ---- views (face relabelling by conjugation) ----
// A view is a face permutation phi (a rotation of the cube, old face -> new face).
// Relabelling is the group automorphism alpha(X) = Rot^-1 * X * Rot, where Rot is the
// rotation as a cubie state (the rotated solved cube). It maps the face turn f to phi(f),
// fixes the identity, and solving alpha(C) then mapping the moves back by phi^-1 solves C.
// Rot is built from the facelet-position permutation pi (a facelet on face f moves to
// face phi[f]); the cubie composition/inverse below follow the Cube multiply convention.
function buildPi(phi) {
  const pi = new Array(54).fill(-1);
  const faceOf = (idx) => (idx / 9) | 0;
  const cornerByColors = (c0, c1, c2) => {
    const set = new Set([c0, c1, c2]);
    for (let j = 0; j < 8; j++) { const cc = CORNER_COLOR[j]; if (set.has(cc[0]) && set.has(cc[1]) && set.has(cc[2])) return j; }
    return -1;
  };
  const edgeByColors = (c0, c1) => {
    for (let j = 0; j < 12; j++) { const ec = EDGE_COLOR[j]; if ((ec[0] === c0 && ec[1] === c1) || (ec[0] === c1 && ec[1] === c0)) return j; }
    return -1;
  };
  const faceletOfCornerOn = (j, faceLetter) => { for (let k = 0; k < 3; k++) if (CORNER_COLOR[j][k] === faceLetter) return CORNER_FACELET[j][k]; return -1; };
  const faceletOfEdgeOn = (j, faceLetter) => { for (let k = 0; k < 2; k++) if (EDGE_COLOR[j][k] === faceLetter) return EDGE_FACELET[j][k]; return -1; };
  for (let i = 0; i < 8; i++) {
    const j = cornerByColors(FACES[phi[FACES.indexOf(CORNER_COLOR[i][0])]], FACES[phi[FACES.indexOf(CORNER_COLOR[i][1])]], FACES[phi[FACES.indexOf(CORNER_COLOR[i][2])]]);
    for (let n = 0; n < 3; n++) pi[CORNER_FACELET[i][n]] = faceletOfCornerOn(j, FACES[phi[faceOf(CORNER_FACELET[i][n])]]);
  }
  for (let i = 0; i < 12; i++) {
    const j = edgeByColors(FACES[phi[FACES.indexOf(EDGE_COLOR[i][0])]], FACES[phi[FACES.indexOf(EDGE_COLOR[i][1])]]);
    for (let n = 0; n < 2; n++) pi[EDGE_FACELET[i][n]] = faceletOfEdgeOn(j, FACES[phi[faceOf(EDGE_FACELET[i][n])]]);
  }
  for (let ff = 0; ff < 6; ff++) pi[9 * ff + 4] = 9 * phi[ff] + 4;
  return pi;
}
function rotateString(s, phi) {
  const pi = buildPi(phi);
  const out = new Array(54);
  for (let p = 0; p < 54; p++) out[pi[p]] = s[p];
  return out.join('');
}
// Cubie composition A*B (apply A, then B) and inverse, in the Cube multiply convention.
function compose(A, B) { return new Cube(A).cornerMultiply(B).edgeMultiply(B); }
function inverse(C) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[C.cp[i]] = i; co[C.cp[i]] = (3 - C.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[C.ep[i]] = i; eo[C.ep[i]] = C.eo[i]; }
  return new Cube({ cp, co, ep, eo });
}
const SOLVED_STR = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';

// All 24 cube rotations as views: phi[old face] = new face. A rotation is fixed by
// the images of U and F (F adjacent to U); R = U x F (right-hand rule), the rest are opposites.
const _VEC = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
const _FACEOF = {};
for (const [f, v] of Object.entries(_VEC)) _FACEOF[v.join(',')] = f;
const _OPP = { U: 'D', D: 'U', R: 'L', L: 'R', F: 'B', B: 'F' };
export const VIEWS = (() => {
  const out = [];
  for (const u of 'URFDLB') for (const f of 'URFDLB') {
    if (f === u || f === _OPP[u]) continue;
    const uv = _VEC[u], fv = _VEC[f];
    const rv = [uv[1] * fv[2] - uv[2] * fv[1], uv[2] * fv[0] - uv[0] * fv[2], uv[0] * fv[1] - uv[1] * fv[0]];
    const img = { U: u, R: _FACEOF[rv.join(',')], F: f, D: _OPP[u], L: _OPP[_FACEOF[rv.join(',')]], B: _OPP[f] };
    out.push('URFDLB'.split('').map((g) => 'URFDLB'.indexOf(img[g])));
  }
  // First 6 = the axis views (one rotation per up-face), then the other 18 rotations,
  // so a prefix of VIEWS is always a sensible view subset.
  const axis = [[0, 1, 2, 3, 4, 5], [3, 4, 2, 0, 1, 5], [4, 0, 2, 1, 3, 5], [1, 3, 2, 4, 0, 5], [5, 1, 0, 2, 4, 3], [2, 1, 3, 5, 4, 0]];
  const rest = out.filter((p) => !axis.some((a) => a.join(',') === p.join(',')));
  return [...axis, ...rest];
})();

const INV = VIEWS.map((phi) => { const inv = new Array(6); for (let f = 0; f < 6; f++) inv[phi[f]] = f; return inv; });
const ROTS = VIEWS.map((phi) => Cube.fromFacelets(rotateString(SOLVED_STR, phi)));
const ROT_INVS = ROTS.map(inverse);

// Relabel cube C by view v: alpha(C) = Rot^-1 * C * Rot.
export function relabelCube(cube, v) {
  return compose(compose(ROT_INVS[v], cube), ROTS[v]);
}

// Solve `cube` in every view, keep the shortest solution (moves in the original frame).
// `nodesPerView` is the node budget per view; `maxLength` caps total length;
// `viewCount` limits how many views (prefix of VIEWS) are tried.
export function solveMultiView(cube, { nodesPerView = 2000000, maxLength = 22, viewCount = VIEWS.length } = {}) {
  initTables();
  let best = null, bestLen = maxLength + 1, totalNodes = 0;
  for (let v = 0; v < viewCount; v++) {
    if (bestLen <= 14) break; // cannot do much better than par's floor on this set
    const rel = relabelCube(cube, v);
    const { moves, nodes } = solve(rel, { maxLength: bestLen - 1, nodes: nodesPerView });
    totalNodes += nodes;
    if (moves && moves.length < bestLen) {
      const inv = INV[v];
      best = moves.map((m) => inv[(m / 3) | 0] * 3 + (m % 3));
      bestLen = moves.length;
    }
  }
  return { moves: best, nodes: totalNodes };
}

// ---- test harness ----
if (process.argv[2] === 'test') {
  const { readFileSync } = await import('node:fs');
  const K = '/home/hatch/workspace/bountyhawk/rubiks-cube-solver-01-run-20261129-kit/rubiks-cube-solver-01-run-20261129-kit';
  const kitCube = await import(K + '/baselines/two-phase/cube.mjs');
  // 1. Cube model vs kit: random moves, compare facelets.
  let rng = 123456789;
  const rnd = () => (rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let bad = 0;
  for (let t = 0; t < 300; t++) {
    const n = 1 + ((rnd() * 20) | 0);
    const moves = Array.from({ length: n }, () => (rnd() * 18) | 0);
    const a = new Cube().apply(moves);
    const b = new kitCube.Cube().apply(moves);
    if (a.toFacelets() !== b.toFacelets()) { bad++; console.log('MISMATCH', moves, a.toFacelets(), b.toFacelets()); }
    const c = Cube.fromFacelets(a.toFacelets());
    if (!c || c.toFacelets() !== a.toFacelets()) { bad++; console.log('ROUNDTRIP FAIL', a.toFacelets()); }
  }
  console.log('cube model test: bad =', bad, '/ 300');
  // 2. Relabelling: for random cubes and every view, relabel -> solve -> map back -> original solved.
  const kitCube2 = kitCube;
  let rbad = 0;
  for (let t = 0; t < 12; t++) {
    const n = 10 + ((rnd() * 8) | 0);
    const moves = Array.from({ length: n }, () => (rnd() * 18) | 0);
    const cube0 = new Cube().apply(moves);
    const s0 = cube0.toFacelets();
    for (let v = 0; v < VIEWS.length; v++) {
      const rel = relabelCube(cube0, v);
      const { moves: sol } = solve(rel, { maxLength: 22, nodes: 3000000 });
      if (!sol) { rbad++; console.log('NO SOLUTION view', v, 'cube', s0); continue; }
      const back = sol.map((m) => INV[v][(m / 3) | 0] * 3 + (m % 3));
      const ck = kitCube2.Cube.fromFacelets(s0);
      ck.apply(back);
      if (!ck.isSolved()) { rbad++; console.log('MAPBACK FAIL view', v, 'cube', s0, 'sol', sol.map(moveName).join(' ')); }
    }
  }
  console.log('relabel test: bad =', rbad, '/ 288');
  // 3. Single-view solve on practice set, budget 2M, vs kit baseline behaviour.
  const manifest = JSON.parse(readFileSync(K + '/practice/reference/manifest.json', 'utf8'));
  const pars = {}; for (const inst of manifest.instances) pars[inst.id] = inst.key.par;
  initTables();
  let total = 0;
  for (let k = 1; k <= 10; k++) {
    const id = 'i' + String(k).padStart(3, '0');
    const cube = Cube.fromFacelets(readFileSync(K + '/practice/input/' + id + '/cube.txt', 'utf8').trim());
    const t1 = Date.now();
    const { moves, nodes } = solve(cube, { maxLength: 22, nodes: 2000000 });
    const m = moves ? moves.length : -1;
    const pts = m < 0 ? 0 : 200 + 800 * Math.min(1, pars[id] / m) ** 2;
    total += pts;
    const check = new kitCube.Cube();
    const ck = kitCube.Cube.fromFacelets(readFileSync(K + '/practice/input/' + id + '/cube.txt', 'utf8').trim());
    ck.apply(moves ?? []);
    console.log(id, 'moves', m, 'nodes', nodes, 'ms', Date.now() - t1, 'pts', pts.toFixed(1), 'solved?', ck.isSolved());
  }
  console.log('single-view 2M score:', Math.round(total * 100));
}
