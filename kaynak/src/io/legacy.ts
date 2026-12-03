import { addConnector, addPins, addUnit, connectPairs, createHarness, PinInput } from '../model/commands';
import { createProject } from '../model/project';
import { History } from '../model/tx';
import { Id, Pin, Project, SignalKind } from '../model/types';

/**
 * Önceki Yada `.ulgen.json` dönüştürücüsü.
 * NOT: Bu teslimde örnek eski dosya bulunmadığı için alan adları dayanıklı bir eşleme tablosuyla okunur
 * (Türkçe/İngilizce yaygın adlar). Tanınmayan her alan raporlanır; özgün dosya değiştirilmez.
 * Gerçek bir eski dosya geldiğinde eşleme tablosu (`FIELD`) genişletilmelidir.
 */
const FIELD = {
  units: ['units', 'birimler', 'devices', 'cihazlar', 'nodes'],
  unitTag: ['tag', 'kimlik', 'id', 'code', 'kod', 'refdes'],
  unitName: ['name', 'ad', 'isim', 'title', 'label'],
  unitPn: ['partNumber', 'parcaNo', 'pn', 'parca_no'],
  connectors: ['connectors', 'konnektorler', 'konektorler', 'ports'],
  conLabel: ['label', 'etiket', 'name', 'ad', 'id'],
  pins: ['pins', 'pinler', 'cavities'],
  pinNo: ['pin', 'no', 'cavity', 'number', 'numara', 'id'],
  pinSignal: ['signal', 'sinyal', 'name', 'ad', 'net'],
  pinType: ['type', 'tur', 'tür', 'kind'],
  links: ['connections', 'baglantilar', 'bağlantılar', 'wires', 'teller', 'links'],
  from: ['from', 'kaynak', 'a', 'source', 'bas'],
  to: ['to', 'hedef', 'b', 'target', 'son'],
  harness: ['harness', 'kablaj', 'cable', 'kablo'],
};
const pick = (o: any, keys: string[]) => { for (const k of keys) if (o && o[k] !== undefined && o[k] !== null) return { k, v: o[k] }; return undefined; };

const KIND_MAP: Record<string, SignalKind> = {
  comm: 'comm', haberlesme: 'comm', haberleşme: 'comm', data: 'comm', veri: 'comm', signal: 'comm',
  power: 'power', guc: 'power', güç: 'power', pwr: 'power',
  ground: 'ground', gnd: 'ground', toprak: 'ground', rtn: 'ground', donus: 'ground', dönüş: 'ground',
  discrete: 'discrete', ayrik: 'discrete', ayrık: 'discrete', shield: 'shield', ekran: 'shield', analog: 'analog',
};

export function convertLegacy(raw: any, fileName: string): { project: Project; warnings: string[]; errors: string[] } {
  const warnings: string[] = [], errors: string[] = [];
  const p = createProject(raw.name ?? raw.projectName ?? raw.ad ?? fileName.replace(/\.ulgen\.json$|\.json$/i, '') ?? 'Aktarılan proje');
  if (raw.number || raw.projeNo) p.number = String(raw.number ?? raw.projeNo);
  const h = new History(p);
  const known = new Set<string>(['name', 'projectName', 'ad', 'number', 'projeNo', 'version', 'surum', 'format', ...FIELD.units, ...FIELD.links]);
  for (const k of Object.keys(raw)) if (!known.has(k)) warnings.push(`Kök alan aktarılmadı: "${k}"`);
  const units = pick(raw, FIELD.units)?.v;
  if (!Array.isArray(units)) { errors.push('Birim listesi bulunamadı (beklenen: units/birimler).'); return { project: p, warnings, errors }; }
  const pathToPin = new Map<string, Id>();
  h.run('Eski sürüm aktarımı', (w) => {
    units.forEach((u: any, ui: number) => {
      const tag = String(pick(u, FIELD.unitTag)?.v ?? '').trim();
      const name = String(pick(u, FIELD.unitName)?.v ?? tag ?? `Birim ${ui + 1}`);
      let unit;
      try { unit = addUnit(w, { name, tag: tag || undefined, partNumber: pick(u, FIELD.unitPn)?.v, sourceRef: `${fileName} #${ui}` }, typeof u.x === 'number' ? { x: u.x, y: u.y ?? 0 } : undefined); }
      catch (e) { warnings.push(`Birim ${tag}: ${(e as Error).message}; yeni kimlik verildi`); unit = addUnit(w, { name, sourceRef: `${fileName} #${ui}` }); }
      const usedKeys = new Set([...FIELD.unitTag, ...FIELD.unitName, ...FIELD.unitPn, ...FIELD.connectors, 'x', 'y']);
      for (const k of Object.keys(u)) if (!usedKeys.has(k)) warnings.push(`${unit.tag}: alan aktarılmadı "${k}"`);
      const cons = pick(u, FIELD.connectors)?.v ?? [];
      for (const c of Array.isArray(cons) ? cons : []) {
        const label = String(pick(c, FIELD.conLabel)?.v ?? '');
        const con = addConnector(w, unit.id, { label: label || undefined });
        const pins = pick(c, FIELD.pins)?.v ?? [];
        const rows: PinInput[] = [];
        for (const pin of Array.isArray(pins) ? pins : []) {
          const no = pick(pin, FIELD.pinNo)?.v;
          if (no === undefined) { warnings.push(`${unit.tag}/${con.label}: numarasız pin atlandı`); continue; }
          const t = String(pick(pin, FIELD.pinType)?.v ?? '').toLocaleLowerCase('tr');
          const kind = KIND_MAP[t] ?? 'unknown';
          if (t && kind === 'unknown') warnings.push(`${unit.tag}/${con.label}/${no}: tür "${t}" tanınmadı, "Bilinmiyor" olarak taşındı`);
          rows.push({ cavity: String(no), signal: String(pick(pin, FIELD.pinSignal)?.v ?? ''), kind, state: pin.nc ? 'nc' : 'open' } as Partial<Pin> as PinInput);
        }
        addPins(w, con.id, rows);
        for (const r of rows) {
          const pid = Object.values(p.pins).find((x) => x.connectorId === con.id && x.cavity === r.cavity)!.id;
          pathToPin.set(`${unit.tag}/${con.label}/${r.cavity}`, pid);
          if (label && label !== con.label) pathToPin.set(`${unit.tag}/${label}/${r.cavity}`, pid);
        }
      }
    });
    const links = pick(raw, FIELD.links)?.v ?? [];
    const harnessByCode = new Map<string, Id>();
    for (const [li, l] of (Array.isArray(links) ? links : []).entries()) {
      const a = refToPath(pick(l, FIELD.from)?.v), b = refToPath(pick(l, FIELD.to)?.v);
      const pa = a && pathToPin.get(a), pb = b && pathToPin.get(b);
      if (!pa || !pb) { errors.push(`Bağlantı #${li + 1}: uç çözülemedi (${a ?? '?'} → ${b ?? '?'})`); continue; }
      const hc = String(pick(l, FIELD.harness)?.v ?? 'W1');
      let hid = harnessByCode.get(hc);
      if (!hid) { hid = (Object.values(p.harnesses).find((x) => x.code === hc) ?? createHarness(w, { code: hc })).id; harnessByCode.set(hc, hid); }
      const r = connectPairs(w, hid, [{ a: pa, b: pb }], { gauge: l.awg ?? l.gauge ?? l.kesit, color: l.color ?? l.renk, wireType: l.wireType ?? l.telTipi });
      for (const s of r.skipped) errors.push(`Bağlantı #${li + 1} ${a} → ${b} aktarılmadı: ${s.findings.filter((f) => f.verdict === 'block').map((f) => f.message).join(' ')}`);
    }
  });
  p.importLog = [{ from: fileName || 'eski dosya', at: new Date().toISOString(), warnings: [...warnings, ...errors] }];
  return { project: p, warnings, errors };
}

function refToPath(v: any): string | undefined {
  if (!v) return undefined;
  if (typeof v === 'string') return v.replace(/\s/g, '').replace(/[.:\-]/g, '/');
  const u = v.unit ?? v.birim, c = v.connector ?? v.konnektor, pin = v.pin;
  return u && c && pin !== undefined ? `${u}/${c}/${pin}` : undefined;
}
