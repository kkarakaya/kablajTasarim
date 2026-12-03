// Ölçek ölçümü: 300 unit, 2.000 connector, 40.000 pin, 15.000 wire, 750 harness.
import { writeFileSync, mkdirSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { createProject } from '../src/model/project';
import { indexOf, ModelIndex } from '../src/model/index';
import { Project } from '../src/model/types';
import { parseProjectText, serialize } from '../src/io/projectFile';
import { buildScene } from '../src/route/schematic';
import { buildHarnessSheet } from '../src/drawing/sheet';
import { fontMeasure } from '../src/export/fonts';
import { pagesToPdf } from '../src/export/pdf';
import { checkProject } from '../src/rules/check';

const t = () => performance.now();
function stats(xs: number[]) { const s = [...xs].sort((a, b) => a - b); return { n: xs.length, med: +s[Math.floor(s.length / 2)].toFixed(2), p95: +s[Math.floor(s.length * 0.95)].toFixed(2), max: +s[s.length - 1].toFixed(2) }; }

function synth(): Project {
  const p = createProject('Sentetik ölçek projesi');
  const kinds = ['comm', 'comm', 'power', 'ground', 'discrete'] as const;
  for (let s = 0; s < 15; s++) p.subsystems['sub' + s] = { id: 'sub' + s, name: `Alt sistem ${s + 1}` };
  const conIds: string[] = [];
  for (let u = 0; u < 300; u++) {
    const id = 'u' + u;
    p.units[id] = { id, tag: 'U' + u, name: `Unit ${u}`, subsystemId: 'sub' + (u % 15), partNumber: `PN-${1000 + u}` };
    p.layout.units[id] = { x: 80 + (Math.floor(u / 15) % 5) * 380, y: 80 + (u % 15) * 160 };
    const nCon = u < 200 ? 7 : 6; // 200*7 + 100*6 = 2000
    for (let c = 0; c < nCon; c++) {
      const cid = `c${u}_${c}`; conIds.push(cid);
      p.connectors[cid] = { id: cid, unitId: id, label: 'J' + (c + 1) };
      for (let k = 1; k <= 20; k++) p.pins[`p${u}_${c}_${k}`] = { id: `p${u}_${c}_${k}`, connectorId: cid, cavity: String(k), signal: `S${u}_${c}_${k}`, kind: kinds[k % 5], state: 'open' };
    }
  }
  // 750 harness × 20 wire, her harness iki connector arasında (aynı alt sistem içinde)
  for (let h = 0; h < 750; h++) {
    const hid = 'h' + h;
    p.harnesses[hid] = { id: hid, code: 'W' + (h + 1), name: `Harness ${h + 1}`, status: 'draft' };
    const a = conIds[(h * 2) % conIds.length], b = conIds[(h * 2 + 1 + 14 * 7) % conIds.length];
    const ca = p.connectors[a], cb = p.connectors[b];
    p.harnessEnds[hid + 'a'] = { id: hid + 'a', harnessId: hid, connectorId: a, branchCode: 'D1', harnessLabel: 'P1', branchLengthMm: null };
    p.harnessEnds[hid + 'b'] = { id: hid + 'b', harnessId: hid, connectorId: b, branchCode: 'D2', harnessLabel: 'P2', branchLengthMm: null };
    for (let k = 1; k <= 20; k++) {
      const pa = `p${a.slice(1)}_${k}`, pb = `p${b.slice(1)}_${k}`;
      const nid = `n${h}_${k}`;
      p.nets[nid] = { id: nid, label: `NET_${h}_${k}`, kind: p.pins[pa].kind };
      p.wires[`w${h}_${k}`] = { id: `w${h}_${k}`, harnessId: hid, number: k, netId: nid, a: { kind: 'pin', unitId: ca.unitId, connectorId: a, pinId: pa }, b: { kind: 'pin', unitId: cb.unitId, connectorId: b, pinId: pb }, gauge: '22', color: 'BEYAZ', wireType: 'M22759/16-22', lengthMm: null };
    }
  }
  p.modelRev = 1;
  return p;
}

const out: Record<string, unknown> = { node: process.version, cpu: cpus()[0]?.model, cores: cpus().length, memGB: +(totalmem() / 2 ** 30).toFixed(1) };
let t0 = t();
const p = synth();
out.counts = { units: Object.keys(p.units).length, connectors: Object.keys(p.connectors).length, pins: Object.keys(p.pins).length, wires: Object.keys(p.wires).length, harnesses: Object.keys(p.harnesses).length };
out.generateMs = +(t() - t0).toFixed(0);
t0 = t(); const text = serialize(p); out.serializeMs = +(t() - t0).toFixed(0); out.fileMB = +(text.length / 1e6).toFixed(1);
mkdirSync('.build', { recursive: true });
writeFileSync('.build/sentetik-olcek.demet.json', text);
const opens: number[] = [];
let q: Project = p;
for (let i = 0; i < 3; i++) { t0 = t(); q = parseProjectText(text, 'x').project; indexOf(q); opens.push(t() - t0); }
out.openParseValidateIndexMs = stats(opens);
const idxs: number[] = [];
for (let i = 0; i < 5; i++) { t0 = t(); new ModelIndex(q); idxs.push(t() - t0); }
out.indexBuildMs = stats(idxs);
const ix = indexOf(q);
t0 = t(); ix.search; out.searchIndexBuildMs = +(t() - t0).toFixed(0);
const queries = ['U17/J3/12', 'W512-7', 'Unit 250', 'NET_100_3', 'PN-1200', 'J5', 'S299_5_20', 'W1', 'u2', 'U150/J1'];
const sq: number[] = [];
for (let r = 0; r < 10; r++) for (const s of queries) { t0 = t(); ix.find(s, 40); sq.push(t() - t0); }
out.searchMs = stats(sq);
const cp: number[] = [];
const pins = Object.keys(q.pins);
for (let i = 0; i < 200; i++) { const id = pins[(i * 197) % pins.length]; t0 = t(); ix.counterparts(id); cp.push(t() - t0); }
out.counterpartMs = stats(cp);
const pv: number[] = [];
for (let i = 0; i < 50; i++) { const c = Object.keys(q.connectors)[(i * 37) % 2000]; t0 = t(); ix.pins(c).map((x) => ix.pinStatus(x.id)); pv.push(t() - t0); }
out.pinViewMs = stats(pv);
const sc: number[] = [];
for (let i = 0; i < 3; i++) { t0 = t(); buildScene(q, 'physical', { subsystemId: 'sub' + i }); sc.push(t() - t0); }
out.sceneSubsystemMs = stats(sc);
const s0 = buildScene(q, 'physical', { subsystemId: 'sub0' });
out.sceneSubsystem0 = { cards: s0.cards.length, edges: s0.edges.length, unrouted: s0.unrouted.length, overlapPx: s0.overlapPx };
const m = fontMeasure();
const sh: number[] = [];
for (let i = 0; i < 3; i++) { t0 = t(); buildHarnessSheet(q, 'h' + (i * 100), m, { paper: 'A3' }); sh.push(t() - t0); }
out.sheetBuildMs = stats(sh);
t0 = t(); const pdf = await pagesToPdf(buildHarnessSheet(q, 'h5', m, { paper: 'A3' }).pages, { title: 'W6' }); out.pdfMs = +(t() - t0).toFixed(0); out.pdfKB = +(pdf.length / 1024).toFixed(0);
t0 = t(); const f = checkProject(q, 'h5'); out.ruleCheckOneHarnessMs = +(t() - t0).toFixed(1); out.ruleFindings = f.length;
console.log(JSON.stringify(out, null, 2));
writeFileSync('outputs/olcek-olcumu-node.json', JSON.stringify(out, null, 2));
