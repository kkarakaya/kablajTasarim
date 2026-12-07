import { checkPair, Finding } from '../rules/check';
import { applyPack } from '../rules/pack';
import { indexOf, natCmp } from './index';
import { newId, suggestLetterTag, suggestNumbered, wireDefaultsFor } from './project';
import { Writer } from './tx';
import {
  CatalogPart, Connector, End, Harness, HarnessEnd, Id, Net, Pin, Project, Splice, Unit, UnitTemplate, Wire,
} from './types';

// Tüm komutlar Writer üzerinde çalışır; History.run içinde çağrılır ve atomiktir.

export class BlockedError extends Error {
  constructor(public findings: Finding[]) { super(findings.map((f) => f.message).join('\n')); }
}

export function nextUnitPos(p: Project): { x: number; y: number } {
  const n = Object.keys(p.units).length;
  const col = n % 4, row = Math.floor(n / 4);
  return { x: 80 + col * 380, y: 80 + row * 300 };
}

export function addUnit(w: Writer, fields: Partial<Unit> & { name: string }, pos?: { x: number; y: number }): Unit {
  const p = w.p;
  const tag = fields.tag?.trim() || suggestLetterTag(Object.values(p.units).map((u) => u.tag));
  if (Object.values(p.units).some((u) => u.tag === tag)) throw new Error(`"${tag}" kimliği zaten kullanılıyor.`);
  const u: Unit = { ...fields, id: newId('unit'), tag, name: fields.name.trim() || tag };
  w.put('units', u);
  w.layout(u.id, pos ?? nextUnitPos(p));
  return u;
}

export function updateUnit(w: Writer, id: Id, fields: Partial<Unit>) {
  if (fields.tag !== undefined) {
    const t = fields.tag.trim();
    if (!t) throw new Error('Unit kimliği boş olamaz.');
    if (Object.values(w.p.units).some((u) => u.tag === t && u.id !== id)) throw new Error(`"${t}" kimliği zaten kullanılıyor.`);
    fields.tag = t;
  }
  w.patch<Unit>('units', id, fields);
}

export function deleteUnit(w: Writer, id: Id) {
  for (const c of Object.values(w.p.connectors)) if (c.unitId === id) deleteConnector(w, c.id);
  w.del('units', id);
  w.layout(id, undefined);
}

export function addConnector(w: Writer, unitId: Id, fields: Partial<Connector> = {}): Connector {
  const used = Object.values(w.p.connectors).filter((c) => c.unitId === unitId).map((c) => c.label);
  const label = fields.label?.trim() || suggestNumbered('J', used);
  if (used.includes(label)) throw new Error(`Bu unit’te "${label}" zaten var.`);
  return w.put('connectors', { ...fields, id: newId('con'), unitId, label });
}

export function updateConnector(w: Writer, id: Id, fields: Partial<Connector>) {
  const c = w.p.connectors[id];
  if (fields.label !== undefined) {
    const l = fields.label.trim();
    if (!l) throw new Error('Connector etiketi boş olamaz.');
    if (Object.values(w.p.connectors).some((x) => x.unitId === c.unitId && x.label === l && x.id !== id)) throw new Error(`Bu unit’te "${l}" zaten var.`);
    fields.label = l;
  }
  w.patch<Connector>('connectors', id, fields);
}

export function deleteConnector(w: Writer, id: Id) {
  for (const pin of Object.values(w.p.pins)) if (pin.connectorId === id) deletePin(w, pin.id);
  for (const e of Object.values(w.p.harnessEnds)) if (e.connectorId === id) w.del('harnessEnds', e.id);
  w.del('connectors', id);
  if (w.p.layout.sides?.[id]) w.view('sides', id, undefined);
}

export type PinInput = Partial<Omit<Pin, 'id' | 'connectorId'>> & { cavity: string };

export function addPins(w: Writer, connectorId: Id, rows: PinInput[], mode: 'add' | 'merge' = 'merge'): { added: number; updated: number } {
  const existing = new Map(Object.values(w.p.pins).filter((x) => x.connectorId === connectorId).map((x) => [x.cavity, x]));
  let added = 0, updated = 0;
  for (const r of rows) {
    const cav = String(r.cavity).trim();
    if (!cav) continue;
    const ex = existing.get(cav);
    if (ex) {
      if (mode === 'add') throw new Error(`Pin ${cav} zaten var.`);
      w.put('pins', { ...ex, ...clean(r), cavity: cav });
      updated++;
    } else {
      const pin: Pin = { signal: '', kind: 'unknown', state: 'open', ...clean(r), cavity: cav, id: newId('pin'), connectorId };
      w.put('pins', pin);
      existing.set(cav, pin);
      added++;
    }
  }
  return { added, updated };
}

function clean<T extends object>(o: T): Partial<T> {
  const r: any = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) r[k] = v;
  return r;
}

export function updatePins(w: Writer, ids: Id[], fields: Partial<Pin>) {
  for (const id of ids) {
    if (fields.cavity !== undefined) {
      const pin = w.p.pins[id];
      if (Object.values(w.p.pins).some((x) => x.connectorId === pin.connectorId && x.cavity === fields.cavity && x.id !== id)) throw new Error(`Pin ${fields.cavity} bu connector’da zaten var.`);
    }
    w.patch<Pin>('pins', id, fields);
  }
}

export function deletePin(w: Writer, id: Id) {
  for (const wire of Object.values(w.p.wires)) if (endHasPin(wire.a, id) || endHasPin(wire.b, id)) deleteWire(w, wire.id);
  w.del('pins', id);
}
const endHasPin = (e: End, id: Id) => e.kind === 'pin' && e.pinId === id;

/** Sıralı pin numaraları oluştur (ör. 1..37). */
export function generatePins(w: Writer, connectorId: Id, count: number, start = 1) {
  const rows: PinInput[] = [];
  for (let i = 0; i < count; i++) rows.push({ cavity: String(start + i) });
  return addPins(w, connectorId, rows);
}

/** Protokol grubunu (ör. RS-422 kanal 1) seçili pinlere bir kerede uygula. Gerçek pin sırası kullanıcı seçimidir. */
export interface GroupProfile { name: string; protocol: string; kind: Pin['kind']; members: { signal: string; polarity?: '+' | '-'; direction?: Pin['direction'] }[] }
export const GROUP_PROFILES: GroupProfile[] = [
  { name: 'RS-422 (TX/RX çifti)', protocol: 'RS-422', kind: 'comm', members: [
    { signal: 'TX+', polarity: '+', direction: 'out' }, { signal: 'TX-', polarity: '-', direction: 'out' },
    { signal: 'RX+', polarity: '+', direction: 'in' }, { signal: 'RX-', polarity: '-', direction: 'in' }] },
  { name: 'Ethernet 100BASE-TX', protocol: 'Ethernet', kind: 'comm', members: [
    { signal: 'TD+', polarity: '+', direction: 'bidir' }, { signal: 'TD-', polarity: '-', direction: 'bidir' },
    { signal: 'RD+', polarity: '+', direction: 'bidir' }, { signal: 'RD-', polarity: '-', direction: 'bidir' }] },
  { name: 'ARINC 429 (A/B)', protocol: 'ARINC 429', kind: 'comm', members: [
    { signal: 'A', polarity: '+' }, { signal: 'B', polarity: '-' }] },
  { name: 'CAN', protocol: 'CAN', kind: 'comm', members: [
    { signal: 'CAN_H', polarity: '+', direction: 'bidir' }, { signal: 'CAN_L', polarity: '-', direction: 'bidir' }] },
  { name: '28 V güç + dönüş', protocol: '', kind: 'power', members: [{ signal: '28V' }, { signal: '28V_RTN' }] },
];

export function applyGroup(w: Writer, pinIds: Id[], profile: GroupProfile, channel: string, prefix = '') {
  if (profile.protocol === 'RS-422') {
    // RS-422: pin adları cihazın kendi diliyle (TX±/RX±); iki uç aynı bağ adını taşır, çaprazlamayı uygulama yapar
    pinIds.forEach((id, i) => {
      const m = profile.members[i % profile.members.length];
      w.patch<Pin>('pins', id, { signal: (prefix ? prefix + '_' : '') + m.signal, kind: 'comm', protocol: 'RS-422', pairGroup: channel || 'RS-422', channel: undefined, polarity: m.polarity ?? '', direction: m.direction });
    });
    return;
  }
  pinIds.forEach((id, i) => {
    const m = profile.members[i % profile.members.length];
    const isRtn = profile.kind === 'power' && /RTN/.test(m.signal);
    w.patch<Pin>('pins', id, {
      signal: (prefix ? prefix + '_' : '') + m.signal + (channel ? '_' + channel : ''),
      kind: isRtn ? 'ground' : profile.kind,
      protocol: profile.protocol || undefined,
      channel: channel || undefined,
      pairGroup: `${profile.protocol || profile.name}${channel ? '-' + channel : ''}`,
      polarity: m.polarity ?? '',
      direction: m.direction,
    });
  });
}

// --- Harness ---------------------------------------------------------------

export function createHarness(w: Writer, fields: Partial<Harness> = {}): Harness {
  const code = fields.code?.trim() || suggestNumbered('W', Object.values(w.p.harnesses).map((h) => h.code));
  if (Object.values(w.p.harnesses).some((h) => h.code === code)) throw new Error(`"${code}" kablajı zaten var.`);
  // Parça ve sheet numarası proje numarasından önerilir; gerektiğinde düzenlenir
  return w.put('harnesses', { name: `${code} kablajı`, status: 'draft', partNumber: `${w.p.number}-${code}`, drawingNo: `${w.p.number}-${code}-TR`, revision: w.p.revision, ...fields, id: newId('har'), code });
}

export function ensureHarnessEnd(w: Writer, harnessId: Id, connectorId: Id): HarnessEnd {
  const ex = Object.values(w.p.harnessEnds).find((e) => e.harnessId === harnessId && e.connectorId === connectorId);
  if (ex) return ex;
  const used = Object.values(w.p.harnessEnds).filter((e) => e.harnessId === harnessId);
  const code = suggestNumbered('D', used.map((e) => e.branchCode));
  const c = w.p.connectors[connectorId];
  // Mating part: connector’da yoksa device partnın katalogdaki ilk eşi önerilir
  const dev = c?.catalogPartId ? w.p.catalog[c.catalogPartId] : undefined;
  const mate = c?.matingPartId ?? dev?.matingPartIds?.find((id) => w.p.catalog[id]);
  return w.put('harnessEnds', { id: newId('hend'), harnessId, connectorId, branchCode: code, harnessLabel: 'P' + (c?.label.replace(/^\D+/, '') || used.length + 1), matingPartId: mate, branchLengthMm: null });
}

function nextWireNumber(p: Project, harnessId: Id): number {
  let m = 0;
  for (const x of Object.values(p.wires)) if (x.harnessId === harnessId && x.number > m) m = x.number;
  return m + 1;
}

export interface ConnectResult { created: Wire[]; skipped: { a: Id; b: Id; findings: Finding[] }[] }

/** Pin çiftlerini bağlar. Engel içeren çiftler oluşturulmaz ve raporlanır. */
export function connectPairs(w: Writer, harnessId: Id, pairs: { a: Id; b: Id }[], defaults: Partial<Wire> = {}, allowReview = true): ConnectResult {
  const p = w.p;
  const res: ConnectResult = { created: [], skipped: [] };
  for (const { a, b } of pairs) {
    const r = checkPair(p, a, b);
    if (r.verdict === 'block' || (!allowReview && r.verdict === 'review')) { res.skipped.push({ a, b, findings: r.findings }); continue; }
    const pa = p.pins[a], pb = p.pins[b];
    const ca = p.connectors[pa.connectorId], cb = p.connectors[pb.connectorId];
    ensureHarnessEnd(w, harnessId, ca.id);
    ensureHarnessEnd(w, harnessId, cb.id);
    const kind = pa.kind !== 'unknown' ? pa.kind : pb.kind;
    const net: Net = w.put('nets', { id: newId('net'), label: pa.signal || pb.signal || `NET-${Object.keys(p.nets).length + 1}`, kind });
    const wire: Wire = w.put('wires', {
      id: newId('wire'), harnessId, number: nextWireNumber(p, harnessId), netId: net.id,
      a: { kind: 'pin', unitId: ca.unitId, connectorId: ca.id, pinId: a },
      b: { kind: 'pin', unitId: cb.unitId, connectorId: cb.id, pinId: b },
      lengthMm: null, ...wireDefaultsFor(p, kind, pa.polarity || pb.polarity), ...clean(defaults),
    });
    res.created.push(wire);
    // indeks bir sonraki çift için güncellensin (sonlandırma kuralı)
    p.modelRev++;
  }
  return res;
}

export function updateWire(w: Writer, id: Id, fields: Partial<Wire>) { w.patch<Wire>('wires', id, fields); }

/**
 * Wire'ın bir ucunu başka bir pine taşır. Karşı uçla kural denetimi yapılır; engel varsa işlem yapılmaz (BlockedError).
 * Yeni connector için harness ucu (branch) oluşturulur, eski connector'da wire kalmadıysa eski uç kaldırılır.
 */
export function rewireEnd(w: Writer, wireId: Id, side: 'a' | 'b', pinId: Id): Wire {
  const p = w.p;
  const wire = p.wires[wireId];
  if (!wire) throw new Error('Wire bulunamadı.');
  const old = wire[side], other = side === 'a' ? wire.b : wire.a;
  if (old.kind === 'pin' && old.pinId === pinId) return wire;
  const pin = p.pins[pinId];
  if (!pin) throw new Error('Pin bulunamadı.');
  if (other.kind === 'pin' && other.pinId === pinId) throw new BlockedError([{ ruleId: 'R-SAME', verdict: 'block', a: '', b: '', message: 'Wire’ın iki ucu aynı pine bağlanamaz.', inputs: {} }]);
  const idx = indexOf(p);
  const counter = other.kind === 'pin' ? [other.pinId] : idx.traceNet(wire.netId).pins.filter((x) => !(old.kind === 'pin' && x === old.pinId));
  for (const o of counter) {
    const r = checkPair(p, pinId, o, { ignoreWireId: wireId, viaSplice: other.kind === 'splice' });
    const blocks = r.findings.filter((f) => f.verdict === 'block');
    if (blocks.length) throw new BlockedError(blocks);
  }
  const c = p.connectors[pin.connectorId];
  ensureHarnessEnd(w, wire.harnessId, c.id);
  const next = w.patch<Wire>('wires', wireId, { [side]: { kind: 'pin', unitId: c.unitId, connectorId: c.id, pinId } } as Partial<Wire>);
  if (old.kind === 'pin' && old.connectorId !== c.id) {
    const still = Object.values(p.wires).some((x) => x.harnessId === wire.harnessId && [x.a, x.b].some((e) => e.kind === 'pin' && e.connectorId === old.connectorId));
    if (!still) for (const he of Object.values(p.harnessEnds)) if (he.harnessId === wire.harnessId && he.connectorId === old.connectorId) w.del('harnessEnds', he.id);
  }
  // indeks bir sonraki sorgu için güncellensin
  p.modelRev++;
  return next;
}

/** Harness'ı tüm wire, splice ve uçlarıyla sil (pinler ve unit'ler kalır). */
export function deleteHarness(w: Writer, harnessId: Id) {
  for (const x of Object.values(w.p.wires)) if (x.harnessId === harnessId) deleteWire(w, x.id);
  for (const s of Object.values(w.p.splices)) if (s.harnessId === harnessId) w.del('splices', s.id);
  for (const e of Object.values(w.p.harnessEnds)) if (e.harnessId === harnessId) w.del('harnessEnds', e.id);
  w.del('harnesses', harnessId);
  if (w.p.layout.nodes?.['hub:' + harnessId]) w.node('hub:' + harnessId, undefined);
}

/** Splice'ı ona bağlı tüm segmentlerle kaldır. */
export function deleteSplice(w: Writer, spliceId: Id) {
  for (const x of Object.values(w.p.wires)) if ([x.a, x.b].some((e) => e.kind === 'splice' && e.spliceId === spliceId)) deleteWire(w, x.id);
  w.del('splices', spliceId);
  if (w.p.layout.nodes?.[spliceId]) w.node(spliceId, undefined);
}

/** Bir branch'i (harness'ın bir connector ucunu) o uca giden wire'larla kaldır. */
export function deleteBranch(w: Writer, endId: Id) {
  const e = w.p.harnessEnds[endId]; if (!e) return;
  for (const x of Object.values(w.p.wires)) if (x.harnessId === e.harnessId && [x.a, x.b].some((q) => q.kind === 'pin' && q.connectorId === e.connectorId)) deleteWire(w, x.id);
  w.del('harnessEnds', endId);
}

export function deleteWire(w: Writer, id: Id) {
  const wire = w.p.wires[id];
  if (!wire) return;
  w.del('wires', id);
  const remaining = Object.values(w.p.wires);
  if (!remaining.some((x) => x.netId === wire.netId)) w.del('nets', wire.netId);
  for (const e of [wire.a, wire.b]) if (e.kind === 'splice' && !remaining.some((x) => (x.a.kind === 'splice' && x.a.spliceId === e.spliceId) || (x.b.kind === 'splice' && x.b.spliceId === e.spliceId))) w.del('splices', e.spliceId);
  // kullanılmayan harness uçlarını kaldır
  for (const e of [wire.a, wire.b]) if (e.kind === 'pin') {
    const still = remaining.some((x) => x.harnessId === wire.harnessId && ((x.a.kind === 'pin' && x.a.connectorId === e.connectorId) || (x.b.kind === 'pin' && x.b.connectorId === e.connectorId)));
    if (!still) for (const he of Object.values(w.p.harnessEnds)) if (he.harnessId === wire.harnessId && he.connectorId === e.connectorId) w.del('harnessEnds', he.id);
  }
}

export interface BranchPreview { cut: string; keeps: string; segments: string[]; newEnd: string; findings: Finding[]; verdict: 'ok' | 'review' | 'block' }

/** Branch ekleme önizlemesi: hangi segment bölünecek, hangi yeni uçlar oluşacak. */
export function previewBranch(p: Project, wireId: Id, targetPinId: Id): BranchPreview {
  const idx = indexOf(p);
  const wire = p.wires[wireId];
  const h = p.harnesses[wire.harnessId];
  const existingSp = wire.a.kind === 'splice' ? wire.a : wire.b.kind === 'splice' ? wire.b : null;
  const spCode = existingSp ? p.splices[existingSp.spliceId].code : suggestNumbered('SP', idx.splicesOf(h.id).map((s) => s.code));
  const net = idx.traceNet(wire.netId);
  const findings: Finding[] = [];
  for (const pin of net.pins) findings.push(...checkPair(p, pin, targetPinId, { viaSplice: true }).findings.filter((f) => f.ruleId !== 'R-TERM'));
  const term = idx.wiresOfPin(targetPinId).length;
  if (term >= p.rulePack.maxTerminationsPerCavity) findings.push(...applyPack(p, [{ ruleId: 'R-TERM', verdict: 'block', a: idx.pinPath(targetPinId), b: '', message: `${idx.pinPath(targetPinId)} zaten sonlandırılmış.`, inputs: {} }]));
  const next = nextWireNumber(p, h.id);
  const code = idx.wireCode(wire);
  const verdict = findings.some((f) => f.verdict === 'block') ? 'block' : findings.some((f) => f.verdict === 'review') ? 'review' : 'ok';
  if (existingSp) {
    return { cut: '—', keeps: code, segments: [`${h.code}-${next}: ${h.code}/${spCode} → ${idx.pinPath(targetPinId)}`], newEnd: idx.pinPath(targetPinId), findings, verdict };
  }
  return {
    cut: `${code}: ${idx.endPath(wire.a)} → ${idx.endPath(wire.b)}`,
    keeps: `${code}: ${idx.endPath(wire.a)} → ${h.code}/${spCode}`,
    segments: [`${h.code}-${next}: ${h.code}/${spCode} → ${idx.endPath(wire.b)}`, `${h.code}-${next + 1}: ${h.code}/${spCode} → ${idx.pinPath(targetPinId)}`],
    newEnd: idx.pinPath(targetPinId), findings, verdict,
  };
}

/** Seçili telden branch ekle. Elektriksel net korunur, fiziksel segmentler ayrı izlenir. */
export function addBranch(w: Writer, wireId: Id, targetPinId: Id): { splice: Splice; wires: Wire[] } {
  const p = w.p;
  const pv = previewBranch(p, wireId, targetPinId);
  if (pv.verdict === 'block') throw new BlockedError(pv.findings.filter((f) => f.verdict === 'block'));
  const wire = p.wires[wireId];
  const tp = p.pins[targetPinId];
  const tc = p.connectors[tp.connectorId];
  ensureHarnessEnd(w, wire.harnessId, tc.id);
  const target: End = { kind: 'pin', unitId: tc.unitId, connectorId: tc.id, pinId: targetPinId };
  const existing = wire.a.kind === 'splice' ? wire.a : wire.b.kind === 'splice' ? wire.b : null;
  const base = { harnessId: wire.harnessId, netId: wire.netId, wireType: wire.wireType, gauge: wire.gauge, color: wire.color, lengthMm: null };
  if (existing) {
    const nw = w.put('wires', { ...base, id: newId('wire'), number: nextWireNumber(p, wire.harnessId), a: existing, b: target });
    return { splice: p.splices[existing.spliceId], wires: [nw] };
  }
  const code = suggestNumbered('SP', Object.values(p.splices).filter((s) => s.harnessId === wire.harnessId).map((s) => s.code));
  const sp = w.put('splices', { id: newId('spl'), harnessId: wire.harnessId, code });
  const spEnd: End = { kind: 'splice', harnessId: wire.harnessId, spliceId: sp.id };
  const n = nextWireNumber(p, wire.harnessId);
  w.put('wires', { ...wire, b: spEnd, lengthMm: null });
  const w2 = w.put('wires', { ...base, id: newId('wire'), number: n, a: spEnd, b: wire.b });
  const w3 = w.put('wires', { ...base, id: newId('wire'), number: n + 1, a: spEnd, b: target });
  return { splice: sp, wires: [p.wires[wireId], w2, w3] };
}

// --- Umbilical ve test connector -----------------------------------------

/** Umbilical (harici sistem arayüzü) veya test connector unit’i: boş pin yuvalarıyla hazır. */
export function addSpecialUnit(w: Writer, role: 'umbilical' | 'test', pos?: { x: number; y: number }): Unit {
  const used = Object.values(w.p.units).map((u) => u.tag);
  const base = role === 'umbilical' ? 'UMB' : 'TST';
  let tag = base; for (let i = 2; used.includes(tag); i++) tag = base + i;
  const u = addUnit(w, { tag, name: role === 'umbilical' ? 'Umbilical' : 'Test Connector', role }, pos);
  const cons = role === 'umbilical' ? [['J1', 13, 'cat_D3899920WB35PN', 'cat_D3899926WB35SN'], ['J2', 37, 'cat_D3899920WD35PN', 'cat_D3899926WD35SN']] as const : [['J1', 37, 'cat_D3899920WD35PN', 'cat_D3899926WD35SN']] as const;
  for (const [label, n, dev, mate] of cons) {
    const c = addConnector(w, u.id, { label, catalogPartId: w.p.catalog[dev] ? dev : undefined, matingPartId: w.p.catalog[mate] ? mate : undefined, note: role === 'umbilical' ? 'Harici sistem arayüzü' : 'Test ve izleme' });
    generatePins(w, c.id, n);
  }
  return u;
}

/** Seçili wire’ın netini hedef unit’in ilk boş pin yuvasına splice'lı dalla çıkarır. RS-422'de uç alıcı olur. */
export function breakoutNet(w: Writer, wireId: Id, unitId: Id): { pinId: Id; splice: Splice } {
  const p = w.p;
  const idx = indexOf(p);
  const wire = p.wires[wireId];
  const unit = p.units[unitId];
  const tr = idx.traceNet(wire.netId);
  if (tr.pins.some((id) => p.connectors[p.pins[id].connectorId].unitId === unitId)) throw new Error(`${p.nets[wire.netId].label} zaten ${unit.tag} birimine çıkarılmış.`);
  const pins = tr.pins.map((id) => p.pins[id]);
  const drv = pins.find((x) => x.direction === 'out');
  const ref = drv ?? pins[0];
  const freePin = idx.connectors(unitId).flatMap((c) => idx.pins(c.id)).find((x) => !x.signal && x.state === 'open' && !idx.wiresOfPin(x.id).length);
  let pinId: Id;
  const fields: Partial<Pin> = {
    signal: p.nets[wire.netId].label, kind: p.nets[wire.netId].kind, polarity: ref.polarity, protocol: ref.protocol,
    pairGroup: ref.pairGroup, direction: drv ? 'in' : undefined, channel: drv ? p.units[p.connectors[drv.connectorId].unitId].tag : undefined,
    scope: unit.role === 'test' ? 'test' : 'operational', func: unit.role === 'test' ? 'İzleme ucu' : 'Harici arayüz',
  };
  if (freePin) { pinId = freePin.id; w.patch<Pin>('pins', pinId, fields); }
  else {
    const cons = idx.connectors(unitId);
    if (!cons.length) throw new Error(`${unit.tag} unit’inde connector yok.`);
    const last = cons[cons.length - 1];
    const next = String(Math.max(0, ...idx.pins(last.id).map((x) => parseInt(x.cavity, 10) || 0)) + 1);
    addPins(w, last.id, [{ cavity: next, ...fields } as PinInput]);
    pinId = Object.values(p.pins).find((x) => x.connectorId === last.id && x.cavity === next)!.id;
  }
  p.modelRev++;
  const r = addBranch(w, wireId, pinId);
  return { pinId, splice: r.splice };
}

// --- Şablon ---------------------------------------------------------------

export function unitToTemplate(p: Project, unitId: Id, name?: string, prev?: UnitTemplate): UnitTemplate {
  const idx = indexOf(p);
  const u = p.units[unitId];
  const { id: _id, templateRef: _t, ...unit } = u;
  const cons = idx.connectors(unitId);
  const partIds = new Set<Id>();
  for (const c of cons) { if (c.catalogPartId) partIds.add(c.catalogPartId); if (c.matingPartId) partIds.add(c.matingPartId); }
  const snap: CatalogPart[] = [...partIds].map((id) => p.catalog[id]).filter(Boolean);
  for (const s of [...snap]) if (s.contactPartId && p.catalog[s.contactPartId]) snap.push(p.catalog[s.contactPartId]);
  return {
    id: prev?.id ?? newId('tpl'), rev: (prev?.rev ?? 0) + 1, name: name ?? prev?.name ?? `${u.name}`, savedAt: new Date().toISOString(),
    unit, catalogSnapshot: snap, documents: [u.datasheet].filter(Boolean) as string[],
    connectors: cons.map((c) => ({ key: c.label, label: c.label, catalogPartId: c.catalogPartId, matingPartId: c.matingPartId, pins: idx.pins(c.id).map(({ id: _i, connectorId: _c, ...rest }) => rest) })),
  };
}

export function placeTemplate(w: Writer, t: UnitTemplate, pos?: { x: number; y: number }, tag?: string): Unit {
  for (const part of t.catalogSnapshot) if (!w.p.catalog[part.id]) w.put('catalog', part);
  const u = addUnit(w, { ...t.unit, tag: tag, name: t.unit.name, templateRef: { templateId: t.id, rev: t.rev } } as Unit, pos);
  for (const c of t.connectors) {
    const con = addConnector(w, u.id, { label: c.label, catalogPartId: c.catalogPartId, matingPartId: c.matingPartId, sourceRef: `şablon ${t.name} r${t.rev}` });
    addPins(w, con.id, c.pins as PinInput[]);
  }
  return u;
}

export interface TemplateDiff {
  added: string[]; removed: string[]; changed: { path: string; from: string; to: string }[];
  affectedWires: Id[]; lostRefs: string[];
}

export function diffTemplate(p: Project, unitId: Id, t: UnitTemplate): TemplateDiff {
  const idx = indexOf(p);
  const d: TemplateDiff = { added: [], removed: [], changed: [], affectedWires: [], lostRefs: [] };
  const cur = new Map(idx.connectors(unitId).map((c) => [c.label, c]));
  for (const tc of t.connectors) {
    const c = cur.get(tc.label);
    if (!c) { d.added.push(`${tc.label} (${tc.pins.length} pin)`); continue; }
    const pins = new Map(idx.pins(c.id).map((x) => [x.cavity, x]));
    for (const tp of tc.pins) {
      const pin = pins.get(tp.cavity);
      if (!pin) d.added.push(`${tc.label}/${tp.cavity} ${tp.signal}`);
      else {
        if (pin.signal !== tp.signal || pin.kind !== tp.kind) {
          d.changed.push({ path: `${tc.label}/${tp.cavity}`, from: `${pin.signal} (${pin.kind})`, to: `${tp.signal} (${tp.kind})` });
          d.affectedWires.push(...idx.wiresOfPin(pin.id).map((x) => x.id));
        }
        pins.delete(tp.cavity);
      }
    }
    for (const rest of pins.values()) {
      d.removed.push(`${tc.label}/${rest.cavity} ${rest.signal}`);
      for (const x of idx.wiresOfPin(rest.id)) { d.affectedWires.push(x.id); d.lostRefs.push(`${idx.wireCode(x)} → ${idx.pinPath(rest.id)}`); }
    }
    cur.delete(tc.label);
  }
  for (const c of cur.values()) {
    d.removed.push(`${c.label} (connector)`);
    for (const pin of idx.pins(c.id)) for (const x of idx.wiresOfPin(pin.id)) { d.affectedWires.push(x.id); d.lostRefs.push(`${idx.wireCode(x)} → ${idx.pinPath(pin.id)}`); }
  }
  d.affectedWires = [...new Set(d.affectedWires)];
  return d;
}

/** Unit’i yeni şablon revizyonuna açıkça geçir. Pin kimlikleri pin yuvası eşleşmesiyle korunur. */
export function migrateToTemplate(w: Writer, unitId: Id, t: UnitTemplate) {
  const idx = indexOf(w.p);
  const cur = new Map(idx.connectors(unitId).map((c) => [c.label, c]));
  for (const tc of t.connectors) {
    let c = cur.get(tc.label);
    if (!c) c = addConnector(w, unitId, { label: tc.label, catalogPartId: tc.catalogPartId, matingPartId: tc.matingPartId });
    else w.patch<Connector>('connectors', c.id, { catalogPartId: tc.catalogPartId, matingPartId: tc.matingPartId });
    const keep = new Set(tc.pins.map((x) => x.cavity));
    for (const pin of idx.pins(c.id)) if (!keep.has(pin.cavity)) deletePin(w, pin.id);
    addPins(w, c.id, tc.pins as PinInput[]);
    cur.delete(tc.label);
  }
  for (const c of cur.values()) deleteConnector(w, c.id);
  for (const part of t.catalogSnapshot) if (!w.p.catalog[part.id]) w.put('catalog', part);
  w.patch<Unit>('units', unitId, { templateRef: { templateId: t.id, rev: t.rev } });
}

/** Başka bir projeden unit’leri connector ve pin haritalarıyla al. */
export function importUnits(w: Writer, src: Project, unitIds: Id[]): Unit[] {
  const out: Unit[] = [];
  for (const id of unitIds) {
    const t = unitToTemplate(src, id);
    const tagFree = !Object.values(w.p.units).some((u) => u.tag === src.units[id].tag);
    const u = placeTemplate(w, { ...t, id: `import:${src.id}`, rev: 0 }, undefined, tagFree ? src.units[id].tag : undefined);
    w.patch<Unit>('units', u.id, { templateRef: undefined, sourceRef: `${src.name} (${src.number}) / ${src.units[id].tag}` });
    out.push(u);
  }
  return out;
}

export function sortedPinIds(p: Project, connectorId: Id): Id[] {
  return Object.values(p.pins).filter((x) => x.connectorId === connectorId).sort((a, b) => natCmp(a.cavity, b.cavity)).map((x) => x.id);
}
