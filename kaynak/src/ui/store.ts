import { useEffect, useState } from 'preact/hooks';
import { BlockedError } from '../model/commands';
import { indexOf } from '../model/index';
import { createProject } from '../model/project';
import { History, Writer } from '../model/tx';
import { Id, Project, UnitTemplate } from '../model/types';
import { parseProjectText, serialize, suggestFileName } from '../io/projectFile';
import { Scene, ViewKind } from '../route/schematic';
import { idbDel, idbGetAll, idbPut } from './idb';
import { checkProject, ProjectFinding } from '../rules/check';
import { splitResolved } from '../rules/resolved';

export type SelType = 'unit' | 'connector' | 'pin' | 'wire' | 'harness' | 'splice' | 'branch' | 'edge' | 'net' | 'part';
export interface Sel { type: SelType; id: Id; ids?: Id[] }
export interface Camera { x: number; y: number; k: number }
export type Dialog =
  | { kind: 'mapping'; left: Id; right: Id }
  | { kind: 'paste'; connectorId: Id; rows: string[][] }
  | { kind: 'catalog'; connectorId?: Id; field?: 'catalogPartId' | 'matingPartId'; harnessEndId?: Id }
  | { kind: 'importUnits'; source: Project }
  | { kind: 'importReport'; title: string; warnings: string[]; errors: string[]; project?: Project; fileName?: string }
  | { kind: 'templateDiff'; unitId: Id; template: UnitTemplate }
  | { kind: 'branch'; wireId: Id }
  | { kind: 'connectPin'; pinId: Id }
  | { kind: 'pickConnector'; sourceId: Id }
  | { kind: 'projectInfo' }
  | { kind: 'autoConnect' }
  | { kind: 'viewer'; fileId: Id; /** Kapatınca dönülecek diyalog (ör. Kural paketi) */ back?: Dialog }
  | { kind: 'catalogEdit'; partId?: Id }
  | { kind: 'rules' }
  | { kind: 'help' }
  /** Etkisi olan işlem öncesi onay (ör. silme): neyin etkileneceği maddeler halinde gösterilir */
  | { kind: 'confirm'; title: string; text: string; items: string[]; okLabel: string; danger?: boolean; run: () => void };
export type View = 'units' | 'schema' | 'harness' | 'publish';
export interface MenuItem { label?: string; hint?: string; run?: () => void; danger?: boolean; disabled?: boolean; sep?: boolean; head?: string; /** Üzerinde durulunca şemada geçici vurgulanacak nesne */ peek?: Sel; /** Geçerli değer */ current?: boolean; tone?: 'warn' | 'err' }
export interface MenuState { x: number; y: number; items: MenuItem[]; minW?: number }
/** Açılır menü / bağlam menüsü: belge köküne çizilir, panel taşmasından etkilenmez. */
export function openMenu(at: { x: number; y: number } | Element, items: MenuItem[], minW?: number) {
  let x: number, y: number;
  if (at instanceof Element) { const r = at.getBoundingClientRect(); x = r.left; y = r.bottom + 4; } else { x = at.x; y = at.y; }
  set({ menu: { x, y, items, minW } });
}
export function setPanelW(k: 'sideW' | 'inspW', v: number) { const w = Math.round(Math.max(k === 'sideW' ? 180 : 260, Math.min(k === 'sideW' ? 460 : 640, v))); lsSet('demet.' + k, String(w)); set({ [k]: w } as Partial<State>); }
export type Preview = { kind: 'harness'; id: Id; focus?: Id } | { kind: 'arch' };

export interface State {
  project: Project | null;
  history: History | null;
  version: number;
  fileName: string;
  fileHandle: any;
  saveStatus: { kind: 'none' | 'file' | 'download' | 'recovery' | 'error'; text: string; at?: number };
  dirty: boolean;
  view: View;
  schemaView: ViewKind;
  schemaScope: { subsystemId?: Id; harnessId?: Id };
  sel: Sel | null;
  /** Açılır listede üzerinde durulan nesne: şemada geçici vurgulanır (seçim değişmez) */
  peek: Sel | null;
  /** Inspector içinde tıklanarak gidilen önceki seçimler (Geri düğmesi) */
  selBack: Sel[];
  connectFrom: Id | null;
  preview: Preview | null;
  dialog: Dialog | null;
  toast: { text: string; tone: 'ok' | 'warn' | 'err'; action?: { label: string; run: () => void } } | null;
  sidebarOpen: boolean;
  sideW: number;
  inspW: number;
  menu: MenuState | null;
  camera: Camera;
  prevCamera: Camera | null;
  paper: 'A3' | 'A4';
  fitRequest: number;
  focusRequest: { id: Id; n: number } | null;
  /** Schematic: çoklu seçili unit'ler (kutu seçimi / Shift+tık) */
  multi: Id[];
  /** Schematic: lejantta öne çıkarılan hat türü ya da harness (diğerleri soluk) */
  focusKind: string | null;
  /** Schematic: mini harita açık mı */
  minimap: boolean;
  /** Denetim paneli sağ sütunda açık mı (Inspector yerine) */
  checksPanel: boolean;
}

/** Son çizilen şema sahnesi (bağlam menüsü komutları geometriye bakabilsin diye) */
export const sceneRef: { current: Scene | null } = { current: null };
/** Şema ızgarası: Snap açıkken 16 px, kapalıyken rotalayıcının ince ızgarası 8 px (proje bayrağı) */
export const schemaGrid = () => (S.project?.layout.flags?.snap ? 16 : 8);

const PAPER_KEY = 'demet.paper';
const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* yok */ } };

export const S: State = {
  project: null, history: null, version: 0, fileName: '', fileHandle: null,
  saveStatus: { kind: 'none', text: 'Kaydedilmedi' }, dirty: false,
  view: 'units', schemaView: 'physical', schemaScope: {}, sel: null, peek: null, selBack: [], connectFrom: null,
  preview: null, dialog: null, toast: null, sidebarOpen: true, menu: null,
  sideW: Number(lsGet('demet.sideW')) || 248, inspW: Number(lsGet('demet.inspW')) || 340,
  camera: { x: 0, y: 0, k: 1 }, prevCamera: null,
  paper: (lsGet(PAPER_KEY) as 'A3' | 'A4') || 'A3', fitRequest: 0, focusRequest: null,
  multi: [], focusKind: null, minimap: lsGet('demet.minimap') !== '0', checksPanel: false,
};

const subs = new Set<() => void>();
export function emit() { S.version++; for (const f of subs) f(); }
export function set(patch: Partial<State>) {
  Object.assign(S, patch);
  if (patch.paper) lsSet(PAPER_KEY, patch.paper);
  if (patch.minimap !== undefined) lsSet('demet.minimap', patch.minimap ? '1' : '0');
  emit();
}
export function useStore(): State {
  const [, force] = useState(0);
  useEffect(() => { const f = () => force((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return S;
}

let toastTimer: any;
export function toast(text: string, tone: 'ok' | 'warn' | 'err' = 'ok', action?: { label: string; run: () => void }) {
  clearTimeout(toastTimer);
  set({ toast: { text, tone, action } });
  toastTimer = setTimeout(() => set({ toast: null }), tone === 'err' ? 7000 : 3600);
}

/** Model değişikliği: tek işlem; hata olursa model değişmeden kalır ve kullanıcıya gerekçe gösterilir. */
export function act<R>(label: string, fn: (w: Writer) => R, kind: 'semantic' | 'layout' = 'semantic'): R | undefined {
  const h = S.history;
  if (!h) return;
  try {
    const r = h.run(label, fn, kind);
    S.dirty = true;
    scheduleRecovery();
    emit();
    return r;
  } catch (e) {
    if (e instanceof BlockedError) toast('Engel: ' + e.findings.map((f) => f.message).join(' '), 'err');
    else toast((e as Error).message, 'err');
    emit();
    return undefined;
  }
}

export function undo() { const r = S.history?.undo(); if (r) { S.dirty = true; validateSel(); toast(`Geri alındı: ${r.label}`); scheduleRecovery(); } }
export function redo() { const r = S.history?.redo(); if (r) { S.dirty = true; validateSel(); toast(`Yinelendi: ${r.label}`); scheduleRecovery(); } }

function validateSel() {
  const p = S.project; const s = S.sel;
  if (p) S.multi = S.multi.filter((id) => p.units[id]);
  if (p && s) {
    const coll: Record<string, keyof Project> = { unit: 'units', connector: 'connectors', pin: 'pins', wire: 'wires', harness: 'harnesses', splice: 'splices', branch: 'harnessEnds', net: 'nets', part: 'catalog' };
    const c = coll[s.type];
    if (c && !(p[c] as Record<string, unknown>)[s.id]) S.sel = null;
  }
  emit();
}

export function select(sel: Sel | null, opts: { focus?: boolean; push?: boolean } = {}) {
  // Inspector içinden gidilen sayfa: önceki seçim Geri yığınına girer; başka her seçim yığını temizler
  if (opts.push && S.sel && sel && (S.sel.type !== sel.type || S.sel.id !== sel.id)) S.selBack = [...S.selBack, S.sel].slice(-30);
  else if (!opts.push) S.selBack = [];
  S.sel = sel;
  S.peek = null;
  if (sel && opts.focus) S.focusRequest = { id: sel.id, n: (S.focusRequest?.n ?? 0) + 1 };
  emit();
}

/** Inspector Geri: bir önceki seçime döner */
export function selectBack() {
  const prev = S.selBack[S.selBack.length - 1];
  if (!prev) return;
  S.selBack = S.selBack.slice(0, -1);
  S.sel = prev;
  S.peek = null;
  emit();
}
/** Açılır listede üzerinde durulan nesneyi şemada geçici vurgula */
export function peek(sel: Sel | null) {
  if ((S.peek?.type === sel?.type && S.peek?.id === sel?.id)) return;
  S.peek = sel;
  emit();
}

// --- Proje açma / kaydetme ------------------------------------------------

export function openProject(p: Project, fileName = '', handle: any = null, status?: State['saveStatus']) {
  Object.assign(S, {
    project: p, history: new History(p), fileName: fileName || suggestFileName(p), fileHandle: handle, dirty: false,
    saveStatus: status ?? { kind: 'none', text: 'Henüz dosyaya kaydedilmedi' }, sel: null, selBack: [], peek: null, multi: [], focusKind: null, preview: null, dialog: null,
    view: Object.keys(p.units).length ? 'schema' : 'units', camera: { x: 0, y: 0, k: 1 }, prevCamera: null, fitRequest: S.fitRequest + 1,
  });
  emit();
  void rememberRecent(p, handle);
}

export function newProject(name: string) {
  const p = createProject(name);
  openProject(p);
  set({ view: 'units' });
}

export function closeProject() {
  if (S.dirty && !confirm('Kaydedilmemiş değişiklikler var. Tarayıcı kurtarma kopyası saklandı. Yine de kapatılsın mı?')) return;
  Object.assign(S, { project: null, history: null, sel: null, preview: null, dialog: null, dirty: false });
  emit();
}

const hasFS = () => typeof (window as any).showSaveFilePicker === 'function';

export async function saveProject(saveAs = false) {
  const p = S.project; if (!p) return;
  const text = serialize(p);
  try {
    if (hasFS()) {
      let handle = S.fileHandle;
      if (!handle || saveAs) {
        handle = await (window as any).showSaveFilePicker({ suggestedName: S.fileName || suggestFileName(p), types: [{ description: 'Demet projesi', accept: { 'application/json': ['.json'] } }] });
      }
      // createWritable geçici dosyaya yazar; close() başarısız olursa önceki dosya korunur
      const ws = await handle.createWritable();
      try { await ws.write(text); await ws.close(); } catch (e) { try { await ws.abort(); } catch { /* */ } throw e; }
      Object.assign(S, { fileHandle: handle, fileName: handle.name, dirty: false, saveStatus: { kind: 'file', text: `Dosyaya kaydedildi: ${handle.name}`, at: Date.now() } });
    } else {
      downloadBlob(new Blob([text], { type: 'application/json' }), S.fileName || suggestFileName(p));
      Object.assign(S, { dirty: false, saveStatus: { kind: 'download', text: `İndirildi: ${S.fileName} (İndirilenler klasörü)`, at: Date.now() } });
    }
    toast(S.saveStatus.text);
    void rememberRecent(p, S.fileHandle);
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
    S.saveStatus = { kind: 'error', text: `Kaydetme başarısız: ${(e as Error).message}. Son başarılı dosya korunuyor.` };
    toast(S.saveStatus.text, 'err');
  }
  emit();
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function pickFile(accept: string): Promise<{ name: string; text: string; bytes: Uint8Array; handle?: any } | null> {
  if (typeof (window as any).showOpenFilePicker === 'function' && accept.includes('.json')) {
    try {
      const [h] = await (window as any).showOpenFilePicker({ types: [{ description: 'Demet / eski Yada projesi', accept: { 'application/json': ['.json'] } }] });
      const f = await h.getFile();
      const bytes = new Uint8Array(await f.arrayBuffer());
      return { name: f.name, text: new TextDecoder().decode(bytes), bytes, handle: h };
    } catch (e) { if ((e as Error).name === 'AbortError') return null; }
  }
  return new Promise((res) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = accept;
    inp.onchange = async () => {
      const f = inp.files?.[0]; if (!f) return res(null);
      const bytes = new Uint8Array(await f.arrayBuffer());
      res({ name: f.name, text: new TextDecoder().decode(bytes), bytes });
    };
    inp.click();
  });
}

export async function openFromFile() {
  const f = await pickFile('.json,application/json');
  if (!f) return;
  loadText(f.text, f.name, f.handle);
}

export function loadText(text: string, name: string, handle?: any) {
  try {
    const r = parseProjectText(text, name);
    if (r.source === 'legacy' || r.errors.length || r.warnings.length) {
      // Eski sürüm: dosya yerinde değiştirilmez; yeni ad önerilir
      set({ dialog: { kind: 'importReport', title: r.source === 'legacy' ? `Eski sürüm dosyası dönüştürüldü: ${name}` : `Açılış raporu: ${name}`, warnings: r.warnings, errors: r.errors, project: r.project, fileName: r.source === 'legacy' ? name.replace(/(\.ulgen)?\.json$/i, '') + '.demet.json' : name } });
      if (!S.project) { /* rapor başlangıç ekranında gösterilir */ }
      return;
    }
    openProject(r.project, name, handle ?? null, { kind: handle ? 'file' : 'none', text: handle ? `Dosyadan açıldı: ${name}` : `Açıldı: ${name} (kaydetme yeni dosya ister)` });
  } catch (e) { toast((e as Error).message, 'err'); }
}

// --- Tarayıcı kurtarma kopyası ve son projeler -----------------------------

let recTimer: any;
function scheduleRecovery() {
  clearTimeout(recTimer);
  recTimer = setTimeout(async () => {
    const p = S.project; if (!p) return;
    try {
      await idbPut('recent', { id: p.id, name: p.name, number: p.number, fileName: S.fileName, at: Date.now(), snapshot: serialize(p), handle: S.fileHandle ?? undefined, counts: counts(p) });
      if (S.saveStatus.kind !== 'file' || S.dirty) S.saveStatus = { ...S.saveStatus, text: S.dirty ? `Değişiklikler tarayıcı kurtarma kopyasında · dosyaya kaydedilmedi` : S.saveStatus.text };
      emit();
    } catch { /* depolama kapalı olabilir */ }
  }, 800);
}

function counts(p: Project) { return { units: Object.keys(p.units).length, harnesses: Object.keys(p.harnesses).length, pins: Object.keys(p.pins).length, wires: Object.keys(p.wires).length }; }

async function rememberRecent(p: Project, handle: any) {
  try { await idbPut('recent', { id: p.id, name: p.name, number: p.number, fileName: S.fileName, at: Date.now(), snapshot: serialize(p), handle: handle ?? undefined, counts: counts(p) }); } catch { /* */ }
}

export interface RecentEntry { id: Id; name: string; number: string; fileName: string; at: number; snapshot: string; handle?: any; counts?: ReturnType<typeof counts> }
export async function listRecents(): Promise<RecentEntry[]> {
  try { return ((await idbGetAll('recent')) as RecentEntry[]).sort((a, b) => b.at - a.at).slice(0, 12); } catch { return []; }
}
export async function openRecent(r: RecentEntry) {
  if (r.handle) {
    try {
      const perm = await r.handle.queryPermission?.({ mode: 'readwrite' });
      if (perm !== 'granted') await r.handle.requestPermission?.({ mode: 'readwrite' });
      const f = await r.handle.getFile();
      const text = await f.text();
      const rep = parseProjectText(text, f.name);
      // dosya kurtarma kopyasından eskiyse kullanıcıya sor
      const recov = parseProjectText(r.snapshot, r.fileName).project;
      if (recov.modelRev > rep.project.modelRev && confirm('Tarayıcıda dosyadan daha yeni bir kurtarma kopyası var. Kurtarma kopyası açılsın mı?')) {
        openProject(recov, r.fileName, r.handle, { kind: 'recovery', text: 'Kurtarma kopyası açıldı · dosyaya kaydedilmedi' }); S.dirty = true; return;
      }
      openProject(rep.project, f.name, r.handle, { kind: 'file', text: `Dosyadan açıldı: ${f.name}` });
      return;
    } catch { /* izin yok → kurtarma kopyası */ }
  }
  const rep = parseProjectText(r.snapshot, r.fileName);
  openProject(rep.project, r.fileName, null, { kind: 'recovery', text: 'Tarayıcı kurtarma kopyası açıldı · kalıcı dosya için Kaydet' });
  S.dirty = true; emit();
}
export async function forgetRecent(id: Id) { try { await idbDel('recent', id); } catch { /* */ } }

// --- Şablon kütüphanesi (projeler arası, tarayıcıda) ------------------------

const TPL_KEY = 'demet.templates';
export function libraryTemplates(): UnitTemplate[] { try { return JSON.parse(lsGet(TPL_KEY) ?? '[]'); } catch { return []; } }
export function saveLibraryTemplate(t: UnitTemplate) {
  const list = libraryTemplates().filter((x) => x.id !== t.id);
  list.push(t); lsSet(TPL_KEY, JSON.stringify(list));
}

// --- İşlem sayacı (kabul senaryosu A ölçümü) -------------------------------

export const ops = { total: 0, click: 0, field: 0, paste: 0, drag: 0, key: 0, log: [] as string[] };
(globalThis as any).__demetOps = ops;
(globalThis as any).__demetResetOps = () => { Object.assign(ops, { total: 0, click: 0, field: 0, paste: 0, drag: 0, key: 0, log: [] }); };
export function countOp(kind: 'click' | 'field' | 'paste' | 'drag' | 'key', what: string) { ops[kind]++; ops.total++; if (ops.log.length < 500) ops.log.push(`${kind}:${what}`); }

export function idx() { return indexOf(S.project!); }

/** Proje geneli kural sonuçları (model revizyonuna göre önbellekli). */
let checkCache: { p: Project | null; rev: number; f: ProjectFinding[] } = { p: null, rev: -1, f: [] };
export function projectChecks(): ProjectFinding[] {
  const p = S.project!;
  if (checkCache.p !== p || checkCache.rev !== p.modelRev) checkCache = { p, rev: p.modelRev, f: checkProject(p) };
  return checkCache.f;
}
/** Açık bulgular: “çözüldü” işaretlenenler sayılmaz. */
export function openChecks(): ProjectFinding[] { return splitResolved(S.project!, projectChecks()).open; }
export function openChecksPanel() { set({ checksPanel: true, dialog: null }); }
(globalThis as any).__demet = S;

/** Ölçüm kancası (kabul senaryosu E): gerçek arayüz durum değişiklikleri ve iki çizim karesi sonrası süre. */
(globalThis as any).__demetPerf = async () => {
  const frame = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  const st = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return { n: s.length, med: +s[Math.floor(s.length / 2)].toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), max: +s[s.length - 1].toFixed(1) }; };
  const p = S.project!; const ix = idx(); const out: Record<string, unknown> = { ua: navigator.userAgent };
  let t0 = performance.now(); ix.search; out.searchIndexMs = +(performance.now() - t0).toFixed(0);
  const qs = ['U17/J3/12', 'W512-7', 'Unit 250', 'NET_100_3', 'PN-1200', 'J5', 'S299_5_20', 'W1', 'u2', 'U150/J1'];
  const sq: number[] = []; for (let r = 0; r < 5; r++) for (const q of qs) { t0 = performance.now(); ix.find(q, 40); sq.push(performance.now() - t0); }
  out.searchMs = st(sq);
  const pins = Object.keys(p.pins);
  const pv: number[] = [], cp: number[] = [];
  set({ view: 'units' });
  for (let i = 0; i < 5; i++) { const id = pins[(i * 7919) % pins.length]; t0 = performance.now(); select({ type: 'pin', id, ids: [id] }); await frame(); pv.push(performance.now() - t0); }
  out.pinViewMs = st(pv);
  for (let i = 0; i < 5; i++) { const id = Object.values(p.wires)[i * 997].a as any; t0 = performance.now(); const o = ix.counterparts(id.pinId); select({ type: 'pin', id: o[0], ids: [o[0]] }); await frame(); cp.push(performance.now() - t0); }
  out.counterpartJumpMs = st(cp);
  select(null);
  t0 = performance.now(); set({ view: 'schema', schemaScope: { subsystemId: Object.keys(p.subsystems)[0] }, fitRequest: S.fitRequest + 1 }); await frame(); out.schemaSubsystemOpenMs = +(performance.now() - t0).toFixed(0);
  const fr: number[] = [];
  for (let i = 0; i < 30; i++) { t0 = performance.now(); set({ camera: { ...S.camera, x: S.camera.x + 7, k: S.camera.k * (i % 2 ? 1.03 : 0.97) } }); await new Promise<void>((r) => requestAnimationFrame(() => r())); fr.push(performance.now() - t0); }
  out.panZoomFrameMs = st(fr);
  const w = Object.values(p.wires)[4000];
  t0 = performance.now(); select({ type: 'wire', id: w.id }); await frame(); out.traceWireMs = +(performance.now() - t0).toFixed(0);
  t0 = performance.now(); set({ preview: { kind: 'harness', id: w.harnessId } }); await frame(); out.pdfPreviewOpenMs = +(performance.now() - t0).toFixed(0);
  set({ preview: null });
  return out;
};
