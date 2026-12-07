import { PinInput } from '../model/commands';
import { parseDecimal } from '../model/project';
import { CatalogPart, Direction, SignalKind } from '../model/types';

export function parseDelimited(text: string): string[][] {
  const t = text.replace(/\r\n?/g, '\n').replace(/^﻿/, '');
  const firstLine = t.split('\n')[0] ?? '';
  const delim = firstLine.includes('\t') ? '\t' : (firstLine.split(';').length > firstLine.split(',').length ? ';' : ',');
  const rows: string[][] = []; let row: string[] = []; let cur = ''; let q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; continue; }
    if (ch === '"' && cur === '') { q = true; continue; }
    if (ch === delim) { row.push(cur); cur = ''; continue; }
    if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; continue; }
    cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export type PinField = 'cavity' | 'signal' | 'kind' | 'direction' | 'protocol' | 'channel' | 'pairGroup' | 'polarity' | 'voltageMin' | 'voltageMax' | 'currentA' | 'func' | 'source' | 'state' | '';
export const PIN_FIELD_LABEL: Record<Exclude<PinField, ''>, string> = {
  cavity: 'Pin', signal: 'Sinyal', kind: 'Tür', direction: 'Yön', protocol: 'Protokol', channel: 'Kanal / dinlenen', pairGroup: 'Link / pair',
  polarity: 'Polarite', voltageMin: 'Gerilim min (V)', voltageMax: 'Gerilim maks (V)', currentA: 'Akım (A)', func: 'İşlev', source: 'Kaynak', state: 'Durum',
};
const SYN: Record<Exclude<PinField, ''>, string[]> = {
  cavity: ['pin', 'pin no', 'pinno', 'pin yuvası', 'yuva', 'cavity', 'kontak', 'no', 'contact'],
  signal: ['sinyal', 'signal', 'sinyal adı', 'signal name', 'net', 'ad', 'name'],
  kind: ['tür', 'tur', 'type', 'hat türü', 'kind', 'sınıf'],
  direction: ['yön', 'yon', 'direction', 'dir', 'i/o'],
  protocol: ['protokol', 'protocol', 'arayüz', 'interface'],
  channel: ['kanal', 'channel', 'ch'],
  pairGroup: ['çift', 'cift', 'grup', 'pair', 'group', 'bağ', 'bag', 'link', 'arayüz bağı'],
  polarity: ['polarite', 'polarity', '+/-'],
  voltageMin: ['vmin', 'gerilim min', 'voltage min'],
  voltageMax: ['vmax', 'gerilim', 'gerilim maks', 'voltage', 'voltage max'],
  currentA: ['akım', 'akim', 'current', 'a', 'amp'],
  func: ['işlev', 'islev', 'function', 'açıklama', 'description'],
  source: ['kaynak', 'source', 'ref', 'referans'],
  state: ['durum', 'state', 'status'],
};

const n = (s: string) => s.toLocaleLowerCase('tr').trim();
export function headerSignature(h: string[]) { return h.map(n).join('|'); }

export function guessMapping(header: string[]): PinField[] {
  const used = new Set<PinField>();
  return header.map((h) => {
    const x = n(h), y = x.replace(/\s*\(.*?\)\s*/g, '').trim();
    for (const [f, syn] of Object.entries(SYN) as [Exclude<PinField, ''>, string[]][]) if (!used.has(f) && (syn.includes(x) || syn.includes(y))) { used.add(f); return f; }
    return '';
  });
}

export function looksLikeHeader(row: string[]): boolean {
  const m = guessMapping(row);
  return m.filter(Boolean).length >= Math.min(2, row.length) && !/^\d+$/.test(row[0]?.trim() ?? '');
}

const KIND: Record<string, SignalKind> = {
  haberleşme: 'comm', haberlesme: 'comm', comm: 'comm', data: 'comm', veri: 'comm', h: 'comm',
  güç: 'power', guc: 'power', power: 'power', pwr: 'power', g: 'power',
  toprak: 'ground', 'toprak/dönüş': 'ground', dönüş: 'ground', gnd: 'ground', ground: 'ground', rtn: 'ground', t: 'ground',
  ayrık: 'discrete', ayrik: 'discrete', discrete: 'discrete', a: 'discrete', d: 'discrete',
  ekran: 'shield', shield: 'shield', drenaj: 'shield', 'ekran/drenaj': 'shield', 'shield/drain': 'shield', e: 'shield', s: 'shield', analog: 'analog',
  'ground/return': 'ground', return: 'ground', p: 'power', c: 'comm',
};
const DIR: Record<string, Direction> = { giriş: 'in', giris: 'in', in: 'in', i: 'in', çıkış: 'out', cikis: 'out', out: 'out', o: 'out', 'çift yönlü': 'bidir', bidir: 'bidir', 'i/o': 'bidir', io: 'bidir' };

export interface RowError { row: number; message: string }

export function rowsToPins(rows: string[][], mapping: PinField[]): { pins: PinInput[]; errors: RowError[] } {
  const pins: PinInput[] = []; const errors: RowError[] = [];
  const ci = mapping.indexOf('cavity');
  rows.forEach((r, i) => {
    const pin: any = {};
    mapping.forEach((f, k) => {
      if (!f) return;
      const v = (r[k] ?? '').trim();
      if (v === '') return;
      switch (f) {
        case 'kind': { const kk = KIND[n(v)]; if (!kk) errors.push({ row: i + 1, message: `Tür "${v}" tanınmadı; Bilinmiyor olarak alınacak` }); pin.kind = kk ?? 'unknown'; break; }
        case 'direction': pin.direction = DIR[n(v)] ?? 'unknown'; break;
        case 'polarity': pin.polarity = v.includes('+') || /^p/i.test(v) ? '+' : v.includes('-') || /^n/i.test(v) ? '-' : ''; break;
        case 'voltageMin': case 'voltageMax': case 'currentA': { const d = parseDecimal(v); if (d === null) errors.push({ row: i + 1, message: `"${v}" sayı değil` }); pin[f] = d; break; }
        case 'state': pin.state = /nc/i.test(v) ? 'nc' : /ayr|res/i.test(v) ? 'reserved' : 'open'; break;
        default: pin[f] = v;
      }
    });
    if (ci < 0 || !pin.cavity) { errors.push({ row: i + 1, message: 'Pin numarası yok, satır atlandı' }); return; }
    pins.push(pin);
  });
  const seen = new Set<string>();
  for (const [i, p] of pins.entries()) { if (seen.has(p.cavity)) errors.push({ row: i + 1, message: `Pin ${p.cavity} tekrar ediyor; son satır geçerli olur` }); seen.add(p.cavity); }
  return { pins, errors };
}

/** Katalog CSV/XLSX içe aktarımı: önizleme ve mevcut parça/revizyon farkları. */
export interface CatalogImportPreview { add: CatalogPart[]; changed: { old: CatalogPart; next: CatalogPart; fields: string[] }[]; same: number; errors: RowError[] }
export function previewCatalogImport(rows: string[][], existing: Record<string, CatalogPart>, pkg: string): CatalogImportPreview {
  const [h, ...body] = rows;
  const col = (names: string[]) => h.findIndex((x) => names.includes(n(x)));
  const iPn = col(['parça no', 'parca no', 'part number', 'pn', 'partnumber']), iRev = col(['rev', 'revizyon', 'revision']), iName = col(['ad', 'parça adı', 'name', 'açıklama', 'description']);
  const iFam = col(['aile', 'family']), iCnt = col(['pin sayısı', 'pin', 'pin count', 'kontak sayısı']), iDoc = col(['kaynak', 'kaynak belge', 'source', 'document']), iKind = col(['tür', 'kind', 'tip']);
  const res: CatalogImportPreview = { add: [], changed: [], same: 0, errors: [] };
  if (iPn < 0) { res.errors.push({ row: 1, message: 'Parça no sütunu bulunamadı' }); return res; }
  const byPn = new Map(Object.values(existing).map((p) => [p.partNumber + '|' + p.revision, p]));
  body.forEach((r, i) => {
    const pn = (r[iPn] ?? '').trim(); if (!pn) { res.errors.push({ row: i + 2, message: 'Parça no boş' }); return; }
    const rev = (iRev >= 0 ? r[iRev] : '')?.trim() || '—';
    const kindRaw = n(iKind >= 0 ? r[iKind] ?? '' : 'connector');
    const part: CatalogPart = {
      id: 'cat_' + pn.replace(/[^A-Za-z0-9]/g, '') + '_' + rev.replace(/[^A-Za-z0-9]/g, ''), partNumber: pn, revision: rev, name: (iName >= 0 ? r[iName] : '') || pn,
      family: iFam >= 0 ? r[iFam] : undefined, pinCount: iCnt >= 0 ? parseDecimal(r[iCnt]) : null,
      kind: (['connector', 'contact', 'wire', 'splice', 'backshell', 'device'].includes(kindRaw) ? kindRaw : kindRaw.startsWith('kont') ? 'contact' : kindRaw.startsWith('wire') ? 'wire' : 'connector') as CatalogPart['kind'],
      verification: { partNumber: 'unverified', mating: 'none', contactLimit: 'unverified', face: 'none' },
      source: { document: (iDoc >= 0 ? r[iDoc] : '') || 'içe aktarılan katalog', revision: rev }, catalogPackage: pkg,
    };
    const ex = byPn.get(pn + '|' + rev);
    if (!ex) { res.add.push(part); return; }
    const fields = (['name', 'family', 'pinCount'] as const).filter((f) => (ex[f] ?? null) !== (part[f] ?? null));
    if (fields.length) res.changed.push({ old: ex, next: { ...ex, ...Object.fromEntries(fields.map((f) => [f, part[f]])) }, fields }); else res.same++;
  });
  return res;
}
