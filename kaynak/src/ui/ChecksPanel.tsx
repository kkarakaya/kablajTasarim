import { useState } from 'preact/hooks';
import { planAutoConnect } from '../model/autowire';
import { ProjectFinding } from '../rules/check';
import { packRules, ruleCode } from '../rules/pack';
import { findingKey, splitResolved } from '../rules/resolved';
import { Icon } from './icons';
import { act, idx, projectChecks, S, Sel, select, set, useStore } from './store';

type Show = 'block' | 'review' | 'all' | 'resolved';

/**
 * Denetim paneli: sağ sütunda açılır, liste görünür kalır. Bulguya tıklamak ilgili sayfayı solda (Inspector) açar ve nesneyi şemada / Units'te seçer; panel kapanmaz.
 * Süzgeç (Engel / İncele / Tümü / Çözüldü ve kural kodu) tek tıkla; Önceki/Sonraki ile gezilir.
 * Kutu işaretlenen bulgu “çözüldü” sayılır ve sayılara girmez (geri alınabilir, proje dosyasıyla saklanır).
 */
export function ChecksPanel() {
  const s = useStore(); const p = s.project!; const ix = idx();
  const all = Object.keys(p.wires).length ? projectChecks() : [];
  const { open, resolved } = splitResolved(p, all);
  const blocks = open.filter((x) => x.verdict === 'block'), reviews = open.filter((x) => x.verdict === 'review');
  const [show, setShow] = useState<Show>(blocks.length ? 'block' : 'all');
  const [rule, setRule] = useState<string | null>(null);
  const [cur, setCur] = useState<string | null>(null);
  const base = show === 'block' ? blocks : show === 'review' ? reviews : show === 'resolved' ? resolved : open;
  const byRule = new Map<string, number>(); for (const x of base) byRule.set(x.ruleId, (byRule.get(x.ruleId) ?? 0) + 1);
  const list = rule ? base.filter((x) => x.ruleId === rule) : base;
  const curIdx = cur ? list.findIndex((x) => findingKey(x) === cur) : -1;
  const pending = planAutoConnect(p);
  const unusedSig = Object.values(p.pins).filter((x) => x.signal && !ix.wiresOfPin(x.id).length && x.state === 'open').length;

  /** Bulgunun ilgili sayfası: hat varsa hat (şemada), yoksa gerekçedeki uç / connector / kablaj kimliği. */
  const target = (x: ProjectFinding): Sel | null => {
    const wires = x.refs.filter((id) => p.wires[id]);
    if (wires.length) return { type: 'wire', id: wires[0], ids: wires };
    const cands = [/\(([^)]+)\)/.exec(x.a)?.[1], x.a, x.b].filter(Boolean) as string[];
    for (const c of cands) { const hit = ix.find(c, 5).find((r) => r.path === c); if (hit) return { type: hit.type, id: hit.id }; }
    return null;
  };
  const goTo = (x: ProjectFinding | undefined) => {
    if (!x) { setCur(null); return; }
    setCur(findingKey(x));
    const t = target(x);
    if (!t) return;
    if (t.type === 'wire' || t.type === 'net' || t.type === 'splice') { if (S.view !== 'schema' && S.view !== 'harness') set({ view: 'schema', schemaView: 'physical' }); }
    else if (t.type === 'unit' || t.type === 'connector' || t.type === 'pin') set({ view: 'units' });
    else if (t.type === 'harness' || t.type === 'branch') set({ view: 'harness' });
    select(t, { focus: true });
  };
  const step = (d: 1 | -1) => { if (!list.length) return; goTo(list[curIdx < 0 ? (d > 0 ? 0 : list.length - 1) : (curIdx + d + list.length) % list.length]); };
  const toggle = (x: ProjectFinding, done: boolean) => {
    const key = findingKey(x);
    // İşaretlenen bulgu listeden çıkar: seçim sıradakine geçer.
    if (key === cur && list.length > 1) { const i = list.findIndex((y) => findingKey(y) === key); goTo(list[(i + 1) % list.length]); }
    act(done ? 'Bulgu çözüldü' : 'Bulgu yeniden açıldı', (w) => w.view('resolved', key, done ? new Date().toISOString().slice(0, 10) : undefined), 'layout');
  };
  const seg = (k: Show, label: string, n: number) => <button aria-pressed={show === k} onClick={() => { setShow(k); setRule(null); setCur(null); }}>{label} ({n})</button>;

  return (<aside class="inspector checks-panel" aria-label="Denetim">
    <div class="insp-h">
      <button class="btn insp-close" title="Kapat (Esc)" aria-label="Denetim panelini kapat (Esc)" onClick={() => set({ checksPanel: false })}><Icon n="close" /></button>
      <div class="kind">Denetim</div>
      <div class="title">{blocks.length ? `${blocks.length} engel` : 'Engel yok'}{reviews.length > 0 && ` · ${reviews.length} incele`}</div>
      <div class="seg checks-seg" role="group" aria-label="Süzgeç">
        {seg('block', 'Engel', blocks.length)}{seg('review', 'İncele', reviews.length)}{seg('all', 'Tümü', open.length)}{seg('resolved', 'Çözüldü', resolved.length)}
      </div>
      {byRule.size > 0 && <div class="actions checks-rules" role="group" aria-label="Kural süzgeci">
        {[...byRule.entries()].map(([k, n]) => <button class={`chip ${rule === k ? 'on' : ''}`} aria-pressed={rule === k} title={packRules(p).find((r) => r.id === k)?.description ?? ''} onClick={() => { setRule(rule === k ? null : k); setCur(null); }}>{ruleCode(p, k)} {n}</button>)}
      </div>}
      <div class="actions checks-nav">
        <button class="btn sm" disabled={!list.length} onClick={() => step(-1)}>Önceki</button>
        <button class="btn sm primary" disabled={!list.length} onClick={() => step(1)}>Sonraki</button>
        <span class="small muted">{list.length ? `${curIdx < 0 ? '–' : curIdx + 1} / ${list.length}` : ''}</span>
      </div>
    </div>
    <div class="insp-s small muted">Bağlantı ve çıktı denetimi aynı kuralları kullanır. {pending.groups.length > 0 ? `${pending.groups.length} net henüz bağlanmamış (Otomatik bağla).` : 'Bağlanmayı bekleyen net yok.'} Bağlanmamış adlandırılmış pin: {unusedSig}. Çözüldü işareti yalnız bu listeyi etkiler; üretim onayı açık maddelere göre verilir.</div>
    <div class="insp-s">
      {list.length === 0 && <div class="finding" style="border-color:var(--ok);background:var(--ok-bg)">Bu süzgeçte bulgu yok.</div>}
      {list.slice(0, 300).map((x) => {
        const key = findingKey(x); const done = show === 'resolved';
        return (<div class={`finding check-row ${x.verdict === 'block' ? 'block' : ''} ${key === cur ? 'cur' : ''} ${done ? 'done' : ''}`}>
          <input type="checkbox" checked={done} title={done ? 'Yeniden aç' : 'Çözüldü olarak işaretle'} aria-label={done ? 'Yeniden aç' : 'Çözüldü olarak işaretle'} onChange={(e) => toggle(x, (e.target as HTMLInputElement).checked)} />
          <div role="button" tabIndex={0} class="check-text" onClick={() => goTo(x)} onKeyDown={(e) => e.key === 'Enter' && goTo(x)}>
            <span class="rid">{x.code ?? x.ruleId}</span>{x.message}{x.exception && <div class="small">{x.exception}</div>}
          </div>
        </div>);
      })}
      {list.length > 300 && <div class="small muted">… {list.length - 300} bulgu daha</div>}
    </div>
  </aside>);
}
