// Rubik's Cube solver entry: Kociemba two-phase (ID A*), six rotated views, keep-best.
// Reads /input/<id>/cube.txt (or MAKEFUN_INPUT_DIR), writes /output/<id>/solution.txt
// as a space-separated move string in the half-turn metric (U, U2, U', ...).
// One run covers the whole set of 10 cubes; the node budget (never the clock) bounds
// the search, so two runs write byte-identical answers.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName, initTables, solveMultiView } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
for (const id of readdirSync(I).sort()) {
  const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const { moves } = solveMultiView(cube, { nodesPerView: 10000000, maxLength: 22, viewCount: 6 });
  // Progress on stderr only: never part of the answer files, so determinism is untouched.
  console.error(`${id}: ${moves === null ? 'no solution' : moves.length + ' moves'}`);
  mkdirSync(join(O, id), { recursive: true });
  const dest = join(O, id, 'solution.txt');
  rmSync(dest, { force: true }); // remove only the destination file, never the output dir
  writeFileSync(dest, (moves ?? []).map(moveName).join(' ') + '\n');
}
