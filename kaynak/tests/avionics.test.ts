import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleAvionics } from '../src/sampleAvionics';
import { indexOf } from '../src/model/index';
import { planAutoConnect } from '../src/model/autowire';
import { checkNet, checkPair, checkProject, isRs } from '../src/rules/check';
import { buildScene } from '../src/route/schematic';
import { buildHarnessSheet } from '../src/drawing/sheet';
import { fontMeasure } from '../src/export/fonts';
import { buildDocPackage } from '../src/export/package';
import { addConnector, addPins, addUnit, breakoutNet, connectPairs, createHarness } from '../src/model/commands';
import { createProject } from '../src/model/project';
import { History } from '../src/model/tx';
import { Project } from '../src/model/types';

const p0 = sampleAvionics();
const pinOf = (p: Project, path: string) => Object.values(p.pins).find((x) => indexOf(p).pinPath(x.id) === path)!;

test('örnek: 13 unit, umbilical ve test connector, her unit’te ≥3 connector, engel yok', () => {
  const ix = indexOf(p0);
  const tags = ix.units.map((u) => u.tag);
  for (const t of ['FC', 'PSU', 'IMU', 'GNSS', 'CAS', 'TLM', 'ADC', 'UMB', 'TST', 'SRV1', 'SRV4']) assert.ok(tags.includes(t), t);
  assert.equal(ix.units.find((u) => u.tag === 'UMB')!.role, 'umbilical');
  assert.equal(ix.units.find((u) => u.tag === 'TST')!.role, 'test');
  for (const u of ix.units) assert.ok(ix.connectors(u.id).length >= 3, `${u.tag} connector`);
  const wires = Object.values(p0.wires);
  assert.ok(wires.every((w) => w.gauge && w.color && w.wireType), 'wire varsayılanları');
  const blocks = checkProject(p0).filter((f) => f.verdict === 'block');
  assert.equal(blocks.length, 0, JSON.stringify(blocks.slice(0, 3).map((b) => b.message)));
  const plan = planAutoConnect(p0);
  assert.equal(plan.groups.length, 0, 'bağlanmamış net kalmadı');
  console.log(`  örnek: ${ix.units.length} unit, ${Object.keys(p0.connectors).length} connector, ${wires.length} wire, ${Object.keys(p0.splices).length} splice, ${ix.harnesses.length} harness; atlanan ${plan.skipped.length}`);
});

test('RS-422: TX karşı uçta RX\'e çaprazlandı; her nette tek sürücü, aynı polarite', () => {
  const ix = indexOf(p0);
  const rsNets = Object.values(p0.nets).filter((n) => ix.traceNet(n.id).pins.some((id) => isRs(p0.pins[id])));
  assert.ok(rsNets.length >= 40, `RS-422 net sayısı ${rsNets.length}`);
  for (const n of rsNets) {
    const pins = ix.traceNet(n.id).pins.map((id) => p0.pins[id]);
    assert.equal(pins.filter((x) => x.direction === 'out').length, 1, `${n.label} tek sürücü`);
    assert.ok(pins.filter((x) => x.direction === 'in').length >= 1, `${n.label} alıcı`);
    assert.equal(new Set(pins.map((x) => x.polarity)).size, 1, `${n.label} polarite`);
    assert.deepEqual(checkNet(p0, n.id), []);
  }
  // FC → IMU: FC/J2 IMU_TX+ ↔ IMU/J2 RX+ (ve test connector izleme ucu); IMU TX+ ↔ FC IMU_RX+
  const fcTx = pinOf(p0, 'FC/J2/1'), imuRx = pinOf(p0, 'IMU/J2/3'), imuTx = pinOf(p0, 'IMU/J2/1'), fcRx = pinOf(p0, 'FC/J2/3');
  assert.equal(fcTx.signal, 'IMU_TX+'); assert.equal(imuRx.signal, 'RX+');
  assert.ok(ix.counterparts(fcTx.id).includes(imuRx.id), 'FC TX+ → IMU RX+');
  assert.ok(ix.counterparts(imuTx.id).includes(fcRx.id), 'IMU TX+ → FC RX+');
  assert.ok(ix.counterparts(fcTx.id).map((id) => ix.pinPath(id)).some((x) => x.startsWith('TST/')), 'izleme ucu FC TX hattında');
  assert.ok(!ix.counterparts(imuTx.id).some((id) => ix.pinPath(id).startsWith('TST/')), 'izleme ucu IMU TX hattında değil');
  // PPS: GNSS tek verici → FC, IMU, ADC ve test
  const pps = pinOf(p0, 'GNSS/J2/6');
  assert.equal(ix.counterparts(pps.id).length, 4);
});

test('RS-422: yanlış elle bağlantılar engellenir (TX–TX, RX–RX, ters polarite)', () => {
  const p = createProject('rs'); const h = new History(p);
  const ids = h.run('kur', (w) => {
    const A = addUnit(w, { name: 'A' }), B = addUnit(w, { name: 'B' });
    const a = addConnector(w, A.id), b = addConnector(w, B.id);
    const rows = (pg: string) => [
      { cavity: '1', signal: 'TX+', kind: 'comm' as const, direction: 'out' as const, protocol: 'RS-422', pairGroup: pg, polarity: '+' as const },
      { cavity: '2', signal: 'TX-', kind: 'comm' as const, direction: 'out' as const, protocol: 'RS-422', pairGroup: pg, polarity: '-' as const },
      { cavity: '3', signal: 'RX+', kind: 'comm' as const, direction: 'in' as const, protocol: 'RS-422', pairGroup: pg, polarity: '+' as const },
      { cavity: '4', signal: 'RX-', kind: 'comm' as const, direction: 'in' as const, protocol: 'RS-422', pairGroup: pg, polarity: '-' as const }];
    addPins(w, a.id, rows('A-B')); addPins(w, b.id, rows('A-B'));
    return { a: a.id, b: b.id };
  });
  const pin = (c: string, cav: string) => Object.values(p.pins).find((x) => x.connectorId === c && x.cavity === cav)!.id;
  assert.equal(checkPair(p, pin(ids.a, '1'), pin(ids.b, '1')).verdict, 'block', 'TX+–TX+');
  assert.equal(checkPair(p, pin(ids.a, '3'), pin(ids.b, '3')).verdict, 'block', 'RX+–RX+');
  assert.equal(checkPair(p, pin(ids.a, '1'), pin(ids.b, '4')).verdict, 'block', 'TX+–RX−');
  assert.equal(checkPair(p, pin(ids.a, '1'), pin(ids.b, '3')).verdict, 'ok', 'TX+–RX+');
  // Otomatik bağla çaprazlar: 4 wire, hepsi TX→RX
  const plan = planAutoConnect(p);
  assert.equal(plan.groups.length, 4);
  for (const g of plan.groups) assert.equal(p.pins[g.source].direction, 'out');
  // Yalnız + bacak bağlanırsa bağ bütünlüğü engeli
  const H = h.run('k', (w) => createHarness(w));
  h.run('b', (w) => connectPairs(w, H.id, [{ a: pin(ids.a, '1'), b: pin(ids.b, '3') }]));
  assert.ok(checkProject(p).some((f) => f.ruleId === 'R-RS422' && f.verdict === 'block'), 'tek bacak');
});

test('umbilical’a / test connector’a çıkar: RS-422 ucu alıcı olur, net korunur', () => {
  const p = sampleAvionics();
  const ix = indexOf(p);
  const tst = ix.units.find((u) => u.tag === 'TST')!;
  const imuTx = pinOf(p, 'IMU/J2/1');
  const wire = ix.wiresOfPin(imuTx.id)[0];
  const h = new History(p);
  const r = h.run('çıkar', (w) => breakoutNet(w, wire.id, tst.id));
  const tap = p.pins[r.pinId];
  assert.equal(tap.direction, 'in'); assert.equal(tap.polarity, '+'); assert.equal(tap.channel, 'IMU'); assert.equal(tap.scope, 'test');
  assert.deepEqual(checkNet(p, wire.netId), []);
  assert.throws(() => h.run('tekrar', (w) => breakoutNet(w, wire.id, tst.id)));
});

test('örnek: görünümler çakışmasız ve rotalı, sheet’ler ve doküman paketi üretilir', async () => {
  const p = structuredClone(p0); p.layout.flags = { ...p.layout.flags, ortho: true }; // 2.2 dik açılı rotalama davranışı
  for (const v of ['physical', 'general', 'comm', 'power', 'ground'] as const) {
    const s = buildScene(p, v);
    console.log(`  ${v}: ${s.edges.length} kenar, rotasız ${s.unrouted.length} ${s.unrouted.slice(0, 4).map((u) => u.from + '>' + u.to).join(', ')}`);
    assert.equal(s.overlapPx, 0, v);
    assert.equal(s.unrouted.length, 0, `${v} rotasız`);
  }
  const m = fontMeasure();
  for (const h of indexOf(p).harnesses) {
    const r = buildHarnessSheet(p, h.id, m, { paper: 'A3' });
    assert.equal(Object.keys(r.wireIndex).length, indexOf(p).wiresOfHarness(h.id).length, `${h.code} wire kapsamı`);
  }
  const pkg = await buildDocPackage(p, m, { date: '2026-11-27', version: 'test' });
  const names = pkg.files.map((f) => f.name);
  assert.ok(names.includes('MANIFEST.txt') && names.includes('3-BOM-proje.xlsx'));
  console.log(`  doküman paketi: ${names.length} dosya, ${(pkg.zip.length / 1024).toFixed(0)} KB`);
});
