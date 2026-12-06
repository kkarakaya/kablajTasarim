// “Hatları düzle” ölçümü (düz çizim): örnek projeler × görünümler için önce/sonra yatay hat, eğik hat, kart içinden geçen
// hat, kesişim ve süre. Çalıştırma: node scripts/build.mjs node scripts/straight-bench.ts .build/straight-bench.mjs && node .build/straight-bench.mjs
import { readFileSync } from 'node:fs';
import { sampleAvionics } from '../src/sampleAvionics';
import { sampleBranched, sampleDense, sampleTwoEnded } from '../src/samples';
import { ViewKind } from '../src/route/schematic';
import { parseProjectText } from '../src/io/projectFile';
import { straightenLines } from '../src/route/straighten';
import { Project } from '../src/model/types';

const file = (n: string) => () => parseProjectText(readFileSync(new URL('../../ornekler/' + n, import.meta.url), 'utf8'), n).project;
const projects: [string, () => Project][] = [
  ['avionics', sampleAvionics], ['branched', sampleBranched], ['dense', sampleDense], ['two', sampleTwoEnded], ['iha-file', file('ornek-iha-aviyonik.demet.json')],
];
const views: ViewKind[] = (process.env.VIEWS ?? 'harness,physical,general,comm,power,ground').split(',') as ViewKind[];
const compact = process.env.COMPACT === '1';
for (const [name, mk] of projects) {
  for (const v of views) {
    const p = mk();
    if (compact) p.layout.flags = { ...p.layout.flags, hideConnectors: true };
    const t0 = performance.now();
    const r = straightenLines(p, v);
    const ms = performance.now() - t0;
    console.log(`| ${name} | ${v} | ${r.total} | ${r.levelBefore} → ${r.levelAfter} | ${r.before.through} → ${r.after.through} | ${r.before.crossings} → ${r.after.crossings} | ${Object.keys(r.positions).length} | ${(ms / 1000).toFixed(2)} s |`);
  }
}
