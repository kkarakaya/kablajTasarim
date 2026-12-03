import { indexOf, natCmp } from '../model/index';
import { modelHash } from '../model/project';
import { KIND_LABEL, Project } from '../model/types';
import { Sheet, xlsx } from './xlsx';

/**
 * Arayüz kontrol tablosu (ICD): her elektriksel net için sürücü ve alıcı uçlar, protokol, bağ, polarite ve fiziksel wire’lar.
 * Aynı modelden türetilir; dokümana eklenebilir XLSX.
 */
export function buildIcd(p: Project): Sheet[] {
  const ix = indexOf(p);
  const rows: (string | number | null)[][] = [];
  const links = new Map<string, { units: Set<string>; nets: number; protocol: string; harnesses: Set<string> }>();
  const nets = Object.values(p.nets).map((n) => ({ n, tr: ix.traceNet(n.id) })).filter((x) => x.tr.pins.length >= 2);
  const unitTag = (pinId: string) => p.units[p.connectors[p.pins[pinId].connectorId].unitId]?.tag ?? '?';
  for (const { n, tr } of nets) {
    const pins = tr.pins.map((id) => p.pins[id]);
    const drv = pins.filter((x) => x.direction === 'out');
    const rcv = pins.filter((x) => x.direction !== 'out');
    const ref = drv[0] ?? pins[0];
    const link = ref.pairGroup ?? '';
    const harnesses = [...new Set(tr.wires.map((w) => p.harnesses[w.harnessId]?.code))].join(', ');
    rows.push([
      link || (pins.some((x) => x.scope === 'test') ? 'Test' : KIND_LABEL[n.kind]),
      ref.protocol ?? '', n.label, KIND_LABEL[n.kind],
      drv.map((x) => `${ix.pinPath(x.id)} ${x.signal}`).join('; ') || '—',
      rcv.map((x) => `${ix.pinPath(x.id)} ${x.signal}`).join('; '),
      ref.polarity ?? '', pins.some((x) => x.scope === 'test') ? 'test' : 'işletim',
      harnesses, tr.wires.sort((a, b) => a.number - b.number).map((w) => ix.wireCode(w)).join(' '), tr.splices.length ? tr.splices.map((s) => p.splices[s]?.code).join(' ') : '',
    ]);
    if (link) {
      const l = links.get(link) ?? { units: new Set(), nets: 0, protocol: ref.protocol ?? '', harnesses: new Set() };
      for (const x of pins) l.units.add(unitTag(x.id));
      l.nets++; for (const w of tr.wires) l.harnesses.add(p.harnesses[w.harnessId]?.code ?? '?');
      links.set(link, l);
    }
  }
  rows.sort((a, b) => natCmp(String(a[0]), String(b[0])) || natCmp(String(a[2]), String(b[2])));
  const linkRows = [...links.entries()].sort(([a], [b]) => natCmp(a, b)).map(([k, l]) => [k, l.protocol, [...l.units].join(' ↔ '), l.nets, [...l.harnesses].join(', ')]);
  return [
    { name: 'ICD', rows: [['Arayüz / bağ', 'Protokol', 'Net', 'Tür', 'Sürücü (TX/çıkış)', 'Alıcı(lar)', 'Polarite', 'Kapsam', 'Harness', 'Wire’lar', 'Splice'], ...rows], widths: [14, 9, 22, 12, 30, 48, 8, 9, 14, 22, 10] },
    { name: 'Bağlar', rows: [['Bağ', 'Protokol', 'Units', 'Net sayısı', 'Harness’lar'], ...linkRows], widths: [16, 10, 30, 10, 24] },
    { name: 'Kaynak', rows: [['Alan', 'Değer'], ['Proje', `${p.name} (${p.number}) rev ${p.revision}`], ['Kaynak model', modelHash(p)], ['Model rev', String(p.modelRev)], ['Not', 'RS-422 netlerinde sürücü TX (çıkış), alıcılar RX (giriş); çaprazlama modelden doğrulanır.']], widths: [16, 70] },
  ];
}

export function icdXlsx(p: Project): Uint8Array { return xlsx(buildIcd(p)); }
