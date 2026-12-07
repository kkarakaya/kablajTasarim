import { indexOf } from '../model/index';
import { modelHash } from '../model/project';
import { Id, Project } from '../model/types';

export interface BomRow {
  item: number;
  partNumber: string;
  revision: string;
  name: string;
  qty: number | null;
  unit: string;
  harness: string;
  source: string;
  refs: Id[];
  note: string;
}

/**
 * BOM. Connectore dahil kontaklar ayrı stok kalemi olarak sayılmaz.
 * Eksik wire boyu sıfır yazılmaz: miktar boş, not "boy açık" olur.
 */
export function buildBom(p: Project, scope: { harnessId?: Id; includeUnits?: boolean } = {}): BomRow[] {
  const idx = indexOf(p);
  const rows = new Map<string, BomRow>();
  const add = (key: string, r: Omit<BomRow, 'item' | 'refs' | 'qty'> & { qty: number | null }, ref: Id) => {
    const ex = rows.get(key);
    if (ex) {
      if (ex.qty !== null && r.qty !== null) ex.qty += r.qty; else if (r.qty === null) { ex.qty = null; ex.note = r.note || ex.note; }
      ex.refs.push(ref);
      if (!ex.harness.split(', ').includes(r.harness)) ex.harness += ', ' + r.harness;
    } else rows.set(key, { ...r, item: 0, refs: [ref] });
  };
  const hs = scope.harnessId ? [p.harnesses[scope.harnessId]] : idx.harnesses;
  for (const h of hs) {
    for (const e of idx.endsOf(h.id)) {
      const con = p.connectors[e.connectorId];
      const mateId = e.matingPartId ?? con.matingPartId;
      const mate = mateId ? p.catalog[mateId] : undefined;
      if (mate) {
        add(`part:${mate.id}`, { partNumber: mate.partNumber, revision: mate.revision, name: mate.name, qty: 1, unit: 'adet', harness: h.code, source: srcText(mate.source), note: mate.verification.partNumber === 'verified' ? '' : 'PN doğrulanmadı' }, e.id);
        const used = idx.wiresOfHarness(h.id).filter((w) => [w.a, w.b].some((x) => x.kind === 'pin' && x.connectorId === con.id)).length;
        if (!mate.contactsIncluded && mate.contactPartId && p.catalog[mate.contactPartId]) {
          const ct = p.catalog[mate.contactPartId];
          add(`part:${ct.id}`, { partNumber: ct.partNumber, revision: ct.revision, name: ct.name, qty: used, unit: 'adet', harness: h.code, source: srcText(ct.source), note: `${h.code}/${e.branchCode} kullanılan pin yuvası` }, e.id);
        } else if (!mate.contactsIncluded && !mate.contactPartId) {
          add(`contact-open:${h.id}:${e.id}`, { partNumber: 'AÇIK', revision: '', name: `${mate.partNumber} için kontak`, qty: used, unit: 'adet', harness: h.code, source: '—', note: 'Kontak parça no tanımlı değil' }, e.id);
        }
      } else {
        add(`mate-open:${h.id}:${e.id}`, { partNumber: 'AÇIK', revision: '', name: `${h.code}/${e.branchCode} eş connector (${idx.connectorPath(con.id)})`, qty: 1, unit: 'adet', harness: h.code, source: '—', note: 'Mating part seçilmedi' }, e.id);
      }
    }
    for (const w of idx.wiresOfHarness(h.id)) {
      const key = `wire:${w.wireType ?? '?'}:${w.gauge ?? '?'}:${w.color ?? '?'}`;
      const known = w.lengthMm !== null && w.lengthMm !== undefined;
      add(key, { partNumber: w.wireType || 'AÇIK', revision: '', name: `Wire ${w.gauge ?? 'gauge açık'} ${w.color ?? 'renk açık'}`, qty: known ? (w.lengthMm as number) / 1000 : null, unit: 'm', harness: h.code, source: w.lengthSource ?? '', note: known ? '' : 'Boy açık (sıfır değil)' }, w.id);
    }
    for (const s of idx.splicesOf(h.id)) {
      const part = s.partId ? p.catalog[s.partId] : undefined;
      add(part ? `part:${part.id}` : `splice-open:${h.id}`, { partNumber: part?.partNumber ?? 'AÇIK', revision: part?.revision ?? '', name: part?.name ?? 'Splice', qty: 1, unit: 'adet', harness: h.code, source: part ? srcText(part.source) : '—', note: part ? '' : 'Splice parça no tanımlı değil' }, s.id);
    }
  }
  if (scope.includeUnits) {
    for (const u of idx.units) add(`unit:${u.partNumber || u.id}`, { partNumber: u.partNumber || 'AÇIK', revision: u.revision ?? '', name: `${u.tag} ${u.name}`, qty: 1, unit: 'adet', harness: '(unit)', source: u.datasheet ?? '', note: '' }, u.id);
  }
  const list = [...rows.values()].sort((a, b) => a.harness.localeCompare(b.harness) || a.partNumber.localeCompare(b.partNumber));
  list.forEach((r, i) => (r.item = i + 1));
  for (const r of list) if (r.qty !== null && r.unit === 'm') r.qty = Math.round(r.qty * 1000) / 1000;
  return list;
}
const srcText = (s: { document: string; revision?: string; page?: string }) => [s.document, s.revision && 'rev ' + s.revision, s.page && 's.' + s.page].filter(Boolean).join(' ');

export const BOM_HEADERS = ['Kalem', 'Parça no', 'Rev', 'Parça adı', 'Miktar', 'Unit', 'Kablaj', 'Kaynak', 'Not', 'Model kayıtları'];

export function bomTable(p: Project, rows: BomRow[]): (string | number | null)[][] {
  const idx = indexOf(p);
  const refName = (id: Id) => {
    if (p.wires[id]) return idx.wireCode(p.wires[id]);
    if (p.harnessEnds[id]) { const e = p.harnessEnds[id]; return `${p.harnesses[e.harnessId].code}/${e.branchCode}`; }
    if (p.splices[id]) return `${p.harnesses[p.splices[id].harnessId].code}/${p.splices[id].code}`;
    if (p.units[id]) return p.units[id].tag;
    return id;
  };
  return rows.map((r) => [r.item, r.partNumber, r.revision, r.name, r.qty, r.unit, r.harness, r.source, r.note, r.refs.map(refName).join(' ')]);
}

export function bomMeta(p: Project, scope: string): string[][] {
  return [['Proje', `${p.name} (${p.number})`], ['Revizyon', p.revision], ['Kapsam', scope], ['Kaynak model', modelHash(p)], ['Model rev', String(p.modelRev)], ['Kural paketi', `${p.rulePack.id} v${p.rulePack.version}`]];
}

export function toCsv(rows: (string | number | null)[][]): string {
  const q = (v: string | number | null) => { if (v === null || v === undefined) return ''; const s = typeof v === 'number' ? String(v).replace('.', ',') : v; return /[";\n,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  // Türkçe Excel için ; ayırıcı ve UTF-8 BOM
  return '﻿' + rows.map((r) => r.map(q).join(';')).join('\r\n') + '\r\n';
}
