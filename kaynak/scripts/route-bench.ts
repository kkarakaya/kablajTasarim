// Rota kalitesi ölçümü: örnek projeler × görünümler için kesişim, dönüş, rotasız, çakışma ve süre.
// Çalıştırma: node scripts/build.mjs node scripts/route-bench.ts .build/route-bench.mjs && node .build/route-bench.mjs
import { readFileSync } from 'node:fs';
import { sampleAvionics } from '../src/sampleAvionics';
import { sampleBranched, sampleDense, sampleTwoEnded } from '../src/samples';
import { buildScene, ViewKind } from '../src/route/schematic';
import { parseProjectText } from '../src/io/projectFile';
import { autoLayoutPositions } from '../src/route/autolayout';
import { Project } from '../src/model/types';

const file = (n: string) => () => parseProjectText(readFileSync(new URL('../../ornekler/' + n, import.meta.url), 'utf8'), n).project;
const projects: [string, () => Project][] = [
  ['avionics', sampleAvionics], ['avionics+auto', () => { const p = sampleAvionics(); const pos = autoLayoutPositions(p); for (const [id, v] of Object.entries(pos)) p.layout.units[id] = { ...p.layout.units[id], ...v }; return p; }],
  ['branched', sampleBranched], ['dense', sampleDense], ['two', sampleTwoEnded], ['iha-file', file('ornek-iha-aviyonik.demet.json')],
];
const views: ViewKind[] = ['physical', 'harness', 'general', 'comm', 'power', 'ground'];
const grid = Number(process.argv[2] ?? 8);
const cv = (process.env.COST ?? '').split(',').map(Number);
const cost = cv.length === 4 ? { turn: cv[0], cross: cv[1], near: cv[2], bundle: cv[3] } : undefined;
const improve = process.env.IMPROVE !== '0';
const tot = { cross: 0, bends: 0, unrouted: 0, overlap: 0, ms: 0, edges: 0 };
for (const [name, mk] of projects) {
  const p = mk();
  const row: string[] = [];
  for (const v of views) {
    const t0 = performance.now();
    const s = buildScene(p, v, {}, undefined, { grid, cost, improve });
    const ms = performance.now() - t0;
    const ok = s.edges.filter((e) => e.ok);
    const bends = ok.reduce((n, e) => n + Math.max(0, e.points.length - 2), 0);
    tot.cross += s.crossings.length; tot.bends += bends; tot.unrouted += s.unrouted.length; tot.overlap += s.overlapPx; tot.ms += ms; tot.edges += s.edges.length;
    row.push(`${v}:${s.edges.length}e x${s.crossings.length} b${bends}${s.unrouted.length ? ' U' + s.unrouted.length : ''}${s.overlapPx ? ' O' + s.overlapPx : ''} ${ms.toFixed(0)}ms`);
  }
  if (!process.env.QUIET) console.log(name.padEnd(14), row.join(' | '));
}
console.log('TOPLAM', JSON.stringify({ ...tot, ms: Math.round(tot.ms) }));
