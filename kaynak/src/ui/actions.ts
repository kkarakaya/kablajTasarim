import { addConnector, addUnit, deleteBranch, deleteConnector, deleteHarness, deletePin, deleteSplice, deleteUnit, deleteWire, unitToTemplate } from '../model/commands';
import { Id } from '../model/types';
import { arrangeLayout } from '../route/optimize';
import { act, idx, libraryTemplates, MenuItem, S, saveLibraryTemplate, sceneRef, select, Sel, set, toast, undo } from './store';
import { routeKey } from '../route/schematic';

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

/** Silme etkisi: neyin birlikte gideceği (onay penceresinde gösterilir). */
export function deleteImpact(sel: Sel): { items: string[]; wires: number } {
  const p = S.project!; const ix = idx();
  const ids = sel.ids?.length ? sel.ids : [sel.id];
  const wires = new Set<Id>(), hs = new Set<Id>();
  const items: string[] = [];
  const addPinWires = (pinIds: Id[]) => { for (const pid of pinIds) for (const w of ix.wiresOfPin(pid)) { wires.add(w.id); hs.add(w.harnessId); } };
  switch (sel.type) {
    case 'unit': {
      const cs = ids.flatMap((u) => ix.connectors(u));
      const pins = cs.flatMap((c) => ix.pins(c.id));
      addPinWires(pins.map((x) => x.id));
      items.push(`${ids.length} unit: ${ids.map((u) => p.units[u]?.tag).join(', ')}`, `${cs.length} connector, ${pins.length} pin`);
      break;
    }
    case 'connector': { const pins = ids.flatMap((c) => ix.pins(c)); addPinWires(pins.map((x) => x.id)); items.push(`${pins.length} pin`); break; }
    case 'pin': addPinWires(ids); break;
    case 'harness': { for (const w of ix.wiresOfHarness(sel.id)) wires.add(w.id); const sp = Object.values(p.splices).filter((x) => x.harnessId === sel.id).length; const br = ix.endsOf(sel.id).length; items.push(`${br} branch, ${sp} splice`); break; }
    case 'splice': for (const w of Object.values(p.wires)) if ([w.a, w.b].some((e) => e.kind === 'splice' && e.spliceId === sel.id)) wires.add(w.id); break;
    case 'branch': { const e = p.harnessEnds[sel.id]; if (e) for (const w of ix.wiresOfHarness(e.harnessId)) if ([w.a, w.b].some((x) => x.kind === 'pin' && x.connectorId === e.connectorId)) wires.add(w.id); break; }
    case 'net': for (const w of ix.traceNet(sel.id).wires) wires.add(w.id); break;
    case 'edge': { const parts = sel.id.split('|'); for (const w of Object.values(p.wires)) if (w.harnessId === parts[0] && [w.a, w.b].every((e) => parts.includes(e.kind === 'pin' ? e.connectorId : e.spliceId))) wires.add(w.id); break; }
    default: break;
  }
  if (wires.size) {
    const codes = [...wires].slice(0, 8).map((id) => ix.wireCode(p.wires[id]));
    items.push(`${wires.size} hat: ${codes.join(', ')}${wires.size > 8 ? '…' : ''}`);
    if (hs.size) items.push(`Etkilenen kablaj: ${[...hs].map((h) => p.harnesses[h]?.code).join(', ')}`);
  }
  return { items, wires: wires.size };
}

/** Seçilen her şey silinebilir: tür başına anlamlı silme, tek işlem, geri alınabilir. Wire etkileyen silmeler önce onay ister. */
export function deleteTarget(sel: Sel | null, confirmed = false) {
  const p = S.project; if (!sel || !p) return;
  if (!confirmed && sel.type !== 'wire' && sel.type !== 'part') {
    const imp = deleteImpact(sel);
    if (imp.wires > 0 || sel.type === 'unit' || sel.type === 'harness') {
      set({ dialog: { kind: 'confirm', title: 'Silmeyi onayla', text: 'Aşağıdakiler birlikte silinecek:', items: imp.items, okLabel: 'Sil', danger: true, run: () => deleteTarget(sel, true) } });
      return;
    }
  }
  const ix = idx();
  const ids = sel.ids?.length ? sel.ids : [sel.id];
  let label = '', what = '';
  switch (sel.type) {
    case 'unit': label = ids.length > 1 ? 'Unit’leri sil' : 'Unit sil'; what = ids.map((id) => p.units[id]?.tag).join(', '); act(label, (w) => ids.forEach((id) => deleteUnit(w, id))); set({ multi: [] }); break;
    case 'connector': label = 'Connector sil'; what = ids.map((id) => ix.connectorPath(id)).join(', '); act(label, (w) => ids.forEach((id) => deleteConnector(w, id))); break;
    case 'pin': label = 'Pin sil'; what = `${ids.length} pin`; act(label, (w) => ids.forEach((id) => deletePin(w, id))); break;
    case 'wire': label = 'Wire sil'; what = ids.map((id) => p.wires[id] ? ix.wireCode(p.wires[id]) : '').join(', '); act(label, (w) => ids.forEach((id) => deleteWire(w, id))); break;
    case 'harness': label = 'Kablaj sil'; what = `${p.harnesses[sel.id]?.code} (${ix.wiresOfHarness(sel.id).length} hat)`; act(label, (w) => deleteHarness(w, sel.id)); break;
    case 'splice': label = 'Splice sil'; what = `${p.splices[sel.id]?.code} ve bağlı segmentleri`; act(label, (w) => deleteSplice(w, sel.id)); break;
    case 'branch': label = 'Branch sil'; what = `${p.harnesses[p.harnessEnds[sel.id]?.harnessId]?.code}/${p.harnessEnds[sel.id]?.branchCode}`; act(label, (w) => deleteBranch(w, sel.id)); break;
    case 'net': label = 'Net sil'; what = p.nets[sel.id]?.label ?? ''; act(label, (w) => ix.traceNet(sel.id).wires.forEach((x) => deleteWire(w, x.id))); break;
    case 'edge': {
      if (sel.id.startsWith('hub|')) { const hId = sel.id.split('|')[1]; const e = ix.endsOf(hId).find((x) => x.connectorId === sel.id.split('|')[2]); if (e) { label = 'Branch sil'; what = `${p.harnesses[hId].code}/${e.branchCode}`; act(label, (w) => deleteBranch(w, e.id)); } break; }
      const parts = sel.id.split('|');
      const wires = Object.values(p.wires).filter((w) => w.harnessId === parts[0] && [w.a, w.b].every((e) => parts.includes(e.kind === 'pin' ? e.connectorId : e.spliceId)));
      if (!wires.length) { toast('Bu görünümde hat işlevsel arayüzdür; silmek için Physical veya Kablaj map görünümünü kullanın.', 'warn'); return; }
      label = 'Wire’ları sil'; what = `${wires.length} hat`; act(label, (w) => wires.forEach((x) => deleteWire(w, x.id))); break;
    }
    default: return;
  }
  select(null);
  toast(`${label}: ${what}. Geri almak için Ctrl+Z.`, 'ok', { label: 'Geri al', run: undo });
}

/** Yerleşim işlemi + geri alma düğmeli bildirim (her taşıma/hizalama tek adımda geri alınır). */
export function layoutAct(label: string, fn: Parameters<typeof act>[1], note?: string) {
  const r = act(label, fn, 'layout');
  toast(note ?? `${label}. Geri almak için Ctrl+Z.`, 'ok', { label: 'Geri al', run: undo });
  return r;
}

/** Snap: 16 px ızgara göster ve kartları, elle ve otomatik çizilen hatları ızgaraya yapıştır. */
export function toggleSnap() {
  const on = !S.project!.layout.flags?.snap;
  layoutAct(on ? 'Snap açık' : 'Snap kapalı', (w) => w.view('flags', 'snap', on || undefined), on ? 'Snap açık: kartlar ve hatlar 16 px ızgaraya oturur. Geri almak için Ctrl+Z.' : 'Snap kapalı. Geri almak için Ctrl+Z.');
}

/** Connector'ları gizle/göster: gizliyken kartlar yalnız ad gösterir (ekran ve dışa aktarım aynı) */
export function toggleConnectors() {
  const on = !S.project!.layout.flags?.hideConnectors;
  layoutAct(on ? 'Connector’ları gizle' : 'Connector’ları göster', (w) => w.view('flags', 'hideConnectors', on || undefined), on ? 'Connector’lar gizlendi; kartlar yalnız ad gösteriyor. Geri almak için Ctrl+Z.' : 'Connector’lar gösteriliyor.');
}
/** Branch adlarını gizle/göster: gizliyken kablaj haritasında yalnız kablaj adları kalır */
export function toggleBranches() {
  const on = !S.project!.layout.flags?.hideBranches;
  layoutAct(on ? 'Branch adlarını gizle' : 'Branch adlarını göster', (w) => w.view('flags', 'hideBranches', on || undefined), on ? 'Branch adları gizlendi; yalnız kablaj adları görünüyor.' : 'Branch adları gösteriliyor.');
}

/** Connector port tarafı: -1 sol, 1 sağ, undefined otomatik */
export function setConnectorSide(ids: Id[], side: 1 | -1 | undefined, label = side === -1 ? 'Port tarafı: sol' : side === 1 ? 'Port tarafı: sağ' : 'Port tarafı: otomatik') {
  layoutAct(label, (w) => { for (const id of ids) w.view('sides', id, side); });
}

/** Unit'i yatay çevir: her connector'ın şu anki tarafı tersine sabitlenir. */
export function flipUnit(unitId: Id) {
  const ix = idx(); const sc = sceneRef.current;
  const card = sc?.cards.find((c) => c.unitId === unitId);
  const cur = (cid: Id): 1 | -1 => {
    const f = S.project!.layout.sides?.[cid]; if (f) return f;
    const r = card?.rows.find((x) => x.connectorId === cid);
    const n = (r?.ports ?? []).reduce((s2, q) => s2 + q.side, 0);
    return n > 0 ? 1 : n < 0 ? -1 : 1;
  };
  const cs = ix.connectors(unitId);
  layoutAct('Unit’i yatay çevir', (w) => { for (const c of cs) w.view('sides', c.id, (-cur(c.id)) as 1 | -1); });
}

export function addUnitQuick(pos?: { x: number; y: number }) {
  const u = act('Unit ekle', (w) => addUnit(w, { name: '' }, pos));
  if (u) { (window as any).__pendingFocus = 'unit-name'; if (!pos) set({ view: 'units' }); select({ type: 'unit', id: u.id }); }
  return u;
}

let arranging = false;
/** Otomatik düzenle: katmanlı yerleşim + bu görünümde dönüş azaltma (kart kaydır, satır uzat, port kaydır); tek adımda geri alınır */
export function runAutoLayout() {
  if (arranging || !S.project) return;
  arranging = true;
  toast('Az dönüşlü yerleşim aranıyor…');
  setTimeout(() => {
    try {
      const p = S.project!;
      const view = S.view === 'schema' ? S.schemaView : 'physical';
      const r = arrangeLayout(p, view, S.view === 'schema' ? S.schemaScope : {});
      act('Otomatik düzenle', (w) => {
        for (const [id, v] of Object.entries(r.positions)) w.layout(id, { ...p.layout.units[id], ...v });
        for (const [k, q] of Object.entries(r.rowGap)) w.view('rowGap', k, q);
        for (const [k, q] of Object.entries(r.portOff)) w.view('portOff', k, q);
        if (p.layout.flags?.alignSplices) w.view('flags', 'alignSplices', undefined);
      }, 'layout');
      set({ fitRequest: S.fitRequest + 1 });
      toast(`Otomatik düzenlendi. Dönüş ${r.before.bends} → ${r.after.bends}, düz hat ${r.straightBefore} → ${r.straightAfter}, kesişim ${r.before.crossings} → ${r.after.crossings}. Geri almak için Ctrl+Z.`, 'ok', { label: 'Geri al', run: undo });
    } finally { arranging = false; }
  }, 30);
}

/** Schematic bağlam menüsü (sağ tık): hedefe göre işlemler. */
/** Bu görünümde kartın uzatma (satır boşluğu) ve port konumu kayıtları */
function shapeKeys(unitId: Id): ['rowGap' | 'portOff', string][] {
  const p = S.project!; const v = S.schemaView;
  const cs = new Set(idx().connectors(unitId).map((c) => c.id));
  const out: ['rowGap' | 'portOff', string][] = [];
  for (const k of Object.keys(p.layout.rowGap ?? {})) if (k.startsWith(v + ':') && cs.has(k.slice(v.length + 1))) out.push(['rowGap', k]);
  for (const k of Object.keys(p.layout.portOff ?? {})) if (k.startsWith(v + ':') && cs.has(k.slice(k.lastIndexOf('|') + 1))) out.push(['portOff', k]);
  return out;
}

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
      { label: 'Portları sola al', hint: p.layout.sides?.[c.id] === -1 ? 'seçili' : '', run: () => setConnectorSide([c.id], -1) },
      { label: 'Portları sağa al', hint: p.layout.sides?.[c.id] === 1 ? 'seçili' : '', run: () => setConnectorSide([c.id], 1) },
      { label: 'Port tarafı otomatik', hint: !p.layout.sides?.[c.id] ? 'seçili' : '', disabled: !p.layout.sides?.[c.id], run: () => setConnectorSide([c.id], undefined) },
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
      { label: l?.pinned ? 'Konumu serbest bırak' : 'Konumu sabitle', hint: 'otomatik düzende', run: () => act(l?.pinned ? 'Konum serbest' : 'Konum sabit', (w) => w.layout(u.id, { ...l, x: l?.x ?? 0, y: l?.y ?? 0, pinned: !l?.pinned || undefined }), 'layout') },
      { label: 'Yatay çevir', hint: 'port tarafları', run: () => flipUnit(u.id) },
      { label: 'Port tarafları otomatik', disabled: !ix.connectors(u.id).some((c) => p.layout.sides?.[c.id]), run: () => setConnectorSide(ix.connectors(u.id).map((c) => c.id), undefined) },
      { label: 'Kart boyu ve portlar varsayılan', hint: 'bu görünüm', disabled: !shapeKeys(u.id).length && !l?.w && !l?.h, run: () => { const ks = shapeKeys(u.id); layoutAct('Kart boyu varsayılan', (w) => { for (const [kind, k] of ks) w.view(kind, k, undefined); if (l?.w || l?.h) w.layout(u.id, { ...l, w: undefined, h: undefined }); }); } },
      { sep: true },
      { label: 'Unit sil', danger: true, hint: 'Del', run: () => deleteTarget({ type: 'unit', id: u.id }) },
    ];
  }
  if (t.node?.startsWith('hub:')) {
    const h = p.harnesses[t.node.slice(4)];
    return [
      { head: `${h.code} · ${h.name}` },
      { label: 'Kablajı aç', run: () => { select({ type: 'harness', id: h.id }); set({ view: 'harness' }); } },
      { label: 'Drawing (önizleme)', run: () => set({ preview: { kind: 'harness', id: h.id } }) },
      { label: 'Üretim paketi (ZIP)', run: () => downloadHarnessPackage(h.id) },
      { label: 'Konumu sıfırla', disabled: !p.layout.nodes?.[t.node], run: () => act('Konum sıfırla', (w) => w.node(t.node!, undefined), 'layout') },
      { sep: true },
      { label: 'Kablaj sil', danger: true, run: () => deleteTarget({ type: 'harness', id: h.id }) },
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
    const rk = routeKey(S.schemaView, t.edge);
    items.push({ label: 'Güzergâhı otomatiğe döndür', hint: 'elle çizim', disabled: !p.layout.routes?.[rk], run: () => layoutAct('Güzergâh otomatik', (w) => w.view('routes', rk, undefined)) });
    items.push({ label: 'Etiketi yerine koy', disabled: !p.layout.labels?.[rk], run: () => layoutAct('Etiket konumu sıfırla', (w) => w.view('labels', rk, undefined)) });
    if (hId) items.push({ label: 'Kablajı aç', run: () => { select({ type: 'harness', id: hId }); set({ view: 'harness' }); } }, { label: 'Drawing (önizleme)', run: () => set({ preview: { kind: 'harness', id: hId } }) });
    if (hId) items.push({ sep: true }, { label: t.edge.startsWith('hub|') ? 'Branch sil' : 'Bu segmentin wire’larını sil', danger: true, run: () => deleteTarget({ type: 'edge', id: t.edge! }) });
    return items;
  }
  return [
    { head: 'Schematic' },
    { label: 'Unit ekle (buraya)', run: () => addUnitQuick(t.pt) },
    { label: 'Otomatik bağla…', run: () => set({ dialog: { kind: 'autoConnect' } }) },
    { label: 'Otomatik düzenle', run: runAutoLayout },
    { label: 'Kesişimleri azalt', run: () => (window as any).__demetReduce?.() },
    { label: p.layout.flags?.snap ? 'Snap kapat' : 'Snap aç (ızgara)', hint: 'G', run: toggleSnap },
    { label: 'Tüm elle güzergâhları sıfırla', disabled: !Object.keys(p.layout.routes ?? {}).some((k) => k.startsWith(S.schemaView + ':')), run: () => layoutAct('Elle güzergâhlar sıfırlandı', (w) => { for (const k of Object.keys(p.layout.routes ?? {})) if (k.startsWith(S.schemaView + ':')) w.view('routes', k, undefined); }) },
    { sep: true },
    { label: 'Kablaj map', run: () => set({ schemaView: 'harness' }) }, { label: 'Physical', run: () => set({ schemaView: 'physical' }) }, { label: 'Avionics', run: () => set({ schemaView: 'general' }) },
    { sep: true },
    { label: 'Dışa aktar / görseli kopyala…', run: () => set({ preview: { kind: 'arch' } }) },
  ];
}
