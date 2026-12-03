import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { sceneToSvg } from '../drawing/sceneSvg';
import { Id } from '../model/types';
import { buildScene, Scene, VIEW_LABEL, ViewKind } from '../route/schematic';
import { act, Camera, countOp, idx, openMenu, S, select, set, toast, useStore } from './store';
import { Icon } from './icons';
import { contextItems, runAutoLayout } from './actions';

let lastFitKey = '';
let measureCtx: CanvasRenderingContext2D | null = null;
const measure = (t: string, px: number, bold?: boolean) => {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx!.font = `${bold ? 700 : 400} ${px}px "Noto Sans"`;
  return measureCtx!.measureText(t).width;
};

export const LARGE_UNITS = 80;

export function SchemaView() {
  const s = useStore();
  const p = s.project!;
  // Büyük projede tüm modeli tek tuvalde rotalamak yerine alt sistem / harness kapsamıyla başla
  if (Object.keys(p.units).length > LARGE_UNITS && !s.schemaScope.subsystemId && !s.schemaScope.harnessId) return <ScopePicker />;
  return <SchemaCanvas />;
}

function ScopePicker() {
  const s = useStore(); const p = s.project!; const ix = idx();
  const subs = Object.values(p.subsystems);
  const count = (id: string) => ix.units.filter((u) => u.subsystemId === id).length;
  return (
    <div class="uview"><div class="emptystate" style="max-width:720px">
      <h2>Büyük proje: {ix.units.length} unit, {ix.harnesses.length} harness</h2>
      <p>Şema bir alt sistem veya harness kapsamında açılır. Tam model indekslidir; arama tüm projeyi kapsar.</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;text-align:left">
        {subs.map((x) => <button class="btn" style="justify-content:space-between" onClick={() => set({ schemaScope: { subsystemId: x.id }, fitRequest: S.fitRequest + 1 })}><span>{x.name}</span><span class="small muted">{count(x.id)} unit</span></button>)}
      </div>
      {!subs.length && <p class="small">Alt sistem tanımlı değil. Harness seçerek kapsamı daraltın.</p>}
      <p class="small muted" style="margin-top:12px">Harness kapsamı: soldan bir harness seçip “Drawing” veya şema kapsamından harness seçin.</p>
      <select aria-label="Harness kapsamı" onChange={(e) => { const v = (e.target as HTMLSelectElement).value; if (v) set({ schemaScope: { harnessId: v }, fitRequest: S.fitRequest + 1 }); }}>
        <option value="">Harness seçin…</option>{ix.harnesses.slice(0, 2000).map((h) => <option value={h.id}>{h.code} — {h.name}</option>)}
      </select>
    </div></div>
  );
}

function SchemaCanvas() {
  const s = useStore();
  const p = s.project!;
  const host = useRef<HTMLDivElement>(null);
  const gRef = useRef<SVGGElement>(null);
  const [drag, setDrag] = useState<null | { kind: 'pan' | 'unit' | 'link' | 'node'; sx: number; sy: number; cam?: Camera; unitId?: Id; nodeId?: string; ox?: number; oy?: number; from?: Id; x?: number; y?: number; moved?: boolean }>(null);
  const layoutKey = JSON.stringify(p.layout.units);
  const t0 = performance.now();
  const scene: Scene = useMemo(() => buildScene(p, s.schemaView, s.schemaScope, measure), [p.modelRev, layoutKey, s.schemaView, s.schemaScope.subsystemId, s.schemaScope.harnessId]);
  const buildMs = performance.now() - t0;
  const svg = useMemo(() => sceneToSvg(scene, { inner: true }), [scene]);
  const cam = s.camera;

  // Sığdır
  const fit = (rect = scene.bounds, keepPrev = true) => {
    const el = host.current; if (!el) return;
    const W = el.clientWidth, H = el.clientHeight;
    const k = Math.min(2, Math.max(0.15, Math.min((W - 80) / Math.max(rect.w, 1), (H - 100) / Math.max(rect.h, 1))));
    const next = { k, x: W / 2 - (rect.x + rect.w / 2) * k, y: H / 2 + 20 - (rect.y + rect.h / 2) * k };
    set({ camera: next, prevCamera: keepPrev ? S.camera : S.prevCamera });
  };
  useLayoutEffect(() => { fit(scene.bounds, false); }, [s.fitRequest]);
  // Unit kümesi değiştiyse görünüme girerken sığdır; aksi halde önceki kamera korunur
  useLayoutEffect(() => {
    const key = p.id + ':' + scene.cards.map((c) => c.unitId).join(',');
    if (key !== lastFitKey && scene.cards.length) { lastFitKey = key; fit(scene.bounds, false); }
  }, []);

  // Odak isteği (arama sonucu, iz sürme)
  useEffect(() => {
    const fr = s.focusRequest; if (!fr) return;
    const r = rectFor(scene, fr.id);
    if (r) fit({ x: r.x - 120, y: r.y - 120, w: r.w + 240, h: r.h + 240 });
  }, [s.focusRequest?.n]);

  // Seçim ve iz vurgusu: DOM sınıflarıyla, sahne yeniden çizilmez
  useEffect(() => {
    const g = gRef.current; if (!g) return;
    g.querySelectorAll('.sel,.hl,.src').forEach((el) => el.classList.remove('sel', 'hl', 'src'));
    const stage = g.ownerSVGElement!;
    stage.classList.remove('tracing');
    const sel = s.sel;
    if (s.connectFrom) g.querySelector(`[data-conn="${s.connectFrom}"]`)?.classList.add('src');
    if (!sel) return;
    const ix = idx();
    const mark = (q: string) => g.querySelectorAll(q).forEach((el) => el.classList.add('hl'));
    if (sel.type === 'unit') g.querySelector(`[data-unit="${sel.id}"]`)?.classList.add('sel');
    if (sel.type === 'connector') g.querySelector(`[data-conn="${sel.id}"]`)?.classList.add('sel');
    let wires: Id[] = [];
    if (sel.type === 'wire') { const w = p.wires[sel.id]; if (w) wires = ix.traceNet(w.netId).wires.map((x) => x.id); }
    if (sel.type === 'net') wires = ix.traceNet(sel.id).wires.map((x) => x.id);
    if (sel.type === 'pin') wires = ix.wiresOfPin(sel.id).flatMap((w) => ix.traceNet(w.netId).wires.map((x) => x.id));
    if (sel.type === 'harness') { wires = ix.wiresOfHarness(sel.id).map((w) => w.id); mark(`[data-hub="${sel.id}"]`); }
    if (sel.type === 'splice') wires = Object.values(p.wires).filter((w) => [w.a, w.b].some((e) => e.kind === 'splice' && e.spliceId === sel.id)).flatMap((w) => ix.traceNet(w.netId).wires.map((x) => x.id));
    if (sel.type === 'branch') { const e = p.harnessEnds[sel.id]; if (e) wires = ix.wiresOfHarness(e.harnessId).filter((w) => [w.a, w.b].some((x) => x.kind === 'pin' && x.connectorId === e.connectorId)).map((w) => w.id); }
    if (sel.type === 'edge') { const e = scene.edges.find((x) => x.id === sel.id); if (e) { mark(`[data-edge="${CSS.escape(e.id)}"]`); stage.classList.add('tracing'); } }
    if (wires.length) {
      const set2 = new Set(wires);
      stage.classList.add('tracing');
      for (const e of scene.edges) if (e.wireIds.some((id) => set2.has(id))) {
        mark(`[data-edge="${CSS.escape(e.id)}"]`);
        for (const n of [e.from, e.to]) {
          if (n.connectorId) { g.querySelector(`[data-conn="${n.connectorId}"]`)?.classList.add('sel'); const u = p.connectors[n.connectorId]?.unitId; g.querySelector(`[data-unit="${u}"]`)?.classList.add('hl'); }
          if (n.spliceId) mark(`[data-splice="${n.spliceId}"]`);
        }
      }
    }
  }, [s.sel, svg, s.connectFrom]);

  const toWorld = (cx: number, cy: number) => { const r = host.current!.getBoundingClientRect(); return { x: (cx - r.left - cam.x) / cam.k, y: (cy - r.top - cam.y) / cam.k }; };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const r = host.current!.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const k = Math.min(3, Math.max(0.1, cam.k * Math.exp(-e.deltaY * 0.0015)));
    set({ camera: { k, x: mx - ((mx - cam.x) / cam.k) * k, y: my - ((my - cam.y) / cam.k) * k } });
  };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    const t = e.target as Element;
    if (t.closest('.canvas-tools,.canvas-top,.emptystate')) return;
    const handle = t.closest('[data-handle]');
    const unitEl = t.closest('[data-unit]');
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (handle) { const w = toWorld(e.clientX, e.clientY); setDrag({ kind: 'link', sx: e.clientX, sy: e.clientY, from: handle.getAttribute('data-handle')!, x: w.x, y: w.y }); return; }
    const nodeEl = t.closest('[data-node]');
    if (nodeEl && e.button === 0) {
      const nid = nodeEl.getAttribute('data-node')!;
      const sp = scene.splices.find((x) => x.spliceId === nid);
      setDrag({ kind: 'node', sx: e.clientX, sy: e.clientY, nodeId: nid, ox: sp?.x ?? 0, oy: sp?.y ?? 0 });
      return;
    }
    if (unitEl && e.button === 0 && !t.closest('[data-edge]')) {
      const id = unitEl.getAttribute('data-unit')!;
      const l = p.layout.units[id] ?? { x: 0, y: 0 };
      setDrag({ kind: 'unit', sx: e.clientX, sy: e.clientY, unitId: id, ox: l.x, oy: l.y });
      return;
    }
    setDrag({ kind: 'pan', sx: e.clientX, sy: e.clientY, cam: { ...cam } });
  };
  const onMove = (e: PointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    const moved = drag.moved || Math.abs(dx) + Math.abs(dy) > 4;
    if (drag.kind === 'pan') set({ camera: { ...drag.cam!, x: drag.cam!.x + dx, y: drag.cam!.y + dy } });
    else if (drag.kind === 'node' && moved) {
      const g = gRef.current!.querySelector(`[data-node="${CSS.escape(drag.nodeId!)}"]`) as SVGGElement;
      g?.setAttribute('transform', `translate(${dx / cam.k},${dy / cam.k})`);
      gRef.current!.querySelectorAll('g.edge,g.label').forEach((el) => (el as SVGElement).style.opacity = '0.25');
    }
    else if (drag.kind === 'unit' && moved) {
      // hızlı önizleme: kart taşınır, bağlı hatlar soluklaşır; bırakınca nihai rota hesaplanır
      const g = gRef.current!.querySelector(`[data-unit="${drag.unitId}"]`) as SVGGElement;
      g?.setAttribute('transform', `translate(${dx / cam.k},${dy / cam.k})`);
      gRef.current!.querySelectorAll('g.edge,g.label').forEach((el) => (el as SVGElement).style.opacity = '0.25');
    } else if (drag.kind === 'link') { const w = toWorld(e.clientX, e.clientY); setDrag({ ...drag, x: w.x, y: w.y, moved }); return; }
    if (moved !== drag.moved) setDrag({ ...drag, moved });
  };
  const onUp = (e: PointerEvent) => {
    const d = drag; setDrag(null);
    if (!d) return;
    const t = (document.elementFromPoint(e.clientX, e.clientY) ?? e.target) as Element;
    if (d.kind === 'node') {
      if (d.moved) {
        countOp('drag', 'düğüm taşı');
        const dx = (e.clientX - d.sx) / cam.k, dy = (e.clientY - d.sy) / cam.k;
        act(d.nodeId!.startsWith('hub:') ? 'Harness konumu' : 'Splice konumu', (w) => w.node(d.nodeId!, { x: Math.round((d.ox! + dx) / 8) * 8, y: Math.round((d.oy! + dy) / 8) * 8 }), 'layout');
        gRef.current?.querySelectorAll('g.edge,g.label').forEach((el) => (el as SVGElement).style.opacity = '');
        return;
      }
      clickAt(t, e);
      return;
    }
    if (d.kind === 'unit') {
      if (d.moved) {
        countOp('drag', 'unit taşı');
        const dx = (e.clientX - d.sx) / cam.k, dy = (e.clientY - d.sy) / cam.k;
        const cur = p.layout.units[d.unitId!] ?? { x: 0, y: 0 };
        act('Unit’i taşı', (w) => w.layout(d.unitId!, { ...cur, x: Math.round((d.ox! + dx) / 8) * 8, y: Math.round((d.oy! + dy) / 8) * 8 }), 'layout');
        gRef.current?.querySelectorAll('g.edge,g.label').forEach((el) => (el as SVGElement).style.opacity = '');
        return;
      }
      clickAt(t, e);
      return;
    }
    if (d.kind === 'link') {
      const target = t.closest('[data-conn]')?.getAttribute('data-conn');
      if (target && target !== d.from) { countOp('drag', 'bağla'); set({ dialog: { kind: 'mapping', left: d.from!, right: target } }); }
      else if (!d.moved) { select({ type: 'connector', id: d.from! }); }
      return;
    }
    if (d.kind === 'pan' && Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) < 4) clickAt(t, e);
  };
  const clickAt = (t: Element, e: PointerEvent) => {
    const conn = t.closest('[data-conn]')?.getAttribute('data-conn');
    const edge = t.closest('[data-edge]')?.getAttribute('data-edge');
    const splice = t.closest('[data-splice]')?.getAttribute('data-splice');
    const hub = t.closest('[data-hub]')?.getAttribute('data-hub');
    const unit = t.closest('[data-unit]')?.getAttribute('data-unit');
    if (conn && (S.connectFrom || (e.shiftKey && S.sel?.type === 'connector'))) {
      const from = S.connectFrom ?? S.sel!.id;
      if (from !== conn) { set({ connectFrom: null, dialog: { kind: 'mapping', left: from, right: conn } }); return; }
    }
    if (conn) select({ type: 'connector', id: conn });
    else if (edge) {
      const ed = scene.edges.find((x) => x.id === edge);
      if (ed && ed.wireIds.length === 1) select({ type: 'wire', id: ed.wireIds[0] }); else select({ type: 'edge', id: edge });
    } else if (hub) { if (e.detail >= 2) set({ view: 'harness' }); select({ type: 'harness', id: hub }); }
    else if (splice) select({ type: 'splice', id: splice });
    else if (unit) select({ type: 'unit', id: unit });
    else select(null);
  };

  // Sağ tık: hedefe göre işlemler
  const onCtx = (e: MouseEvent) => {
    const t = e.target as Element;
    if (t.closest('.canvas-tools,.canvas-top')) return;
    e.preventDefault();
    const conn = t.closest('[data-conn]')?.getAttribute('data-conn') ?? undefined;
    const node = t.closest('[data-node]')?.getAttribute('data-node') ?? undefined;
    const edge = t.closest('[data-edge]')?.getAttribute('data-edge') ?? undefined;
    const unit = t.closest('[data-unit]')?.getAttribute('data-unit') ?? undefined;
    const target = conn ? { conn } : node ? { node } : edge ? { edge } : unit ? { unit } : { pt: (() => { const w = toWorld(e.clientX, e.clientY); return { x: Math.round(w.x / 8) * 8, y: Math.round(w.y / 8) * 8 }; })() };
    if (conn) select({ type: 'connector', id: conn }); else if (unit && !edge && !node) select({ type: 'unit', id: unit });
    openMenu({ x: e.clientX, y: e.clientY }, contextItems(target), 230);
  };

  // Klavye: seçili unit’i ok tuşlarıyla taşı; Enter ile unit düzenleyici
  const onKey = (e: KeyboardEvent) => {
    const sel = S.sel;
    if (sel?.type === 'unit' && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const st = e.shiftKey ? 40 : 8;
      const cur = p.layout.units[sel.id] ?? { x: 0, y: 0 };
      const dx = e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0, dy = e.key === 'ArrowUp' ? -st : e.key === 'ArrowDown' ? st : 0;
      act('Unit’i taşı', (w) => w.layout(sel.id, { ...cur, x: cur.x + dx, y: cur.y + dy }), 'layout');
    } else if (e.key === 'Enter' && sel && (sel.type === 'unit' || sel.type === 'connector')) set({ view: 'units' });
    else if (e.key === '+' || e.key === '=') zoomBy(1.2);
    else if (e.key === '-') zoomBy(1 / 1.2);
    else if (e.key.toLowerCase() === 'f' && !e.ctrlKey) fit();
    else if (e.key === 'Tab' && !e.ctrlKey) {
      // Tab ile unit’ler arasında dolaş
      const ix = idx(); const us = ix.units;
      if (!us.length) return;
      e.preventDefault();
      const i = sel?.type === 'unit' ? us.findIndex((u) => u.id === sel.id) : -1;
      const nx = us[(i + (e.shiftKey ? -1 : 1) + us.length) % us.length];
      select({ type: 'unit', id: nx.id }, { focus: true });
    }
  };
  const zoomBy = (f: number) => {
    const el = host.current!; const mx = el.clientWidth / 2, my = el.clientHeight / 2;
    const k = Math.min(3, Math.max(0.1, cam.k * f));
    set({ camera: { k, x: mx - ((mx - cam.x) / cam.k) * k, y: my - ((my - cam.y) / cam.k) * k } });
  };

  const subs = Object.values(p.subsystems);
  const ix = idx();
  const linkFrom = drag?.kind === 'link' ? scene.cards.flatMap((c) => c.rows.map((r) => ({ c, r }))).find((x) => x.r.connectorId === drag.from) : null;
  return (
    <div class={`schema ${drag?.kind === 'pan' ? 'panning' : ''}`} ref={host} tabIndex={0} aria-label={`Şema tuvali: ${VIEW_LABEL[s.schemaView]}. Tab ile unit’ler arasında dolaşın, ok tuşlarıyla taşıyın, Enter ile düzenleyin, F ile sığdırın.`}
      onContextMenu={onCtx as any} onWheel={onWheel as any} onPointerDown={onDown as any} onPointerMove={onMove as any} onPointerUp={onUp as any} onKeyDown={onKey as any}>
      <svg class="stage" role="img" aria-label="Sistem şeması">
        <g ref={gRef} transform={`translate(${cam.x},${cam.y}) scale(${cam.k})`} dangerouslySetInnerHTML={{ __html: svg }} />
        {drag?.kind === 'link' && linkFrom && (
          <g transform={`translate(${cam.x},${cam.y}) scale(${cam.k})`} pointer-events="none">
            <path d={`M${linkFrom.c.x + linkFrom.c.w - 22} ${linkFrom.r.y + linkFrom.r.h / 2} H${(linkFrom.c.x + linkFrom.c.w + drag.x!) / 2} V${drag.y} H${drag.x}`} fill="none" stroke="#2459D3" stroke-width={2 / cam.k} stroke-dasharray="6 4" />
          </g>
        )}
      </svg>
      <div class="canvas-top">
        <div class="seg" role="group" aria-label="Architecture görünümü">
          {(['harness', 'physical', 'general', 'comm', 'power', 'ground'] as ViewKind[]).map((v) => <button aria-pressed={s.schemaView === v} onClick={() => set({ schemaView: v })}>{VIEW_LABEL[v]}</button>)}
        </div>
        <select aria-label="Kapsam" class="sel-sm" value={s.schemaScope.harnessId ? 'h:' + s.schemaScope.harnessId : s.schemaScope.subsystemId ? 's:' + s.schemaScope.subsystemId : ''} onChange={(e) => {
          const v = (e.target as HTMLSelectElement).value;
          set({ schemaScope: v.startsWith('h:') ? { harnessId: v.slice(2) } : v.startsWith('s:') ? { subsystemId: v.slice(2) } : {}, fitRequest: S.fitRequest + 1 });
        }}>
          <option value="">Tüm proje</option>
          {subs.map((x) => <option value={'s:' + x.id}>Alt sistem: {x.name}</option>)}
          {ix.harnesses.map((h) => <option value={'h:' + h.id}>Harness: {h.code}</option>)}
        </select>
        <button class="btn sm" onClick={() => set({ preview: { kind: 'arch' } })} title="Görünümü SVG/PNG/PDF olarak dışa aktar veya dokümana kopyala">Dışa aktar</button>
        {Object.keys(p.wires).length === 0 && scene.cards.length >= 2 && <button class="btn sm primary" style="height:32px" onClick={() => set({ dialog: { kind: 'autoConnect' } })}>Otomatik bağla</button>}
        {s.connectFrom && <span class="banner info">Bağlantı: {ix.connectorPath(s.connectFrom)} → hedef connector’ı tıklayın (Esc iptal)</span>}
        {scene.unrouted.length > 0 && <span class="banner" role="alert">⚠ {scene.unrouted.length} bağlantı için rota bulunamadı: {scene.unrouted.map((u) => `${u.from} → ${u.to}`).join(', ')}. Kesik kırmızı çizgiyle gösteriliyor.</span>}
        {scene.markers.length > 0 && <span class="banner info" title={scene.markers.map((m) => `(${m.n}) ${m.text}`).join('\n')}>{scene.markers.length} etiket sığmadığı için numaralı işaretçiyle gösteriliyor; işaretçiye tıklayın.</span>}
      </div>
      {scene.cards.length === 0 && <div class="emptystate" style="position:absolute;inset:0;margin:auto;height:120px"><h2>Şema boş</h2><p>Unit ekleyip connector’lari bağladığınızda şema burada oluşur.</p></div>}
      <div class="canvas-tools" role="toolbar" aria-label="Tuval">
        <button class="btn ghost sm" onClick={() => zoomBy(1 / 1.2)} aria-label="Uzaklaştır"><Icon n="zout" /></button>
        <span class="small muted" style="align-self:center;min-width:44px;text-align:center">{Math.round(cam.k * 100)}%</span>
        <button class="btn ghost sm" onClick={() => zoomBy(1.2)} aria-label="Yakınlaştır"><Icon n="zin" /></button>
        <button class="btn ghost sm" onClick={() => fit()} title="Sığdır (F)"><Icon n="fit" /><span class="lbl">Sığdır</span></button>
        <button class="btn ghost sm" disabled={!s.sel} onClick={() => S.sel && set({ focusRequest: { id: S.sel.id, n: (S.focusRequest?.n ?? 0) + 1 } })} title="Seçilene odaklan"><Icon n="focus" /><span class="lbl">Seçilen</span></button>
        <button class="btn ghost sm" disabled={!s.prevCamera} onClick={() => s.prevCamera && set({ camera: s.prevCamera, prevCamera: S.camera })} title="Önceki konum"><Icon n="back" /><span class="lbl">Önceki</span></button>
        <button class="btn ghost sm" onClick={() => runAutoLayout()} title="Otomatik düzenle: katmanlı, connector hizalı (geri alınabilir; sabitlenen kartlar yerinde kalır)"><Icon n="layout" /><span class="lbl">Düzenle</span></button>
        <span class="small muted ms" style="align-self:center" title="Sahne hesaplama süresi">{buildMs.toFixed(0)} ms</span>
      </div>
    </div>
  );
}

function rectFor(scene: Scene, id: Id) {
  const p = S.project!;
  const card = scene.cards.find((c) => c.unitId === id || c.rows.some((r) => r.connectorId === id));
  if (card) return card;
  const pin = p.pins[id];
  if (pin) { const c = scene.cards.find((cc) => cc.rows.some((r) => r.connectorId === pin.connectorId)); if (c) return c; }
  const ix = idx();
  let wires: Id[] = [];
  if (p.wires[id]) wires = ix.traceNet(p.wires[id].netId).wires.map((w) => w.id);
  if (p.harnesses[id]) wires = ix.wiresOfHarness(id).map((w) => w.id);
  if (p.splices[id] || p.harnessEnds[id]) {
    const sp = scene.splices.find((x) => x.spliceId === id);
    if (sp) return { x: sp.x - 40, y: sp.y - 40, w: 80, h: 80 };
    const e = p.harnessEnds[id];
    if (e) { const c = scene.cards.find((cc) => cc.rows.some((r) => r.connectorId === e.connectorId)); if (c) return c; }
  }
  const pts = scene.edges.filter((e) => e.id === id || e.wireIds.some((w) => wires.includes(w))).flatMap((e) => e.points);
  if (!pts.length) return null;
  const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** Kararlı otomatik yerleşim: bağlantı sayısına göre sütunlar; sabitlenen kartlara dokunmaz. Tek adımda geri alınır. */
export function autoLayout() {
  const p = S.project!; const ix = idx();
  const deg = new Map<Id, number>();
  for (const w of Object.values(p.wires)) for (const e of [w.a, w.b]) if (e.kind === 'pin') deg.set(e.unitId, (deg.get(e.unitId) ?? 0) + 1);
  const units = [...ix.units].sort((a, b) => (deg.get(b.id) ?? 0) - (deg.get(a.id) ?? 0) || a.tag.localeCompare(b.tag));
  const hub = units[0];
  const cols = Math.max(2, Math.ceil(Math.sqrt(units.length)));
  act('Otomatik düzenle', (w) => {
    let i = 0;
    for (const u of units) {
      const cur = p.layout.units[u.id];
      if (cur?.pinned) continue;
      const col = u === hub ? Math.floor(cols / 2) : i % cols, row = u === hub ? 0 : Math.floor(i / cols) + 1;
      if (u !== hub) i++;
      const h = 60 + ix.connectors(u.id).length * 48;
      w.layout(u.id, { x: 80 + col * 400, y: 80 + row * Math.max(260, h + 120) });
    }
  }, 'layout');
  set({ fitRequest: S.fitRequest + 1 });
  toast('Otomatik düzenlendi. Geri almak için Ctrl+Z.');
}
