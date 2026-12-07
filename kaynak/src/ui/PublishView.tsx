import { useMemo } from 'preact/hooks';
import { sceneToSvg } from '../drawing/sceneSvg';
import { icdXlsx } from '../export/icd';
import { modelHash } from '../model/project';
import { effectiveStatus, openItems } from '../rules/production';
import { buildScene, HARNESS_COLORS, VIEW_LABEL, ViewKind } from '../route/schematic';
import { downloadDocPackage, downloadHarnessPackage, exportBom } from './Preview';
import { downloadBlob, idx, openChecks, openChecksPanel, projectChecks, select, set, toast, useStore } from './store';

const VIEWS: ViewKind[] = ['general', 'harness', 'comm', 'power', 'ground', 'physical'];

/** Adım 4 — Publish: tüm çıktılar tek yerde; tek tık doküman paketi. */
export function PublishView() {
  const s = useStore();
  const p = s.project!;
  const ix = idx();
  const checks = Object.keys(p.wires).length ? projectChecks() : [];
  const open = checks.length ? openChecks() : [];
  const blocks = open.filter((x) => x.verdict === 'block').length, reviews = open.filter((x) => x.verdict === 'review').length;
  const thumbs = useMemo(() => VIEWS.map((v) => ({ v, svg: sceneToSvg(buildScene(p, v), { forExport: true }) })), [p.modelRev, JSON.stringify(p.layout)]);
  return (
    <div class="uview publish">
      <section class="pubhero">
        <div>
          <h2 class="h2">Doküman paketi</h2>
          <p class="muted">Aynı kaynak modelden ({modelHash(p)}): {VIEWS.length} mimari görünüm (SVG + A3 PDF), {ix.harnesses.length} kablaj için drawing PDF, wire list, BOM ve test procedure, proje BOM’u, ICD tablosu ve MANIFEST.</p>
          <div class="actions"><button class="btn primary big" onClick={() => downloadDocPackage()}>Doküman paketini indir (ZIP)</button>
            <button class="btn" onClick={() => openChecksPanel()}>Denetim {blocks ? <span class="chip err">{blocks} engel</span> : <span class="chip ok">engel yok</span>}{reviews > 0 && <span class="chip warn">{reviews} incele</span>}</button></div>
        </div>
      </section>
      <h3 class="h3">Mimari görseller <span class="muted small">— tıklayın: SVG / PNG / PDF veya dokümana kopyala</span></h3>
      <div class="thumbs">
        {thumbs.map((t) => (
          <button class="thumb" onClick={() => set({ schemaView: t.v, preview: { kind: 'arch' } })} title={`${VIEW_LABEL[t.v]} — dışa aktar`}>
            <div class="tsvg" dangerouslySetInnerHTML={{ __html: t.svg }} />
            <span>{VIEW_LABEL[t.v]}</span>
          </button>
        ))}
      </div>
      <h3 class="h3">Tablolar</h3>
      <div class="actions">
        <button class="btn" onClick={() => { downloadBlob(new Blob([icdXlsx(p)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${p.name.replace(/[\\/:*?"<>|]+/g, '_')}-ICD.xlsx`); toast('ICD tablosu indirildi.'); }}>ICD tablosu (XLSX)</button>
        <button class="btn" onClick={() => exportBom(null, 'xlsx')}>Proje BOM (XLSX)</button>
        <button class="btn" onClick={() => exportBom(null, 'csv')}>Proje BOM (CSV)</button>
      </div>
      <h3 class="h3">Kablajlar — teknisyen için üretim paketleri</h3>
      <table class="maptable pubtable">
        <thead><tr><th>Kablaj</th><th>Ad</th><th>Wire</th><th>Statü</th><th>Açık madde</th><th /></tr></thead>
        <tbody>{ix.harnesses.map((h, i) => {
          const st = effectiveStatus(p, h.id); const it = openItems(p, h.id); const b = it.filter((x) => x.severity === 'block').length;
          return <tr>
            <td><span class="sw" style={`background:${HARNESS_COLORS[i % HARNESS_COLORS.length]}`} /> <b>{h.code}</b></td><td>{h.name}</td><td>{ix.wiresOfHarness(h.id).length}</td>
            <td><span class={`chip ${st.status === 'TASLAK' ? 'warn' : 'ok'}`}>{st.status}</span></td>
            <td>{b ? <span class="chip err">{b} engel</span> : null} {it.length - b ? <span class="chip">{it.length - b} incele</span> : null}</td>
            <td class="actions" style="justify-content:flex-end"><button class="btn sm" onClick={() => { select({ type: 'harness', id: h.id }); set({ view: 'harness' }); }}>Aç</button><button class="btn sm" onClick={() => downloadHarnessPackage(h.id)}>Üretim paketi</button></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  );
}
