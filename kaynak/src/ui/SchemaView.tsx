import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { sceneToSvg } from '../drawing/sceneSvg';
import { Id, KIND_LABEL } from '../model/types';
import { natCmp } from '../model/index';
import { buildScene, Card, CARD_MIN_W, CARD_W, isStraight, moveSegment, nodeName, routeKey, Scene, SceneScope, stubPx, VIEW_LABEL, ViewKind } from '../route/schematic';
import { Pt, segmentHitsRect } from '../route/router';
import { bendScore, freeOffset, overlaps, Quality, qualityScore, reduceBends, reduceCrossings, sceneQuality } from '../route/optimize';
import { ConnectorCompat, connectorCompat } from '../rules/suggest';
import { act, Camera, countOp, idx, openMenu, redo, S, sceneRef, schemaGrid, select, set, toast, undo, useStore } from './store';
import { Icon } from './icons';
import { contextItems, layoutAct, runAutoLayout, toggleBranches, toggleConnectors, toggleOrtho, toggleSnap } from './actions';
import { straightenLines } from '../route/straighten';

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
      <h2>Büyük proje: {ix.units.length} unit, {ix.harnesses.length} kablaj</h2>
      <p>Şema bir alt sistem veya kablaj kapsamında açılır. Tam model indekslidir; arama tüm projeyi kapsar.</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;text-align:left">
        {subs.map((x) => <button class="btn" style="justify-content:space-between" onClick={() => set({ schemaScope: { subsystemId: x.id }, fitRequest: S.fitRequest + 1 })}><span>{x.name}</span><span class="small muted">{count(x.id)} unit</span></button>)}
      </div>
      {!subs.length && <p class="small">Alt sistem tanımlı değil. Kablaj seçerek kapsamı daraltın.</p>}
      <p class="small muted" style="margin-top:12px">Kablaj kapsamı: soldan bir kablaj seçip “Drawing” veya şema kapsamından kablaj seçin.</p>
      <select aria-label="Kablaj kapsamı" onChange={(e) => { const v = (e.target as HTMLSelectElement).value; if (v) set({ schemaScope: { harnessId: v }, fitRequest: S.fitRequest + 1 }); }}>
        <option value="">Kablaj seçin…</option>{ix.harnesses.slice(0, 2000).map((h) => <option value={h.id}>{h.code} — {h.name}</option>)}
      </select>
    </div></div>
  );
}

type Drag =
  | { kind: 'pan'; sx: number; sy: number; cam: Camera; moved?: boolean }
  | { kind: 'units'; sx: number; sy: number; ids: Id[]; orig: Record<Id, Pt>; moved?: boolean; shift?: boolean; unitId: Id }
  | { kind: 'link'; sx: number; sy: number; from: Id; x: number; y: number; moved?: boolean; over?: Id | null }
  | { kind: 'node'; sx: number; sy: number; nodeId: string; ox: number; oy: number; moved?: boolean }
  | { kind: 'seg'; sx: number; sy: number; edgeId: string; i: number; pts: Pt[]; horiz: boolean; preview?: Pt[]; bad?: boolean; moved?: boolean }
  | { kind: 'label'; sx: number; sy: number; edgeId: string; moved?: boolean }
  | { kind: 'box'; sx: number; sy: number; x0: number; y0: number; x1: number; y1: number; add: boolean; moved?: boolean }
  | { kind: 'resize'; sx: number; sy: number; unitId: Id; edge: string; orig: { x: number; y: number; w: number; h: number }; moved?: boolean };

/** Kart kenarı yakınında mı: l/r/t/b harflerinden oluşan kenar kodu (köşede iki harf), değilse '' */
function cardEdgeAt(c: Card, w: Pt, tol: number): string {
  if (w.x < c.x - tol || w.x > c.x + c.w + tol || w.y < c.y - tol || w.y > c.y + c.h + tol) return '';
  let e = '';
  if (Math.abs(w.y - c.y) <= tol) e += 't'; else if (Math.abs(w.y - (c.y + c.h)) <= tol) e += 'b';
  if (Math.abs(w.x - c.x) <= tol) e += 'l'; else if (Math.abs(w.x - (c.x + c.w)) <= tol) e += 'r';
  return e;
}
const EDGE_CURSOR: Record<string, string> = { l: 'ew-resize', r: 'ew-resize', t: 'ns-resize', b: 'ns-resize', tl: 'nwse-resize', br: 'nwse-resize', bl: 'nesw-resize', tr: 'nesw-resize' };

const IGNORE = '.canvas-tools,.canvas-top,.emptystate,.minimap,.legend,.multi-bar,.tip';
/** Bu süreden hızlı kurulan sahnelerde sürükleme sırasında hatlar canlı yeniden rotalanır */
const LIVE_MS = 90;

function SchemaCanvas() {
  const s = useStore();
  const p = s.project!;
  const host = useRef<HTMLDivElement>(null);
  const gRef = useRef<SVGGElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [ghost, setGhost] = useState<Record<Id, Pt> | null>(null);
  const [sizeGhost, setSizeGhost] = useState<{ unitId: Id; x: number; y: number; w: number; h?: number } | null>(null);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const [compat, setCompat] = useState<Map<Id, ConnectorCompat> | null>(null);
  const [busy, setBusy] = useState(false);
  const lastMs = useRef(0);
  const dragQ = useRef<Quality | null>(null);
  const live = useRef(false);
  const raf = useRef(0);
  const G = schemaGrid();
  const scope: SceneScope = { subsystemId: s.schemaScope.subsystemId, harnessId: s.schemaScope.harnessId };
  const layoutKey = JSON.stringify(p.layout);
  const ghostKey = (ghost ? JSON.stringify(ghost) : '') + (sizeGhost ? JSON.stringify(sizeGhost) : '');
  const t0 = performance.now();
  const scene: Scene = useMemo(() => buildScene(p, s.schemaView, scope, measure,
    sizeGhost ? { override: { units: { [sizeGhost.unitId]: { x: sizeGhost.x, y: sizeGhost.y } } }, sizes: { [sizeGhost.unitId]: { w: sizeGhost.w, h: sizeGhost.h } }, improve: false }
      : ghost ? { override: { units: ghost }, improve: false } : {}),
    [p.modelRev, layoutKey, s.schemaView, s.schemaScope.subsystemId, s.schemaScope.harnessId, ghostKey]);
  const straight = !!scene.straight;
  const buildMs = performance.now() - t0;
  if (buildMs > 1) lastMs.current = buildMs;
  sceneRef.current = scene;
  const svg = useMemo(() => sceneToSvg(scene, { inner: true }), [scene]);
  const q = useMemo(() => sceneQuality(scene), [scene]);
  const cam = s.camera;
  const multi = s.multi;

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
  useEffect(() => { (window as any).__demetReduce = runReduce; return () => { if ((window as any).__demetReduce === runReduce) (window as any).__demetReduce = undefined; }; });

  // Odak isteği (arama sonucu, iz sürme)
  useEffect(() => {
    const fr = s.focusRequest; if (!fr) return;
    const r = rectFor(scene, fr.id);
    if (r) fit({ x: r.x - 120, y: r.y - 120, w: r.w + 240, h: r.h + 240 });
  }, [s.focusRequest?.n]);

  // Seçim ve iz vurgusu: DOM sınıflarıyla, sahne yeniden çizilmez
  useEffect(() => {
    const g = gRef.current; if (!g) return;
    g.querySelectorAll('.sel,.hl,.src,.msel').forEach((el) => el.classList.remove('sel', 'hl', 'src', 'msel'));
    const stage = g.ownerSVGElement!;
    stage.classList.remove('tracing');
    for (const id of multi) g.querySelector(`[data-unit="${id}"]`)?.classList.add('msel');
    const sel = s.sel;
    if (s.connectFrom) g.querySelector(`[data-conn="${s.connectFrom}"]`)?.classList.add('src');
    if (!sel) return;
    const ix = idx();
    const mark = (qq: string) => g.querySelectorAll(qq).forEach((el) => el.classList.add('hl'));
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
  }, [s.sel, svg, s.connectFrom, multi]);

  // Açılır listede / Inspector satırında üzerinde durulan nesne: şemada geçici vurgu (seçim değişmez)
  useEffect(() => {
    const g = gRef.current; if (!g) return;
    g.querySelectorAll('.peek').forEach((el) => el.classList.remove('peek'));
    const stage = g.ownerSVGElement!;
    stage.classList.remove('peeking');
    const pk = s.peek; if (!pk) return;
    const ix = idx();
    const add = (q: string) => g.querySelectorAll(q).forEach((el) => el.classList.add('peek'));
    const conn = (cId: Id) => { add(`[data-conn="${cId}"]`); if (scene.compact || !g.querySelector(`[data-conn="${cId}"]`)) add(`[data-unit="${p.connectors[cId]?.unitId}"]`); };
    let wires: Id[] = [];
    if (pk.type === 'unit') add(`[data-unit="${pk.id}"]`);
    if (pk.type === 'connector') conn(pk.id);
    if (pk.type === 'pin') { const pin = p.pins[pk.id]; if (pin) conn(pin.connectorId); wires = ix.wiresOfPin(pk.id).map((w) => w.id); }
    if (pk.type === 'wire') { const w = p.wires[pk.id]; if (w) { wires = [w.id]; for (const e of [w.a, w.b]) if (e.kind === 'pin') conn(e.connectorId); } }
    if (pk.type === 'net') wires = ix.traceNet(pk.id).wires.map((w) => w.id);
    if (pk.type === 'harness') { wires = ix.wiresOfHarness(pk.id).map((w) => w.id); add(`[data-hub="${pk.id}"]`); }
    if (pk.type === 'branch') { const e = p.harnessEnds[pk.id]; if (e) { conn(e.connectorId); wires = ix.wiresOfHarness(e.harnessId).filter((w) => [w.a, w.b].some((x) => x.kind === 'pin' && x.connectorId === e.connectorId)).map((w) => w.id); } }
    if (pk.type === 'splice') add(`[data-splice="${pk.id}"]`);
    if (wires.length) {
      const ws = new Set(wires);
      let any = false;
      for (const e of scene.edges) if (e.wireIds.some((id) => ws.has(id))) { add(`[data-edge="${CSS.escape(e.id)}"]`); any = true; }
      stage.classList.toggle('peeking', any);
    }
  }, [s.peek, svg]);

  // Hover: üzerine gelinen hattın tüm neti vurgulanır
  useEffect(() => {
    const g = gRef.current; if (!g) return;
    g.querySelectorAll('.hov').forEach((el) => el.classList.remove('hov'));
    const stage = g.ownerSVGElement!;
    stage.classList.toggle('hovering', !!hover);
    if (!hover) return;
    for (const id of netEdges(scene, hover.id)) g.querySelectorAll(`[data-edge="${CSS.escape(id)}"]`).forEach((el) => el.classList.add('hov'));
  }, [hover?.id, svg]);

  // Lejant odağı: seçilen tür / harness öne çıkar, diğerleri soluklaşır
  useEffect(() => {
    const g = gRef.current; if (!g) return;
    g.querySelectorAll('.focus').forEach((el) => el.classList.remove('focus'));
    const stage = g.ownerSVGElement!;
    const fk = s.focusKind;
    const any = !!fk && scene.edges.some((e) => legendKeyOf(scene, e) === fk);
    stage.classList.toggle('focusing', any);
    if (!any) return;
    for (const e of scene.edges) if (legendKeyOf(scene, e) === fk) g.querySelectorAll(`[data-edge="${CSS.escape(e.id)}"]`).forEach((el) => el.classList.add('focus'));
  }, [s.focusKind, svg]);

  // Bağlama sürüklemesi: hedef connector'lar uyumluluğa göre renklenir
  useEffect(() => {
    const g = gRef.current; if (!g) return;
    g.querySelectorAll('.cmp-ok,.cmp-warn,.cmp-bad,.cmp-none').forEach((el) => el.classList.remove('cmp-ok', 'cmp-warn', 'cmp-bad', 'cmp-none'));
    if (!compat) return;
    for (const [cid, c] of compat) g.querySelector(`[data-conn="${cid}"]`)?.classList.add(c.verdict === 'ok' ? 'cmp-ok' : c.verdict === 'review' ? 'cmp-warn' : c.verdict === 'block' ? 'cmp-bad' : 'cmp-none');
  }, [compat, svg]);

  const toWorld = (cx: number, cy: number) => { const r = host.current!.getBoundingClientRect(); return { x: (cx - r.left - cam.x) / cam.k, y: (cy - r.top - cam.y) / cam.k }; };
  const snapG = (v: number) => Math.round(v / G) * G;
  const cardOf = (id: Id) => scene.cards.find((c) => c.unitId === id);

  const onWheel = (e: WheelEvent) => {
    if ((e.target as Element).closest(IGNORE)) return;
    e.preventDefault();
    const r = host.current!.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const k = Math.min(3, Math.max(0.1, cam.k * Math.exp(-e.deltaY * 0.0015)));
    set({ camera: { k, x: mx - ((mx - cam.x) / cam.k) * k, y: my - ((my - cam.y) / cam.k) * k } });
  };

  const compatFor = (from: Id) => {
    const ids = scene.cards.flatMap((c) => c.rows.map((r) => r.connectorId)).filter((c) => c !== from);
    const m = new Map<Id, ConnectorCompat>();
    const t = performance.now();
    for (const c of ids) { if (performance.now() - t > 250) break; m.set(c, connectorCompat(p, from, c)); }
    return m;
  };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    const t = e.target as Element;
    if (t.closest(IGNORE)) return;
    setHover(null);
    const handle = t.closest('[data-handle]');
    const unitEl = t.closest('[data-unit]');
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const w = toWorld(e.clientX, e.clientY);
    if (handle && e.button === 0) {
      const from = handle.getAttribute('data-handle')!;
      const cm = compatFor(from);
      setCompat(cm);
      // kaynakta boş pin yoksa sürüklemeye başlarken söyle
      const first = [...cm.values()][0];
      if (first && [...cm.values()].every((c) => c.verdict === 'block' && c.text === first.text)) toast(first.text, 'warn');
      setDrag({ kind: 'link', sx: e.clientX, sy: e.clientY, from, x: w.x, y: w.y });
      return;
    }
    if (e.button !== 0) { setDrag({ kind: 'pan', sx: e.clientX, sy: e.clientY, cam: { ...cam } }); return; }
    // Shift/Ctrl + sürükleme boş alanda ya da hat üzerinde: kutu seçimi
    if ((e.shiftKey || e.ctrlKey || e.metaKey) && !unitEl) { setDrag({ kind: 'box', sx: e.clientX, sy: e.clientY, x0: w.x, y0: w.y, x1: w.x, y1: w.y, add: true }); return; }
    // kart kenarı: tutup sürükleyerek yeniden boyutlandır
    {
      const tol = 6 / cam.k;
      const hit = [...scene.cards].reverse().map((c) => ({ c, edge: cardEdgeAt(c, w, tol) })).find((x) => x.edge);
      if (hit && !handle) {
        setDrag({ kind: 'resize', sx: e.clientX, sy: e.clientY, unitId: hit.c.unitId, edge: hit.edge, orig: { x: hit.c.x, y: hit.c.y, w: hit.c.w, h: hit.c.h } });
        return;
      }
    }
    const nodeEl = t.closest('[data-node]');
    if (nodeEl) {
      const nid = nodeEl.getAttribute('data-node')!;
      const sp = scene.splices.find((x) => x.spliceId === nid);
      setDrag({ kind: 'node', sx: e.clientX, sy: e.clientY, nodeId: nid, ox: sp?.x ?? 0, oy: sp?.y ?? 0 });
      return;
    }
    const labelEl = t.closest('g.label');
    if (labelEl) { setDrag({ kind: 'label', sx: e.clientX, sy: e.clientY, edgeId: labelEl.getAttribute('data-edge')! }); return; }
    const edgeEl = t.closest('g.edge');
    if (edgeEl) {
      const id = edgeEl.getAttribute('data-edge')!;
      const ed = scene.edges.find((x) => x.id === id);
      if (ed && ed.ok && ed.points.length >= 2 && !straight) {
        const i = nearestSegment(ed.points, w);
        const horiz = ed.points[i].y === ed.points[i + 1].y;
        setDrag({ kind: 'seg', sx: e.clientX, sy: e.clientY, edgeId: id, i, pts: ed.points, horiz });
        return;
      }
    }
    if (unitEl) {
      const id = unitEl.getAttribute('data-unit')!;
      const ids = multi.includes(id) ? [...multi] : [id];
      const orig: Record<Id, Pt> = {};
      for (const u of ids) { const c = cardOf(u); orig[u] = c ? { x: c.x, y: c.y } : { x: p.layout.units[u]?.x ?? 0, y: p.layout.units[u]?.y ?? 0 }; }
      live.current = lastMs.current < LIVE_MS;
      dragQ.current = q;
      setDrag({ kind: 'units', sx: e.clientX, sy: e.clientY, ids, orig, shift: e.shiftKey, unitId: id });
      return;
    }
    setDrag({ kind: 'pan', sx: e.clientX, sy: e.clientY, cam: { ...cam } });
  };

  const unitTargets = (d: Extract<Drag, { kind: 'units' }>, e: PointerEvent) => {
    const dx = (e.clientX - d.sx) / cam.k, dy = (e.clientY - d.sy) / cam.k;
    const out: Record<Id, Pt> = {};
    for (const u of d.ids) out[u] = { x: snapG(d.orig[u].x + dx), y: snapG(d.orig[u].y + dy) };
    return out;
  };

  const onMove = (e: PointerEvent) => {
    if (!drag) {
      // kart kenarında yeniden boyutlandırma imleci
      const wpt = toWorld(e.clientX, e.clientY);
      const tol = 6 / cam.k;
      const edgeHit = (e.target as Element).closest?.(IGNORE) ? '' : scene.cards.map((c) => cardEdgeAt(c, wpt, tol)).find(Boolean) ?? '';
      if (host.current) host.current.style.cursor = edgeHit ? EDGE_CURSOR[edgeHit] : '';
      // hover ipucu (sürükleme yokken)
      const t = e.target as Element;
      const ed = t.closest?.('[data-edge]')?.getAttribute('data-edge');
      if (!ed) { if (hover) setHover(null); return; }
      const r = host.current!.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      if (!hover || hover.id !== ed || Math.abs(hover.x - x) + Math.abs(hover.y - y) > 12) setHover({ id: ed, x, y });
      return;
    }
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    const moved = drag.moved || Math.abs(dx) + Math.abs(dy) > 4;
    if (drag.kind === 'pan') { set({ camera: { ...drag.cam, x: drag.cam.x + dx, y: drag.cam.y + dy } }); if (moved !== drag.moved) setDrag({ ...drag, moved }); return; }
    if (!moved) return;
    if (drag.kind === 'resize') {
      const r = resizeRect(drag, e);
      cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(() => setSizeGhost({ unitId: drag.unitId, ...r }));
      if (!drag.moved) setDrag({ ...drag, moved });
      return;
    }
    if (drag.kind === 'node') {
      const g = gRef.current!.querySelector(`[data-node="${CSS.escape(drag.nodeId)}"]`) as SVGGElement;
      g?.setAttribute('transform', `translate(${dx / cam.k},${dy / cam.k})`);
      gRef.current!.querySelectorAll('g.edge,g.label').forEach((el) => (el as SVGElement).style.opacity = '0.25');
    } else if (drag.kind === 'units') {
      const tgt = unitTargets(drag, e);
      if (live.current) {
        // canlı önizleme: hatlar sürükleme sırasında yeniden rotalanır (model değişmez)
        cancelAnimationFrame(raf.current);
        raf.current = requestAnimationFrame(() => setGhost(tgt));
      } else {
        for (const u of drag.ids) {
          const g = gRef.current!.querySelector(`[data-unit="${u}"]`) as SVGGElement;
          g?.setAttribute('transform', `translate(${tgt[u].x - drag.orig[u].x},${tgt[u].y - drag.orig[u].y})`);
        }
        gRef.current!.querySelectorAll('g.edge,g.label').forEach((el) => (el as SVGElement).style.opacity = '0.25');
      }
    } else if (drag.kind === 'label') {
      const el = gRef.current!.querySelector(`g.label[data-edge="${CSS.escape(drag.edgeId)}"]`) as SVGGElement;
      el?.setAttribute('transform', `translate(${snapG(dx / cam.k)},${snapG(dy / cam.k)})`);
    } else if (drag.kind === 'seg') {
      const w = toWorld(e.clientX, e.clientY);
      const v = snapG(drag.horiz ? w.y : w.x);
      const preview = moveSegment(drag.pts, drag.i, v, stubPx(G));
      const bad = routeBlocked(scene, preview);
      setDrag({ ...drag, preview, bad, moved });
      return;
    } else if (drag.kind === 'link') {
      const w = toWorld(e.clientX, e.clientY);
      const over = (document.elementFromPoint(e.clientX, e.clientY) as Element | null)?.closest('[data-conn]')?.getAttribute('data-conn') ?? null;
      setDrag({ ...drag, x: w.x, y: w.y, moved, over });
      return;
    } else if (drag.kind === 'box') {
      const w = toWorld(e.clientX, e.clientY);
      setDrag({ ...drag, x1: w.x, y1: w.y, moved });
      return;
    }
    if (moved !== drag.moved) setDrag({ ...drag, moved });
  };

  /** Yeniden boyutlandırmada yeni kart dikdörtgeni (ızgaraya oturur; en küçük genişlik CARD_MIN_W) */
  const resizeRect = (d: Extract<Drag, { kind: 'resize' }>, e: PointerEvent) => {
    const dx = (e.clientX - d.sx) / cam.k, dy = (e.clientY - d.sy) / cam.k;
    let { x, y, w, h } = d.orig;
    let hh: number | undefined;
    if (d.edge.includes('r')) w = Math.max(CARD_MIN_W, snapG(d.orig.w + dx));
    if (d.edge.includes('l')) { const nx = Math.min(snapG(d.orig.x + dx), d.orig.x + d.orig.w - CARD_MIN_W); w = d.orig.x + d.orig.w - nx; x = nx; }
    if (d.edge.includes('b')) hh = Math.max(24, snapG(d.orig.h + dy));
    if (d.edge.includes('t')) { const ny = Math.min(snapG(d.orig.y + dy), d.orig.y + d.orig.h - 24); hh = d.orig.y + d.orig.h - ny; y = ny; }
    return { x, y, w, h: hh ?? (p.layout.units[d.unitId]?.h !== undefined ? h : undefined) };
  };

  const resetDom = () => {
    gRef.current?.querySelectorAll('g.edge,g.label').forEach((el) => (el as SVGElement).style.opacity = '');
    gRef.current?.querySelectorAll('[transform]').forEach((el) => el.removeAttribute('transform'));
  };

  const onUp = (e: PointerEvent) => {
    const d = drag; setDrag(null);
    cancelAnimationFrame(raf.current);
    if (!d) return;
    const t = (document.elementFromPoint(e.clientX, e.clientY) ?? e.target) as Element;
    if (d.kind === 'link') setCompat(null);
    if (d.kind === 'resize') {
      setSizeGhost(null);
      if (!d.moved) { clickAt(t, e); return; }
      const r = resizeRect(d, e);
      countOp('drag', 'kart boyutu');
      const cur = p.layout.units[d.unitId] ?? { x: d.orig.x, y: d.orig.y };
      layoutAct('Kart boyutu', (w) => w.layout(d.unitId, { ...cur, x: r.x, y: r.y, w: r.w === CARD_W ? undefined : r.w, h: r.h }),
        'Kart yeniden boyutlandırıldı. Kart içeriğinden kısa olamaz. Sağ tık → Kart boyu ve portlar varsayılan ile eski boyuta döner; Ctrl+Z da geri alır.');
      return;
    }
    if (d.kind === 'node') {
      resetDom();
      if (d.moved) {
        countOp('drag', 'düğüm taşı');
        const dx = (e.clientX - d.sx) / cam.k, dy = (e.clientY - d.sy) / cam.k;
        layoutAct(d.nodeId.startsWith('hub:') ? 'Kablaj konumu' : 'Splice konumu', (w) => w.node(d.nodeId, { x: snapG(d.ox + dx), y: snapG(d.oy + dy) }));
        return;
      }
      clickAt(t, e);
      return;
    }
    if (d.kind === 'units') {
      if (d.moved) {
        countOp('drag', 'unit taşı');
        const tgt = unitTargets(d, e);
        setGhost(null); resetDom();
        moveUnits(tgt, d.ids.length > 1 ? `${d.ids.length} unit taşı` : 'Unit’i taşı');
        return;
      }
      setGhost(null);
      if (d.shift && !t.closest('[data-conn]')) { set({ multi: multi.includes(d.unitId) ? multi.filter((x) => x !== d.unitId) : [...new Set([...multi, ...(S.sel?.type === 'unit' && !multi.length ? [S.sel.id] : []), d.unitId])] }); return; }
      clickAt(t, e);
      return;
    }
    if (d.kind === 'label') {
      resetDom();
      if (d.moved) {
        const rk = routeKey(S.schemaView, d.edgeId);
        const cur = p.layout.labels?.[rk] ?? { dx: 0, dy: 0 };
        const nx = { dx: cur.dx + snapG((e.clientX - d.sx) / cam.k), dy: cur.dy + snapG((e.clientY - d.sy) / cam.k) };
        layoutAct('Etiket taşı', (w) => w.view('labels', rk, nx.dx || nx.dy ? nx : undefined), 'Etiket taşındı. Sağ tık → Etiketi yerine koy ile geri gelir; Ctrl+Z da geri alır.');
        return;
      }
      clickAt(t, e);
      return;
    }
    if (d.kind === 'seg') {
      if (d.moved && d.preview) {
        if (d.bad) { toast('Hat bir kartın içinden geçemez; güzergâh değiştirilmedi.', 'warn'); return; }
        countOp('drag', 'hat taşı');
        const pts = d.preview;
        layoutAct('Hat güzergâhı', (w) => w.view('routes', routeKey(S.schemaView, d.edgeId), pts), 'Hat güzergâhı elle verildi. Sağ tık → Güzergâhı otomatiğe döndür ile eski haline döner.');
        return;
      }
      clickAt(t, e);
      return;
    }
    if (d.kind === 'link') {
      const target = t.closest('[data-conn]')?.getAttribute('data-conn');
      if (target && target !== d.from) tryConnect(d.from, target);
      else if (!d.moved) { select({ type: 'connector', id: d.from }); }
      return;
    }
    if (d.kind === 'box') {
      const r = { x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), w: Math.abs(d.x1 - d.x0), h: Math.abs(d.y1 - d.y0) };
      if (!d.moved) { clickAt(t, e); return; }
      const hit = scene.cards.filter((c) => c.x < r.x + r.w && r.x < c.x + c.w && c.y < r.y + r.h && r.y < c.y + c.h).map((c) => c.unitId);
      const next = [...new Set([...(d.add ? multi : []), ...hit])];
      set({ multi: next });
      if (next.length) toast(`${next.length} unit seçili. Birini sürükleyince hepsi taşınır; üstteki çubuktan hizalayın.`);
      return;
    }
    if (d.kind === 'pan' && Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) < 4) clickAt(t, e);
  };

  /** Unit'leri taşı: başka kartla çakışırsa grup birlikte en yakın boş yere kayar. */
  const moveUnits = (tgt: Record<Id, Pt>, label: string) => {
    const ids = Object.keys(tgt);
    const moving = ids.map((u) => { const c = cardOf(u); return { x: tgt[u].x, y: tgt[u].y, w: c?.w ?? CARD_W, h: c?.h ?? 120 }; });
    const others = scene.cards.filter((c) => !tgt[c.unitId]).map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h }));
    const off = freeOffset(moving, others, G, 16);
    const bumped = off.x !== 0 || off.y !== 0;
    layoutAct(label, (w) => { for (const u of ids) { const cur = p.layout.units[u] ?? { x: 0, y: 0 }; w.layout(u, { ...cur, x: tgt[u].x + off.x, y: tgt[u].y + off.y }); } },
      bumped ? 'Kart başka bir kartın üzerine geliyordu; en yakın boş yere yerleştirildi. Geri almak için Ctrl+Z.' : undefined);
  };

  /** Bağlantı girişimi: kurulabilir pin çifti yoksa eşleme açılmaz, gerekçe gösterilir. */
  const tryConnect = (from: Id, to: Id) => {
    const c = connectorCompat(p, from, to);
    if (c.verdict === 'block') { toast('Engel: ' + c.text, 'err'); return; }
    countOp('drag', 'bağla');
    set({ connectFrom: null, dialog: { kind: 'mapping', left: from, right: to } });
  };

  const clickAt = (t: Element, e: PointerEvent) => {
    const conn = t.closest('[data-conn]')?.getAttribute('data-conn');
    const edge = t.closest('[data-edge]')?.getAttribute('data-edge');
    const splice = t.closest('[data-splice]')?.getAttribute('data-splice');
    const hub = t.closest('[data-hub]')?.getAttribute('data-hub');
    const unit = t.closest('[data-unit]')?.getAttribute('data-unit');
    if (conn && (S.connectFrom || (e.shiftKey && S.sel?.type === 'connector'))) {
      const from = S.connectFrom ?? S.sel!.id;
      if (from !== conn) { tryConnect(from, conn); return; }
    }
    if (multi.length && !e.shiftKey) set({ multi: [] });
    if (conn) select({ type: 'connector', id: conn });
    else if (edge) {
      const ed = scene.edges.find((x) => x.id === edge);
      // kablaj haritasında hat bir kablajı temsil eder: kablaj açılır
      if (ed && scene.view === 'harness' && ed.harnessId) select({ type: 'harness', id: ed.harnessId });
      else if (ed && ed.wireIds.length === 1) select({ type: 'wire', id: ed.wireIds[0] }); else select({ type: 'edge', id: edge });
    } else if (hub) { if (e.detail >= 2) set({ view: 'harness' }); select({ type: 'harness', id: hub }); }
    else if (splice) select({ type: 'splice', id: splice });
    else if (unit) select({ type: 'unit', id: unit });
    else select(null);
  };

  // Sağ tık: hedefe göre işlemler
  const onCtx = (e: MouseEvent) => {
    const t = e.target as Element;
    if (t.closest(IGNORE)) return;
    e.preventDefault();
    const conn = t.closest('[data-conn]')?.getAttribute('data-conn') ?? undefined;
    const node = t.closest('[data-node]')?.getAttribute('data-node') ?? undefined;
    const edge = t.closest('[data-edge]')?.getAttribute('data-edge') ?? undefined;
    const unit = t.closest('[data-unit]')?.getAttribute('data-unit') ?? undefined;
    const target = conn ? { conn } : node ? { node } : edge ? { edge } : unit ? { unit } : { pt: (() => { const w = toWorld(e.clientX, e.clientY); return { x: snapG(w.x), y: snapG(w.y) }; })() };
    if (conn) select({ type: 'connector', id: conn }); else if (unit && !edge && !node) select({ type: 'unit', id: unit });
    openMenu({ x: e.clientX, y: e.clientY }, contextItems(target), 230);
  };

  // Klavye: seçili unit(ler)i ok tuşlarıyla taşı; Enter ile unit düzenleyici
  const onKey = (e: KeyboardEvent) => {
    const sel = S.sel;
    const ids = multi.length ? multi : sel?.type === 'unit' ? [sel.id] : [];
    if (ids.length && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const st = e.shiftKey ? G * 5 : G;
      const dx = e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0, dy = e.key === 'ArrowUp' ? -st : e.key === 'ArrowDown' ? st : 0;
      const tgt: Record<Id, Pt> = {};
      for (const u of ids) { const c = cardOf(u); if (c) tgt[u] = { x: c.x + dx, y: c.y + dy }; }
      const moving = ids.map((u) => ({ ...tgt[u], w: cardOf(u)?.w ?? CARD_W, h: cardOf(u)?.h ?? 120 }));
      const others = scene.cards.filter((c) => !tgt[c.unitId]);
      if (moving.some((m) => others.some((o) => overlaps(m, o, 8)))) { toast('Bu yönde başka bir kart var; taşınmadı.', 'warn'); return; }
      act(ids.length > 1 ? `${ids.length} unit taşı` : 'Unit’i taşı', (w) => { for (const u of ids) w.layout(u, { ...(p.layout.units[u] ?? { x: 0, y: 0 }), ...tgt[u] }); }, 'layout');
    } else if (e.key === 'Enter' && sel && (sel.type === 'unit' || sel.type === 'connector')) set({ view: 'units' });
    else if (e.key === '+' || e.key === '=') zoomBy(1.2);
    else if (e.key === '-') zoomBy(1 / 1.2);
    else if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey) fit();
    else if (e.key.toLowerCase() === 'g' && !e.ctrlKey && !e.metaKey) toggleSnap();
    else if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); set({ multi: scene.cards.map((c) => c.unitId) }); }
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

  /** Çoklu seçim: hizala / eşit aralıkla dağıt; çakışan kart en yakın boş yere kayar. */
  const arrange = (mode: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom' | 'hdist' | 'vdist') => {
    const cs = multi.map(cardOf).filter(Boolean) as Card[];
    if (cs.length < 2) return;
    const minX = Math.min(...cs.map((c) => c.x)), maxX = Math.max(...cs.map((c) => c.x + c.w));
    const minY = Math.min(...cs.map((c) => c.y)), maxY = Math.max(...cs.map((c) => c.y + c.h));
    const tgt: Record<Id, Pt> = {};
    for (const c of cs) {
      let x = c.x, y = c.y;
      if (mode === 'left') x = minX; if (mode === 'right') x = maxX - c.w; if (mode === 'hcenter') x = (minX + maxX) / 2 - c.w / 2;
      if (mode === 'top') y = minY; if (mode === 'bottom') y = maxY - c.h; if (mode === 'vcenter') y = (minY + maxY) / 2 - c.h / 2;
      tgt[c.unitId] = { x, y };
    }
    if (mode === 'hdist' || mode === 'vdist') {
      const h = mode === 'hdist';
      const sorted = [...cs].sort((a, b) => (h ? a.x - b.x : a.y - b.y));
      const span = h ? maxX - minX : maxY - minY;
      const sum = sorted.reduce((n, c) => n + (h ? c.w : c.h), 0);
      const gap = Math.max(32, (span - sum) / (sorted.length - 1));
      let acc = h ? minX : minY;
      for (const c of sorted) { tgt[c.unitId] = h ? { x: acc, y: c.y } : { x: c.x, y: acc }; acc += (h ? c.w : c.h) + gap; }
    }
    // ızgara ve çakışma: sırayla yerleştir, çakışan kart kendi başına en yakın boş yere kayar
    const placed = scene.cards.filter((c) => !tgt[c.unitId]).map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h }));
    let bumped = 0;
    for (const c of cs) {
      const r = { x: snapG(tgt[c.unitId].x), y: snapG(tgt[c.unitId].y), w: c.w, h: c.h };
      const off = freeOffset([r], placed, G, 16);
      if (off.x || off.y) bumped++;
      r.x += off.x; r.y += off.y;
      tgt[c.unitId] = { x: r.x, y: r.y };
      placed.push(r);
    }
    const names: Record<string, string> = { left: 'Sola hizala', hcenter: 'Yatay ortala', right: 'Sağa hizala', top: 'Üste hizala', vcenter: 'Dikey ortala', bottom: 'Alta hizala', hdist: 'Yatay dağıt', vdist: 'Dikey dağıt' };
    layoutAct(names[mode], (w) => { for (const [u, v] of Object.entries(tgt)) w.layout(u, { ...(p.layout.units[u] ?? { x: 0, y: 0 }), ...v }); },
      bumped ? `${names[mode]}: ${bumped} kart çakışmamak için en yakın boş yere kaydırıldı. Geri almak için Ctrl+Z.` : undefined);
  };

  function runReduce() {
    if (busy) return;
    setBusy(true);
    toast('Daha az kesişimli yerleşim aranıyor…');
    setTimeout(() => {
      try {
        const r = reduceCrossings(p, S.schemaView, scope, {}, 1200);
        if (!Object.keys(r.positions).length || qualityScore(r.after) >= qualityScore(r.before)) { toast(`Daha iyi bir yerleşim bulunamadı (kesişim ${r.before.crossings}, dönüş ${r.before.bends}). Sabitlenen kartlar yerinde kalır.`, 'warn'); return; }
        layoutAct('Kesişimleri azalt', (w) => { for (const [u, v] of Object.entries(r.positions)) w.layout(u, { ...(p.layout.units[u] ?? { x: 0, y: 0 }), ...v }); },
          `Kesişim ${r.before.crossings} → ${r.after.crossings}, dönüş ${r.before.bends} → ${r.after.bends}. Geri almak için Ctrl+Z.`);
      } finally { setBusy(false); }
    }, 30);
  }

  /** Hatları düzle (düz çizim): karşılıklı connector'ları aynı yüksekliğe getirir; tek adımda geri alınır */
  function runStraight() {
    if (busy) return;
    setBusy(true);
    toast('Hatları düz ve karşı karşıya getiren yerleşim aranıyor…');
    setTimeout(() => {
      try {
        const v = S.schemaView;
        const r = straightenLines(p, v, scope);
        const nPos = Object.keys(r.positions).length;
        if (!r.improved) { toast(`Daha düz bir yerleşim bulunamadı (yatay hat ${r.levelBefore}/${r.total}, kart içinden geçen ${r.before.through}). Sabitlenen kartlar yerinde kalır.`, 'warn'); return; }
        layoutAct('Hatları düzle', (w) => {
          for (const [u, q] of Object.entries(r.positions)) w.layout(u, { ...(p.layout.units[u] ?? { x: 0, y: 0 }), ...q });
          for (const [k, q] of Object.entries(r.rowGap)) w.view('rowGap', k, q);
          for (const [k, q] of Object.entries(r.portOff)) w.view('portOff', k, q);
          for (const [id, q] of Object.entries(r.nodes)) w.node(id, q);
        }, `Yatay hat ${r.levelBefore} → ${r.levelAfter} / ${r.total}, kart içinden geçen ${r.before.through} → ${r.after.through}, kesişim ${r.before.crossings} → ${r.after.crossings}. ${nPos} kart taşındı. Geri almak için Ctrl+Z.`);
        set({ fitRequest: S.fitRequest + 1 });
      } finally { setBusy(false); }
    }, 30);
  }

  /** Dönüşleri azalt: kartları hizala, kartı uzat, bağlantı noktalarını kaydır; tek adımda geri alınır */
  function runBends() {
    if (busy) return;
    setBusy(true);
    toast('Daha düz hatlar için yerleşim aranıyor…');
    setTimeout(() => {
      try {
        const v = S.schemaView;
        const r = reduceBends(p, v, scope, {}, 2500);
        const nPos = Object.keys(r.positions).length, nGap = Object.keys(r.rowGap).length, nOff = Object.keys(r.portOff).length;
        const flagChange = r.alignSplices !== !!p.layout.flags?.alignSplices;
        if (!r.improved || bendScore(r.after) >= bendScore(r.before) || (!nPos && !nGap && !nOff && !flagChange)) { toast(`Daha az dönüşlü bir yerleşim bulunamadı (dönüş ${r.before.bends}, kesişim ${r.before.crossings}). Sabitlenen kartlar yerinde kalır.`, 'warn'); return; }
        layoutAct('Dönüşleri azalt', (w) => {
          for (const [u, q] of Object.entries(r.positions)) w.layout(u, { ...(p.layout.units[u] ?? { x: 0, y: 0 }), ...q });
          for (const [k, q] of Object.entries(r.rowGap)) w.view('rowGap', k, q);
          for (const [k, q] of Object.entries(r.portOff)) w.view('portOff', k, q);
          if (flagChange) w.view('flags', 'alignSplices', r.alignSplices || undefined);
        }, `Dönüş ${r.before.bends} → ${r.after.bends}, düz hat ${r.straightBefore} → ${r.straightAfter}, kesişim ${r.before.crossings} → ${r.after.crossings}. ${nPos} kart taşındı${nGap ? `, ${nGap} connector satırı uzatıldı` : ''}. Geri almak için Ctrl+Z.`);
      } finally { setBusy(false); }
    }, 30);
  }

  const subs = Object.values(p.subsystems);
  const ix = idx();
  const linkFrom = drag?.kind === 'link' ? scene.cards.flatMap((c) => c.rows.map((r) => ({ c, r }))).find((x) => x.r.connectorId === drag.from) : null;
  const linkOver = drag?.kind === 'link' && drag.over && drag.over !== drag.from ? compat?.get(drag.over) ?? connectorCompat(p, drag.from, drag.over) : null;
  const snapOn = !!p.layout.flags?.snap;
  const hideConn = !!p.layout.flags?.hideConnectors, hideBr = !!p.layout.flags?.hideBranches;
  const hist = s.history;
  const W = host.current?.clientWidth ?? 800, H = host.current?.clientHeight ?? 600;
  const vw = { x: -cam.x / cam.k, y: -cam.y / cam.k, w: W / cam.k, h: H / cam.k };
  const dq = dragQ.current && drag?.kind === 'units' && drag.moved && live.current ? dragQ.current : null;
  return (
    <div class={`schema ${drag?.kind === 'pan' ? 'panning' : ''} ${snapOn ? 'snap' : ''}`} ref={host} tabIndex={0} aria-label={`Şema tuvali: ${VIEW_LABEL[s.schemaView]}. Tab ile unit’ler arasında dolaşın, ok tuşlarıyla taşıyın, Enter ile düzenleyin, F ile sığdırın, G ile Snap.`}
      onContextMenu={onCtx as any} onWheel={onWheel as any} onPointerDown={onDown as any} onPointerMove={onMove as any} onPointerUp={onUp as any} onPointerLeave={() => !drag && setHover(null)} onKeyDown={onKey as any}>
      <svg class="stage" role="img" aria-label="Sistem şeması">
        {snapOn && <defs>
          <pattern id="sgrid" width={16} height={16} patternUnits="userSpaceOnUse"><path d="M16 0H0V16" fill="none" stroke="var(--border)" stroke-width={Math.min(1, 1 / cam.k)} /></pattern>
          <pattern id="sgrid5" width={80} height={80} patternUnits="userSpaceOnUse"><path d="M80 0H0V80" fill="none" stroke="var(--border-strong)" stroke-width={Math.min(1.2, 1.2 / cam.k)} /></pattern>
        </defs>}
        {snapOn && <g transform={`translate(${cam.x},${cam.y}) scale(${cam.k})`} pointer-events="none">
          {cam.k >= 0.45 && <rect x={vw.x} y={vw.y} width={vw.w} height={vw.h} fill="url(#sgrid)" />}
          <rect x={vw.x} y={vw.y} width={vw.w} height={vw.h} fill="url(#sgrid5)" />
        </g>}
        <g ref={gRef} transform={`translate(${cam.x},${cam.y}) scale(${cam.k})`} dangerouslySetInnerHTML={{ __html: svg }} />
        <g transform={`translate(${cam.x},${cam.y}) scale(${cam.k})`} pointer-events="none">
          {drag?.kind === 'link' && linkFrom && (
            <path d={`M${linkFrom.c.x + linkFrom.c.w - 22} ${linkFrom.r.y + linkFrom.r.h / 2} H${(linkFrom.c.x + linkFrom.c.w + drag.x) / 2} V${drag.y} H${drag.x}`} fill="none" stroke={linkOver?.verdict === 'block' ? 'var(--err)' : 'var(--primary)'} stroke-width={2 / cam.k} />
          )}
          {drag?.kind === 'seg' && drag.preview && <polyline points={drag.preview.map((pt) => `${pt.x},${pt.y}`).join(' ')} fill="none" stroke={drag.bad ? 'var(--err)' : 'var(--primary)'} stroke-width={3 / cam.k + 1} />}
          {drag?.kind === 'box' && drag.moved && <rect class="marquee" x={Math.min(drag.x0, drag.x1)} y={Math.min(drag.y0, drag.y1)} width={Math.abs(drag.x1 - drag.x0)} height={Math.abs(drag.y1 - drag.y0)} stroke-width={1 / cam.k} />}
        </g>
      </svg>
      <div class="canvas-top">
        <div class="seg" role="group" aria-label="Architecture görünümü">
          {(['harness', 'physical', 'general', 'comm', 'power', 'ground'] as ViewKind[]).map((v) => <button aria-pressed={s.schemaView === v} onClick={() => set({ schemaView: v, focusKind: null })}>{VIEW_LABEL[v]}</button>)}
        </div>
        <select aria-label="Kapsam" class="sel-sm" value={s.schemaScope.harnessId ? 'h:' + s.schemaScope.harnessId : s.schemaScope.subsystemId ? 's:' + s.schemaScope.subsystemId : ''} onChange={(e) => {
          const v = (e.target as HTMLSelectElement).value;
          set({ schemaScope: v.startsWith('h:') ? { harnessId: v.slice(2) } : v.startsWith('s:') ? { subsystemId: v.slice(2) } : {}, fitRequest: S.fitRequest + 1 });
        }}>
          <option value="">Tüm proje</option>
          {subs.map((x) => <option value={'s:' + x.id}>Alt sistem: {x.name}</option>)}
          {ix.harnesses.map((h) => <option value={'h:' + h.id}>Kablaj: {h.code}</option>)}
        </select>
        <button class={`btn sm toggle ${snapOn ? 'on' : ''}`} aria-pressed={snapOn} onClick={toggleSnap} title="Snap: 16 px ızgarayı göster; kartlar, elle ve otomatik çizilen hatlar ızgaraya oturur (G)"><Icon n="grid" />Snap {snapOn ? 'açık' : 'kapalı'}</button>
        <button class={`btn sm toggle ${hideConn ? '' : 'on'}`} aria-pressed={!hideConn} onClick={toggleConnectors} title="Connector’ları gizle/göster. Gizliyken kartlar yalnız ad gösterir; görünüm sadeleşir (tüm şemalarda geçerli)">Connector {hideConn ? 'gizli' : 'görünür'}</button>
        <button class={`btn sm toggle ${hideBr ? '' : 'on'}`} aria-pressed={!hideBr} onClick={toggleBranches} title={s.schemaView === 'harness' ? 'Branch adlarını gizle/göster. Gizliyken yalnız kablaj adları kalır' : 'Branch adları Kablaj map görünümünde yazılır. Gizle/göster ayarı orada etkilidir'}>Branch adı {hideBr ? 'gizli' : 'görünür'}</button>
        <button class={`btn sm toggle ${straight ? 'on' : ''}`} aria-pressed={straight} onClick={toggleOrtho} title="Hat çizimi. Düz: her hat iki uç arasında tek çizgi, dönüş yok; hatlar birbirinin üstünden geçebilir; düğüm noktası tek nokta. Dik açılı: hatlar dönüşlerle rotalanır">Hat: {straight ? 'düz' : 'dik açılı'}</button>
        {straight ? <span class={`chip quality ${q.slanted === 0 && q.through === 0 ? 'ok' : ''}`} title="Yatay olmayan (eğik) hat ve başka bir kartın içinden geçen hat sayısı. “Hatları düzle” ikisini de azaltır.">
          Eğik hat {q.slanted}{q.through > 0 && <> · <b class="worse">{q.through} kart içinden</b></>} · Kesişim {q.crossings}
        </span> : <span class={`chip quality ${q.crossings === 0 && q.unrouted === 0 ? 'ok' : ''}`} title="Sahnedeki hat kesişimleri ve toplam dönüş (bend) sayısı. Kartları taşırken canlı güncellenir.">
          {dq ? <>Kesişim {dq.crossings} → <b class={q.crossings < dq.crossings ? 'better' : q.crossings > dq.crossings ? 'worse' : ''}>{q.crossings}</b> · Dönüş {dq.bends} → {q.bends}</> : <>Kesişim {q.crossings} · Dönüş {q.bends}</>}
          {q.unrouted > 0 && <> · <b class="worse">{q.unrouted} rotasız</b></>}
        </span>}
        <button class="btn sm" disabled={busy || scene.cards.length < 2} onClick={runReduce} title="Sabitlenmemiş kartları yer değiştirerek daha az kesişimli ve daha az dönüşlü yerleşim arar (geri alınabilir)">{busy ? 'Aranıyor…' : 'Kesişimleri azalt'}</button>
        {straight ? <button class="btn sm" disabled={busy || scene.cards.length < 2} onClick={runStraight} title="Hatları dümdüz yapar: kartları taşır, gerekirse kartı uzatır ve bağlantı noktalarını kaydırarak karşılıklı connector’ları aynı hizaya getirir; bağlı kartları ayrı sütunlara alır (geri alınabilir; sabitlenen kartlar yerinde kalır)">{busy ? 'Aranıyor…' : 'Hatları düzle'}</button>
        : <button class="btn sm" disabled={busy || scene.cards.length < 2} onClick={runBends} title="Hatları olabildiğince düz ve az dönüşlü yapar: kartları hizalar, gerekirse kartı uzatır ve bağlantı noktalarını kaydırarak karşı connector’ları karşı karşıya getirir (geri alınabilir; sabitlenen kartlar yerinde kalır)">{busy ? 'Aranıyor…' : 'Dönüşleri azalt'}</button>}
        <button class="btn sm" onClick={() => set({ preview: { kind: 'arch' } })} title="Görünümü SVG/PNG/PDF olarak dışa aktar veya dokümana kopyala">Dışa aktar</button>
        {Object.keys(p.wires).length === 0 && scene.cards.length >= 2 && <button class="btn sm primary" style="height:32px" onClick={() => set({ dialog: { kind: 'autoConnect' } })}>Otomatik bağla</button>}
        {s.connectFrom && <span class="banner info">Bağlantı: {ix.connectorPath(s.connectFrom)} → hedef connector’ı tıklayın (Esc iptal)</span>}
        {scene.unrouted.length > 0 && <span class="banner" role="alert">⚠ {scene.unrouted.length} bağlantı için rota bulunamadı: {scene.unrouted.map((u) => `${u.from} → ${u.to}`).join(', ')}. Kırmızı çizgiyle gösteriliyor.</span>}
        {scene.manualDropped.length > 0 && <span class="banner" title="Kart taşındığı için elle verilen güzergâh bir kartın içinden geçiyordu ya da port yönüne uymuyordu.">{scene.manualDropped.length} elle güzergâh artık geçerli değil; bu hatlar otomatik rotalandı.</span>}
        {scene.markers.length > 0 && <span class="banner info" title={scene.markers.map((m) => `(${m.n}) ${m.text}`).join('\n')}>{scene.markers.length} etiket sığmadığı için numaralı işaretçiyle gösteriliyor; işaretçiye tıklayın ya da etiketi sürükleyin.</span>}
      </div>
      {multi.length >= 2 && <div class="multi-bar" role="toolbar" aria-label="Çoklu seçim">
        <span class="small"><b>{multi.length}</b> unit seçili</span>
        <button class="btn ghost sm" onClick={() => arrange('left')} title="Sol kenarları hizala">Sola</button>
        <button class="btn ghost sm" onClick={() => arrange('hcenter')} title="Yatay ortala">Yatay ortala</button>
        <button class="btn ghost sm" onClick={() => arrange('right')} title="Sağ kenarları hizala">Sağa</button>
        <button class="btn ghost sm" onClick={() => arrange('top')} title="Üst kenarları hizala">Üste</button>
        <button class="btn ghost sm" onClick={() => arrange('vcenter')} title="Dikey ortala">Dikey ortala</button>
        <button class="btn ghost sm" onClick={() => arrange('bottom')} title="Alt kenarları hizala">Alta</button>
        <button class="btn ghost sm" disabled={multi.length < 3} onClick={() => arrange('hdist')} title="Yatayda eşit aralıkla dağıt (en az 3 unit)">Yatay dağıt</button>
        <button class="btn ghost sm" disabled={multi.length < 3} onClick={() => arrange('vdist')} title="Dikeyde eşit aralıkla dağıt (en az 3 unit)">Dikey dağıt</button>
        <button class="btn ghost sm" onClick={() => set({ multi: [] })} aria-label="Seçimi temizle (Esc)"><Icon n="close" /></button>
      </div>}
      {scene.cards.length === 0 && <div class="emptystate" style="position:absolute;inset:0;margin:auto;height:120px"><h2>Şema boş</h2><p>Unit ekleyip connector’lari bağladığınızda şema burada oluşur.</p></div>}
      {hover && !drag && <EdgeTip scene={scene} id={hover.id} x={hover.x} y={hover.y} W={W} />}
      {linkOver && drag?.kind === 'link' && <div class={`tip ${linkOver.verdict}`} style={tipPos(drag, cam, W)}>{ix.connectorPath(drag.over!)}: {linkOver.text}</div>}
      {scene.edges.length > 0 && <Legend scene={scene} focus={s.focusKind} />}
      {s.minimap && scene.cards.length > 0 && <Minimap scene={scene} vw={vw} onGo={(pt) => set({ camera: { ...S.camera, x: W / 2 - pt.x * S.camera.k, y: H / 2 - pt.y * S.camera.k } })} />}
      <div class="canvas-tools" role="toolbar" aria-label="Tuval">
        <button class="btn ghost sm" disabled={!hist?.canUndo()} onClick={undo} title="Geri al (Ctrl+Z)" aria-label="Geri al"><Icon n="undo" /></button>
        <button class="btn ghost sm" disabled={!hist?.canRedo()} onClick={redo} title="Yinele (Ctrl+Y)" aria-label="Yinele"><Icon n="redo" /></button>
        <span class="vsep" />
        <button class="btn ghost sm" onClick={() => zoomBy(1 / 1.2)} aria-label="Uzaklaştır"><Icon n="zout" /></button>
        <span class="small muted" style="align-self:center;min-width:44px;text-align:center">{Math.round(cam.k * 100)}%</span>
        <button class="btn ghost sm" onClick={() => zoomBy(1.2)} aria-label="Yakınlaştır"><Icon n="zin" /></button>
        <button class="btn ghost sm" onClick={() => fit()} title="Sığdır (F)"><Icon n="fit" /><span class="lbl">Sığdır</span></button>
        <button class="btn ghost sm" disabled={!s.sel} onClick={() => S.sel && set({ focusRequest: { id: S.sel.id, n: (S.focusRequest?.n ?? 0) + 1 } })} title="Seçilene odaklan"><Icon n="focus" /><span class="lbl">Seçilen</span></button>
        <button class="btn ghost sm" disabled={!s.prevCamera} onClick={() => s.prevCamera && set({ camera: s.prevCamera, prevCamera: S.camera })} title="Önceki konum"><Icon n="back" /><span class="lbl">Önceki</span></button>
        <button class="btn ghost sm" aria-pressed={s.minimap} onClick={() => set({ minimap: !s.minimap })} title="Mini harita"><Icon n="map" /><span class="lbl">Harita</span></button>
        <button class="btn ghost sm" onClick={() => runAutoLayout()} title="Otomatik düzenle: katmanlı, connector hizalı (geri alınabilir; sabitlenen kartlar yerinde kalır)"><Icon n="layout" /><span class="lbl">Düzenle</span></button>
        <span class="small muted ms" style="align-self:center" title="Sahne hesaplama süresi">{buildMs.toFixed(0)} ms</span>
      </div>
    </div>
  );
}

/** Noktaya en yakın segmentin sırası */
function nearestSegment(pts: Pt[], w: Pt): number {
  let best = 0, bd = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const x = Math.max(Math.min(a.x, b.x), Math.min(Math.max(a.x, b.x), w.x)), y = Math.max(Math.min(a.y, b.y), Math.min(Math.max(a.y, b.y), w.y));
    const d = Math.hypot(w.x - x, w.y - y);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

/** Elle güzergâh kart ya da splice içinden geçiyor mu (port çıkışı hariç) */
function routeBlocked(scene: Scene, pts: Pt[]): boolean {
  const cards = scene.cards.map((c) => ({ x: c.x + 2, y: c.y + 2, w: c.w - 4, h: c.h - 4 }));
  const splices = scene.splices.map((sp) => ({ x: sp.x - 3, y: sp.y - (sp.span ?? 0) - 3, w: 6, h: (sp.span ?? 0) * 2 + 6 }));
  for (let i = 1; i < pts.length; i++) {
    if (cards.some((r) => segmentHitsRect(pts[i - 1], pts[i], r))) return true;
    // uç segmentler kendi splice'ına bağlanır; splice engeli yalnız ara segmentlerde
    if (i > 1 && i < pts.length - 1 && splices.some((r) => segmentHitsRect(pts[i - 1], pts[i], r))) return true;
  }
  return false;
}

/** Aynı net(ler)i taşıyan kenarlar (hover vurgusu) */
function netEdges(scene: Scene, edgeId: string): string[] {
  const p = S.project!;
  const e = scene.edges.find((x) => x.id === edgeId); if (!e) return [edgeId];
  const nets = new Set<Id>([...e.netIds, ...e.wireIds.map((w) => p.wires[w]?.netId).filter(Boolean) as Id[]]);
  if (!nets.size) return [edgeId];
  return scene.edges.filter((x) => x.id === edgeId || x.netIds.some((n) => nets.has(n)) || x.wireIds.some((w) => nets.has(p.wires[w]?.netId))).map((x) => x.id);
}

const legendKeyOf = (scene: Scene, e: Scene['edges'][number]) => (scene.view === 'harness' ? e.harnessId ?? '' : e.kind);

function Legend({ scene, focus }: { scene: Scene; focus: string | null }) {
  const p = S.project!;
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('demet.legend') !== '0'; } catch { return true; } });
  const toggle = () => { setOpen(!open); try { localStorage.setItem('demet.legend', open ? '0' : '1'); } catch { /* */ } };
  const hv = scene.view === 'harness';
  const items = new Map<string, { label: string; title: string; color: string; n: number }>();
  for (const e of scene.edges) {
    const k = legendKeyOf(scene, e);
    const it = items.get(k);
    if (it) { it.n++; continue; }
    if (hv) items.set(k, { label: p.harnesses[k]?.code ?? '?', title: p.harnesses[k]?.name ?? '', color: e.color ?? 'var(--text2)', n: 1 });
    else items.set(k, { label: KIND_LABEL[e.kind], title: KIND_LABEL[e.kind], color: KIND_VAR[e.kind] ?? 'var(--shield)', n: 1 });
  }
  const list = [...items.entries()].sort((a, b) => (hv ? natCmp(a[1].label, b[1].label) : 0));
  return (
    <div class={`legend ${hv ? 'compact' : ''}`} role="group" aria-label="Lejant ve filtre">
      <button class="leg-h" aria-expanded={open} onClick={toggle} title={open ? 'Lejantı gizle' : 'Lejantı göster'}>
        <span>{hv ? 'Kablaj' : 'Hat türü'}{focus ? ' · 1 öne çıkarıldı' : ''}</span><span class="muted">{open ? 'gizle' : 'göster'}</span>
      </button>
      {open && <div class="leg-list">{list.map(([k, it]) => (
        <button class="leg" aria-pressed={focus === k} onClick={() => set({ focusKind: focus === k ? null : k })} title={`${it.title} · ${it.n} hat. ${focus === k ? 'Tümünü göster' : 'Yalnız bunu öne çıkar'}`}>
          <svg width={hv ? 14 : 26} height="10" aria-hidden="true"><line x1="1" y1="5" x2={hv ? 13 : 25} y2="5" stroke={it.color} stroke-width={hv ? 5 : 3} /></svg>
          <span>{it.label}</span>{!hv && <span class="muted">{it.n}</span>}
        </button>
      ))}</div>}
    </div>
  );
}
const KIND_VAR: Partial<Record<string, string>> = { comm: 'var(--comm)', power: 'var(--power)', ground: 'var(--ground)', discrete: 'var(--discrete)', shield: 'var(--shield)', analog: 'var(--analog)', unknown: 'var(--unknown)' };

function Minimap({ scene, vw, onGo }: { scene: Scene; vw: { x: number; y: number; w: number; h: number }; onGo: (pt: Pt) => void }) {
  const b = scene.bounds;
  const MW = 200, MH = Math.max(80, Math.min(150, (MW * b.h) / Math.max(1, b.w)));
  const k = Math.min(MW / b.w, MH / b.h);
  const ref = useRef<SVGSVGElement>(null);
  const go = (e: PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    onGo({ x: b.x + (e.clientX - r.left - (MW - b.w * k) / 2) / k, y: b.y + (e.clientY - r.top - (MH - b.h * k) / 2) / k });
  };
  return (
    <div class="minimap" aria-label="Mini harita: tıklayarak o bölgeye gidin">
      <svg ref={ref} width={MW} height={MH} viewBox={`${b.x - (MW / k - b.w) / 2} ${b.y - (MH / k - b.h) / 2} ${MW / k} ${MH / k}`}
        onPointerDown={(e) => { (e.currentTarget as Element).setPointerCapture(e.pointerId); go(e as any); }} onPointerMove={(e) => (e.buttons & 1) && go(e as any)}>
        {scene.edges.map((e) => <polyline points={e.points.map((q) => `${q.x},${q.y}`).join(' ')} fill="none" stroke={e.color ?? KIND_VAR[e.kind]} stroke-width={1.5 / k} opacity="0.7" />)}
        {scene.cards.map((c) => <rect x={c.x} y={c.y} width={c.w} height={c.h} rx={8} fill="var(--surface)" stroke="var(--border-strong)" stroke-width={1 / k} />)}
        <rect x={vw.x} y={vw.y} width={vw.w} height={vw.h} fill="none" stroke="var(--primary)" stroke-width={2 / k} />
      </svg>
    </div>
  );
}

function EdgeTip({ scene, id, x, y, W }: { scene: Scene; id: string; x: number; y: number; W: number }) {
  const p = S.project!; const ix = idx();
  const e = scene.edges.find((q) => q.id === id); if (!e) return null;
  const ws = e.wireIds.map((w) => p.wires[w]).filter(Boolean);
  const left = x + 320 > W ? x - 316 : x + 16;
  return (
    <div class="tip" style={`left:${left}px;top:${y + 14}px`} role="tooltip">
      <div><b>{e.label || nodeName(p, e.from) + ' – ' + nodeName(p, e.to)}</b>{e.manual && <span class="chip" style="margin-left:6px">elle</span>}</div>
      <div class="small muted">{nodeName(p, e.from)} ↔ {nodeName(p, e.to)} · {KIND_LABEL[e.kind]}</div>
      {ws.slice(0, 6).map((w) => <div class="small"><b>{ix.wireCode(w)}</b> {p.nets[w.netId]?.label} · {ix.endPath(w.a)} → {ix.endPath(w.b)}</div>)}
      {ws.length > 6 && <div class="small muted">+{ws.length - 6} hat daha</div>}
      {!ws.length && e.detail && <div class="small">{e.detail}</div>}
      <div class="small muted" style="margin-top:2px">Sürükle: segmenti kaydır · Tıkla: ayrıntı</div>
    </div>
  );
}

function tipPos(d: { x: number; y: number }, cam: Camera, W: number) {
  const x = d.x * cam.k + cam.x, y = d.y * cam.k + cam.y;
  return `left:${x + 320 > W ? x - 316 : x + 16}px;top:${y + 16}px`;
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
