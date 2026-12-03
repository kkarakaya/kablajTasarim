import { createProject, defaultRulePack } from '../model/project';
import { COLLECTIONS, End, FORMAT, FORMAT_VERSION, Project } from '../model/types';
import { convertLegacy } from './legacy';

export const MAX_FILE_BYTES = 80 * 1024 * 1024;

export function serialize(p: Project): string {
  return JSON.stringify(p, null, 1);
}

export interface LoadReport { project: Project; warnings: string[]; errors: string[]; source: 'yada' | 'legacy' }

/** İçe alınan metin pasif veridir: yalnız JSON olarak çözülür, yapı doğrulanır, referans hataları raporlanır. */
export function parseProjectText(text: string, fileName = ''): LoadReport {
  if (text.length > MAX_FILE_BYTES) throw new Error(`Dosya çok büyük (${(text.length / 1e6).toFixed(1)} MB). Sınır ${MAX_FILE_BYTES / 1e6} MB.`);
  let raw: any;
  try { raw = JSON.parse(text); } catch (e) { throw new Error(`Dosya JSON olarak okunamadı: ${(e as Error).message}`); }
  if (!raw || typeof raw !== 'object') throw new Error('Dosya bir proje nesnesi içermiyor.');
  // 'yada.project': bu uygulamanın ilk adlandırmasıyla (1.0) kaydedilmiş dosyalar, aynı biçim
  if (raw.format !== FORMAT && raw.format !== 'yada.project' && raw.format !== 'orgu.project') {
    const r = convertLegacy(raw, fileName);
    return { ...r, source: 'legacy' };
  }
  return { ...validate(migrate(raw)), source: 'yada' };
}

function migrate(raw: any): Project {
  if (typeof raw.version !== 'number' || raw.version > FORMAT_VERSION) throw new Error(`Desteklenmeyen proje sürümü: ${raw.version}. Bu Demet en çok sürüm ${FORMAT_VERSION} açabilir.`);
  // v1 → (gelecek sürümler burada adım adım yükseltilir)
  const base = createProject(raw.name ?? 'Adsız');
  const p: Project = { ...base, ...raw, format: FORMAT };
  for (const c of COLLECTIONS) if (!p[c] || typeof p[c] !== 'object') (p as any)[c] = {};
  p.layout = p.layout?.units ? p.layout : { units: {} };
  p.rulePack = p.rulePack ?? defaultRulePack();
  p.settings = { ...(p.settings ?? {}), importMappings: p.settings?.importMappings ?? {} };
  p.modelRev = typeof p.modelRev === 'number' ? p.modelRev : 0;
  return p;
}

export function validate(p: Project): { project: Project; warnings: string[]; errors: string[] } {
  const warnings: string[] = [], errors: string[] = [];
  const endOk = (e: End, where: string) => {
    if (!e || typeof e !== 'object') { errors.push(`${where}: uç tanımsız`); return false; }
    if (e.kind === 'pin') {
      const pin = p.pins[e.pinId];
      if (!pin) { errors.push(`${where}: pin ${e.pinId} bulunamadı`); return false; }
      if (pin.connectorId !== e.connectorId || p.connectors[e.connectorId]?.unitId !== e.unitId) warnings.push(`${where}: uç referansı tutarsız, pin kaydına göre düzeltildi`);
      e.connectorId = pin.connectorId; e.unitId = p.connectors[pin.connectorId]?.unitId;
      return true;
    }
    if (e.kind === 'splice') { if (!p.splices[e.spliceId]) { errors.push(`${where}: splice ${e.spliceId} bulunamadı`); return false; } return true; }
    errors.push(`${where}: bilinmeyen uç türü`); return false;
  };
  for (const c of Object.values(p.connectors)) if (!p.units[c.unitId]) errors.push(`Connector ${c.label}: unit ${c.unitId} bulunamadı`);
  for (const pin of Object.values(p.pins)) if (!p.connectors[pin.connectorId]) errors.push(`Pin ${pin.cavity}: connector bulunamadı`);
  for (const w of Object.values(p.wires)) {
    if (!p.harnesses[w.harnessId]) errors.push(`Wire ${w.number}: harness bulunamadı`);
    if (!p.nets[w.netId]) { warnings.push(`Wire ${w.number}: net kaydı yoktu, oluşturuldu`); p.nets[w.netId] = { id: w.netId, label: `NET-${w.number}`, kind: 'unknown' }; }
    endOk(w.a, `Wire ${w.number} A`); endOk(w.b, `Wire ${w.number} B`);
  }
  for (const e of Object.values(p.harnessEnds)) if (!p.connectors[e.connectorId] || !p.harnesses[e.harnessId]) errors.push(`Harness ucu ${e.branchCode}: referans hatası`);
  return { project: p, warnings, errors };
}

export function suggestFileName(p: Project) {
  return `${p.name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'proje'}.demet.json`;
}
