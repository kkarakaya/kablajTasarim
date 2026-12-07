import { Project } from '../model/types';
import { ProjectFinding } from './check';

/**
 * Denetim bulgusunun kararlı anahtarı: kural + başvurulan kararlı id'ler + gerekçe metni.
 * Gerekçe değişirse (durum değişti) bulgu yeniden açık sayılır.
 */
export function findingKey(f: Pick<ProjectFinding, 'ruleId' | 'refs' | 'message'>): string {
  return `${f.ruleId}|${f.refs.join(',')}|${f.message}`;
}

/** Kullanıcının “çözüldü” olarak işaretlediği bulgular (anahtar → tarih). */
export function resolvedMap(p: Project): Record<string, string> {
  return p.layout.resolved ?? {};
}

/** Bulguları açık ve çözüldü olarak ayırır. Çözülenler sayılara girmez. */
export function splitResolved(p: Project, f: ProjectFinding[]): { open: ProjectFinding[]; resolved: ProjectFinding[] } {
  const m = resolvedMap(p);
  const open: ProjectFinding[] = [], resolved: ProjectFinding[] = [];
  for (const x of f) (m[findingKey(x)] ? resolved : open).push(x);
  return { open, resolved };
}
