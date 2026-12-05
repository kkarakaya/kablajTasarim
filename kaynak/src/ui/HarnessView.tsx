import { indexOf } from '../model/index';
import { formatLength } from '../model/project';
import { effectiveStatus, openItems } from '../rules/production';
import { connectorMate } from '../rules/mating';
import { HARNESS_COLORS } from '../route/schematic';
import { HarnessPreview, downloadHarnessPackage } from './Preview';
import { idx, select, set, useStore } from './store';

/** Adım 3 — Harness: tek harness seçiliyse drawing ekranın içinde; değilse tüm kablajlar liste olarak. */
export function HarnessView() {
  const s = useStore();
  const p = s.project!;
  const ix = idx();
  const hId = s.sel?.type === 'harness' ? s.sel.id : s.sel?.type === 'branch' ? p.harnessEnds[s.sel.id]?.harnessId : s.sel?.type === 'wire' ? p.wires[s.sel.id]?.harnessId : s.sel?.type === 'splice' ? p.splices[s.sel.id]?.harnessId : undefined;
  if (hId && p.harnesses[hId]) return <div class="hv"><HarnessPreview id={hId} embedded focus={s.sel?.type !== 'harness' ? s.sel?.id : undefined} key={hId} /></div>;
  if (!ix.harnesses.length) {
    return <div class="uview"><div class="emptystate"><h2>Henüz kablaj yok</h2><p>Schematic adımında connector’ları bağlayın veya “Otomatik bağla” ile aynı sinyal adlı pinleri tek tıkla bağlayın.</p>
      <div class="actions" style="justify-content:center"><button class="btn primary" onClick={() => set({ dialog: { kind: 'autoConnect' } })}>Otomatik bağla</button><button class="btn" onClick={() => set({ view: 'schema' })}>Schematic’e git</button></div></div></div>;
  }
  return (
    <div class="uview">
      <div class="uhead"><h2 class="h2">Kablajlar</h2><span class="muted small">Bir kablajı açın: drawing, branch’ler, açık üretim maddeleri ve üretim paketi tek ekranda.</span></div>
      <table class="maptable hlist">
        <thead><tr><th>Kod</th><th>Ad</th><th>Statü</th><th>Hat</th><th>Branch</th><th>Splice</th><th>Uçlar</th><th>Durum</th><th /></tr></thead>
        <tbody>
          {ix.harnesses.map((h, i) => {
            const st = effectiveStatus(p, h.id);
            const items = openItems(p, h.id);
            const blocks = items.filter((x) => x.severity === 'block').length;
            const ends = ix.endsOf(h.id);
            const mates = ends.map((e) => connectorMate(p, e.connectorId)?.state);
            const mateBad = mates.filter((m) => m === 'bad').length, mateEmpty = mates.filter((m) => m === 'empty').length;
            return (
              <tr class="hrow" style={`--hc:${HARNESS_COLORS[i % HARNESS_COLORS.length]}`} tabIndex={0} onClick={(e) => !(e.target as Element).closest('button') && select({ type: 'harness', id: h.id })} onKeyDown={(e) => e.key === 'Enter' && select({ type: 'harness', id: h.id })}>
                <td><span class="code">{h.code}</span></td>
                <td class="hname" title={h.name}>{h.name}</td>
                <td><span class={`chip ${st.status === 'TASLAK' ? 'warn' : 'ok'}`}>{st.status}</span></td>
                <td class="num">{ix.wiresOfHarness(h.id).length}</td>
                <td class="num">{ends.length}</td>
                <td class="num">{ix.splicesOf(h.id).length}</td>
                <td class="hends">{ends.map((e) => <span class="small" title={formatLength(e.branchLengthMm ?? null)}>{e.branchCode} · {ix.connectorPath(e.connectorId)}</span>)}</td>
                <td class="hstate">
                  {blocks ? <span class="chip err">{blocks} engel</span> : <span class="chip ok">engel yok</span>}
                  {mateBad > 0 && <span class="chip err">{mateBad} mating uyumsuz</span>}
                  {mateEmpty > 0 && <span class="chip warn">{mateEmpty} mating boş</span>}
                  <span class="chip">{items.length} açık madde</span>
                </td>
                <td class="acts">
                  <button class="btn sm primary" onClick={() => select({ type: 'harness', id: h.id })}>Aç</button>
                  <button class="btn sm" onClick={() => downloadHarnessPackage(h.id)}>Üretim paketi</button>
                  <button class="btn sm ghost" onClick={() => { set({ view: 'schema', schemaView: 'harness' }); select({ type: 'harness', id: h.id }, { focus: true }); }}>Haritada göster</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
void indexOf;
