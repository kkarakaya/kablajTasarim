// “Dönüşleri azalt” ölçümü: örnek projeler × görünümler için önce/sonra dönüş, düz hat, kesişim, rotasız ve süre.
// Çalıştırma: node scripts/build.mjs node scripts/bend-bench.ts .build/bend-bench.mjs && node .build/bend-bench.mjs
import { readFileSync } from 'node:fs';
import { sampleAvionics } from '../src/sampleAvionics';
import { sampleBranched, sampleDense, sampleTwoEnded } from '../src/samples';
import { ViewKind } from '../src/route/schematic';
import { parseProjectText } from '../src/io/projectFile';
import { reduceBends } from '../src/route/optimize';
import { Project } from '../src/model/types';

const file = (n: string) => () => parseProjectText(readFileSync(new URL('../../ornekler/' + n, import.meta.url), 'utf8'), n).project;
const projects: [string, () => Project][] = [
  ['avionics', sampleAvionics], ['branched', sampleBranched], ['dense', sampleDense], ['two', sampleTwoEnded], ['iha-file', file('ornek-iha-aviyonik.demet.json')],
];
const views: ViewKind[] = (process.env.VIEWS ?? 'physical,harness,general').split(',') as ViewKind[];
const compact = process.env.COMPACT === '1';
for (const [name, mk] of projects) {
  for (const v of views) {
    const p = mk();
    if (compact) p.layout.flags = { ...p.layout.flags, hideConnectors: true };
    const t0 = performance.now();
    const r = reduceBends(p, v, {}, {}, 2500);
    const ms = performance.now() - t0;
    console.log(`${name.padEnd(9)} ${v.padEnd(8)} dönüş ${r.before.bends} → ${r.after.bends} · düz ${r.straightBefore} → ${r.straightAfter} · kesişim ${r.before.crossings} → ${r.after.crossings} · rotasız ${r.before.unrouted} → ${r.after.unrouted} · ${Object.keys(r.positions).length} kart, ${Object.keys(r.rowGap).length} satır · ${ms.toFixed(0)} ms`);
  }
}
