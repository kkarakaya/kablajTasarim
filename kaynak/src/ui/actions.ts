import { addConnector, addUnit, deleteBranch, deleteConnector, deleteHarness, deletePin, deleteSplice, deleteUnit, deleteWire, unitToTemplate } from '../model/commands';
import { Id } from '../model/types';
import { autoLayoutPositions } from '../route/autolayout';
import { act, idx, libraryTemplates, MenuItem, S, saveLibraryTemplate, select, Sel, set, toast, undo } from './store';

export function saveAsTemplate(unitId: Id) {
  const p = S.project!; const u = p.units[unitId];
  const prev = u.templateRef ? (p.templates[u.templateRef.templateId] ?? libraryTemplates().find((t) => t.id === u.templateRef!.templateId)) : undefined;
  const t = unitToTemplate(p, unitId, u.name, prev);
  act('Şablon olarak kaydet', (w) => { w.put('templates', t); w.patch('units', unitId, { templateRef: { templateId: t.id, rev: t.rev } }); });
  saveLibraryTemplate(t);
  toast(`Şablon kaydedildi: ${t.name} r${t.rev} (proje ve tarayıcı kütüphanesi)`);
}
import { downloadHarnessPackage } from './Preview';
import { attachFile } from './files';

/** Seçilen her şey silinebilir: tür başına anlamlı silme, tek işlem, geri alınabilir. */
export function deleteTarget(sel: Sel | null) {
  const p = S.project; if (!sel || !p) return;
  const ix = idx();
  const ids = sel.ids?.length ? sel.ids : [sel.id];
  let label = '', what = '';
  const run = (fn: () => void) => act(label, () => fn());
  switch (sel.type) {
    case 'unit': label = 'Unit sil'; what = ids.map((id) => p.units[id]?.tag).join(', '); act(label, (w) => ids.forEach((id) => deleteUnit(w, id))); break;
    case 'connector': label = 'Connector sil'; what = ids.map((id) => ix.connectorPath(id)).join(', '); act(label, (w) => ids.forEach((id) => deleteConnector(w, id))); break;
    case 'pin': label = 'Pin sil'; what = `${ids.length} pin`; act(label, (w) => ids.forEach((id) => deletePin(w, id))); break;
    case 'wire': label = 'Wire sil'; what = ids.map((id) => p.wires[id] ? ix.wireCode(p.wires[id]) : '').join(', '); act(label, (w) => ids.forEach((id) => deleteWire(w, id))); break;
    case 'harness': label = 'Harness sil'; what = `${p.harnesses[sel.id]?.code} (${ix.wiresOfHarness(sel.id).length} wire)`; act(label, (w) => deleteHarness(w, sel.id)); break;
    case 'splice': label = 'Splice sil'; what = `${p.splices[sel.id]?.code} ve bağlı segmentleri`; act(label, (w) => deleteSplice(w, sel.id)); break;
    case 'branch': label = 'Branch sil'; what = `${p.harnesses[p.harnessEnds[sel.id]?.harnessId]?.code}/${p.harnessEnds[sel.id]?.branchCode}`; act(label, (w) => deleteBranch(w, sel.id)); break;
    case 'net': label = 'Net sil'; what = p.nets[sel.id]?.label ?? ''; act(label, (w) => ix.traceNet(sel.id).wires.forEach((x) => deleteWire(w, x.id))); break;
    case 'edge': {
      if (sel.id.startsWith('hub|')) { const hId = sel.id.split('|')[1]; const e = ix.endsOf(hId).find((x) => x.connectorId === sel.id.split('|')[2]); if (e) { label = 'Branch sil'; what = `${p.harnesses[hId].code}/${e.branchCode}`; act(label, (w) => deleteBranch(w, e.id)); } break; }
      const parts = sel.id.split('|');
      const wires = Object.values(p.wires).filter((w) => w.harnessId === parts[0] && [w.a, w.b].every((e) => parts.includes(e.kind === 'pin' ? e.connectorId : e.spliceId)));
      if (!wires.length) { toast('Bu görünümde hat işlevsel arayüzdür; silmek için Physical veya Harness map görünümünü kullanın.', 'warn'); return; }
      label = 'Wire’ları sil'; what = `${wires.length} wire`; act(label, (w) => wires.forEach((x) => deleteWire(w, x.id))); break;
    }
    default: return;
  }
  void run;
  select(null);
  toast(`${label}: ${what}. Geri almak için Ctrl+Z.`, 'ok', { label: 'Geri al', run: undo });
}

export function addUnitQuick(pos?: { x: number; y: number }) {
  const u = act('Unit ekle', (w) => addUnit(w, { name: '' }, pos));
  if (u) { (window as any).__pendingFocus = 'unit-name'; if (!pos) set({ view: 'units' }); select({ type: 'unit', id: u.id }); }
  return u;
}

export function runAutoLayout() {
  const pos = autoLayoutPositions(S.project!);
  act('Otomatik düzenle', (w) => { for (const [id, v] of Object.entries(pos)) w.layout(id, { ...S.project!.layout.units[id], ...v }); }, 'layout');
  set({ fitRequest: S.fitRequest + 1 });
  toast('Otomatik düzenlendi: katmanlı yerleşim, connector hizalı. Geri almak için Ctrl+Z.');
}

/** Schematic bağlam menüsü (sağ tık): hedefe göre işlemler. */
export function contextItems(t: { unit?: Id; conn?: Id; edge?: string; node?: string; pt?: { x: number; y: number } }): MenuItem[] {
  const p = S.project!; const ix = idx();
  if (t.conn) {
    const c = p.connectors[t.conn];
    return [
      { head: ix.connectorPath(c.id) },
      { label: 'Pinleri düzenle', run: () => { select({ type: 'connector', id: c.id }); set({ view: 'units' }); } },
      { label: 'Bağla…', hint: 'sürükle', run: () => set({ dialog: { kind: 'pickConnector', sourceId: c.id } }) },
      { label: 'Device part seç…', run: () => set({ dialog: { kind: 'catalog', connectorId: c.id, field: 'catalogPartId' } }) },
      { label: 'Mating part seç…', run: () => set({ dialog: { kind: 'catalog', connectorId: c.id, field: 'matingPartId' } }) },
      { label: 'Datasheet ekle…', run: () => attachFile('connector', c.id) },
      { sep: true },
      { label: 'Connector sil', danger: true, hint: 'Del', run: () => deleteTarget({ type: 'connector', id: c.id }) },
    ];
  }
  if (t.unit) {
    const u = p.units[t.unit]; const l = p.layout.units[u.id];
    return [
      { head: `${u.tag} · ${u.name}` },
      { label: 'Düzenle', hint: 'Enter', run: () => { select({ type: 'unit', id: u.id }); set({ view: 'units' }); } },
      { label: 'Connector ekle', run: () => { const c = act('Connector ekle', (w) => addConnector(w, u.id)); if (c) { (window as any).__pendingFocus = 'con-' + c.id; set({ view: 'units' }); select({ type: 'connector', id: c.id }); } } },
      { label: 'Datasheet ekle…', run: () => attachFile('unit', u.id) },
      { label: 'Şablon olarak kaydet', run: () => saveAsTemplate(u.id) },
      { label: l?.pinned ? 'Konumu serbest bırak' : 'Konumu sabitle', hint: 'otomatik düzende', run: () => act(l?.pinned ? 'Konum serbest' : 'Konum sabit', (w) => w.layout(u.id, { x: l?.x ?? 0, y: l?.y ?? 0, pinned: !l?.pinned }), 'layout') },
      { sep: true },
      { label: 'Unit sil', danger: true, hint: 'Del', run: () => deleteTarget({ type: 'unit', id: u.id }) },
    ];
  }
  if (t.node?.startsWith('hub:')) {
    const h = p.harnesses[t.node.slice(4)];
    return [
      { head: `${h.code} · ${h.name}` },
      { label: 'Harness’ı aç', run: () => { select({ type: 'harness', id: h.id }); set({ view: 'harness' }); } },
      { label: 'Drawing (önizleme)', run: () => set({ preview: { kind: 'harness', id: h.id } }) },
      { label: 'Üretim paketi (ZIP)', run: () => downloadHarnessPackage(h.id) },
      { label: 'Konumu sıfırla', disabled: !p.layout.nodes?.[t.node], run: () => act('Konum sıfırla', (w) => w.node(t.node!, undefined), 'layout') },
      { sep: true },
      { label: 'Harness sil', danger: true, run: () => deleteTarget({ type: 'harness', id: h.id }) },
    ];
  }
  if (t.node) {
    const sp = p.splices[t.node];
    return [
      { head: `${p.harnesses[sp.harnessId]?.code}/${sp.code}` },
      { label: 'Splice ayrıntısı', run: () => select({ type: 'splice', id: sp.id }) },
      { label: 'Drawing’de göster', run: () => set({ preview: { kind: 'harness', id: sp.harnessId, focus: sp.id } }) },
      { label: 'Konumu sıfırla', disabled: !p.layout.nodes?.[t.node], run: () => act('Konum sıfırla', (w) => w.node(t.node!, undefined), 'layout') },
      { sep: true },
      { label: 'Splice sil', danger: true, hint: 'bağlı segmentlerle', run: () => deleteTarget({ type: 'splice', id: sp.id }) },
    ];
  }
  if (t.edge) {
    const hId = t.edge.startsWith('hub|') ? t.edge.split('|')[1] : p.harnesses[t.edge.split('|')[0]] ? t.edge.split('|')[0] : undefined;
    const items: MenuItem[] = [{ head: hId ? `${p.harnesses[hId].code} segmenti` : 'Arayüz hattı' }, { label: 'Ayrıntı', run: () => select({ type: 'edge', id: t.edge! }) }];
    if (hId) items.push({ label: 'Harness’ı aç', run: () => { select({ type: 'harness', id: hId }); set({ view: 'harness' }); } }, { label: 'Drawing (önizleme)', run: () => set({ preview: { kind: 'harness', id: hId } }) });
    if (hId) items.push({ sep: true }, { label: t.edge.startsWith('hub|') ? 'Branch sil' : 'Bu segmentin wire’larını sil', danger: true, run: () => deleteTarget({ type: 'edge', id: t.edge! }) });
    return items;
  }
  return [
    { head: 'Schematic' },
    { label: 'Unit ekle (buraya)', run: () => addUnitQuick(t.pt) },
    { label: 'Otomatik bağla…', run: () => set({ dialog: { kind: 'autoConnect' } }) },
    { label: 'Otomatik düzenle', run: runAutoLayout },
    { sep: true },
    { label: 'Harness map', run: () => set({ schemaView: 'harness' }) }, { label: 'Physical', run: () => set({ schemaView: 'physical' }) }, { label: 'Avionics', run: () => set({ schemaView: 'general' }) },
    { sep: true },
    { label: 'Dışa aktar / görseli kopyala…', run: () => set({ preview: { kind: 'arch' } }) },
  ];
}
