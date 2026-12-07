import { indexOf } from '../model/index';
import { modelHash } from '../model/project';
import { Id, Project } from '../model/types';
import { checkProject } from './check';

export interface OpenItem { id: string; severity: 'block' | 'review'; text: string; refType: 'harness' | 'wire' | 'branch' | 'connector' | 'pin' | 'rule'; refId: Id }

/** Üretime esas statü için açık maddeler. Taslak çıktı her zaman alınabilir. */
export function openItems(p: Project, harnessId: Id): OpenItem[] {
  const idx = indexOf(p);
  const h = p.harnesses[harnessId];
  const out: OpenItem[] = [];
  if (!h) return out;
  if (!h.partNumber) out.push({ id: 'pn', severity: 'block', text: `${h.code}: kablaj parça numarası girilmemiş.`, refType: 'harness', refId: h.id });
  for (const e of idx.endsOf(h.id)) {
    const c = p.connectors[e.connectorId];
    const mate = e.matingPartId ?? c?.matingPartId;
    if (!mate) out.push({ id: 'mate-' + e.id, severity: 'block', text: `${h.code}/${e.branchCode} (${idx.connectorPath(e.connectorId)}): kablaj mating part’ı seçilmemiş.`, refType: 'branch', refId: e.id });
    const part = mate ? p.catalog[mate] : undefined;
    if (part && part.verification.partNumber !== 'verified') out.push({ id: 'pnv-' + e.id, severity: 'review', text: `${part.partNumber}: parça numarası kaynağa göre doğrulanmamış.`, refType: 'branch', refId: e.id });
    if (!part?.face || part.verification.face !== 'verified') out.push({ id: 'face-' + e.id, severity: 'review', text: `${h.code}/${e.branchCode}: doğrulanmış connector yüzü yok; pin listesi kullanılıyor.`, refType: 'branch', refId: e.id });
    if (e.branchLengthMm === null || e.branchLengthMm === undefined) out.push({ id: 'len-' + e.id, severity: 'review', text: `${h.code}/${e.branchCode}: kaynaklı branch boyu yok; çizim ölçeksiz.`, refType: 'branch', refId: e.id });
  }
  for (const w of idx.wiresOfHarness(h.id)) {
    const miss: string[] = [];
    if (!w.wireType) miss.push('wire type'); if (!w.gauge) miss.push('gauge'); if (!w.color) miss.push('renk');
    if (w.lengthMm === null || w.lengthMm === undefined) miss.push('cut length');
    if (miss.length) out.push({ id: 'w-' + w.id, severity: miss.length === 1 && miss[0] === 'cut length' ? 'review' : 'block', text: `${idx.wireCode(w)}: ${miss.join(', ')} eksik.`, refType: 'wire', refId: w.id });
  }
  for (const f of checkProject(p, h.id)) out.push({ id: 'r-' + f.ruleId + f.refs.join(), severity: f.verdict === 'block' ? 'block' : 'review', text: `${f.code ?? f.ruleId}: ${f.message}${f.exception ? ' — ' + f.exception : ''}`, refType: 'wire', refId: f.refs[0] });
  if (h.approval && h.approval.modelHash !== modelHash(p)) out.push({ id: 'appr', severity: 'block', text: `Onay kaydı ${h.approval.revision} revizyonuna ait; model o tarihten sonra değişti. Statü yeniden değerlendirilmeli.`, refType: 'harness', refId: h.id });
  return out;
}

export function effectiveStatus(p: Project, harnessId: Id): { status: 'TASLAK' | 'ÜRETİME ESAS'; reason: string } {
  const h = p.harnesses[harnessId];
  const items = openItems(p, harnessId);
  const blocking = items.filter((i) => i.severity === 'block').length;
  if (h.status === 'released' && h.approval && h.approval.modelHash === modelHash(p) && blocking === 0) return { status: 'ÜRETİME ESAS', reason: `Onay: ${h.approval.by} ${h.approval.date}` };
  return { status: 'TASLAK', reason: h.approval ? 'Onay sonrası değişiklik veya açık madde' : `${items.length} açık madde, onay kaydı yok` };
}
