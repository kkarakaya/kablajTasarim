import { render } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { addSpecialUnit, placeTemplate } from '../model/commands';
import { SEARCH_TYPE_LABEL, SearchEntry } from '../model/index';
import { HARNESS_COLORS } from '../route/schematic';
import { sampleAvionics } from '../sampleAvionics';
import { icdXlsx } from '../export/icd';
import { addUnitQuick, deleteTarget, runAutoLayout } from './actions';
import { Dialogs } from './Dialogs';
import { idbGet, idbPut } from './idb';
import { initLibrary } from '../catalog/library';
import { HarnessView } from './HarnessView';
import { Icon, Logo } from './icons';
import { Inspector } from './Inspector';
import { ChecksPanel } from './ChecksPanel';
import { downloadDocPackage, Preview } from './Preview';
import { PublishView } from './PublishView';
import { SchemaView } from './SchemaView';
import {
  act, closeProject, countOp, downloadBlob, forgetRecent, idx, libraryTemplates, listRecents, loadText, MenuItem, newProject, openFromFile, openMenu, openProject, openRecent,
  openChecks, openChecksPanel, peek, projectChecks, RecentEntry, redo, S, saveProject, select, Sel, set, setPanelW, toast, undo, useStore, View,
} from './store';
import { UnitsView } from './UnitsView';

export { addUnitQuick };

function openSample() {
  openProject(sampleAvionics(), 'ornek-iha-aviyonik.demet.json', null, { kind: 'none', text: 'Örnek proje · kendi kopyanız için Kaydet' });
  set({ view: 'schema', schemaView: 'harness' });
}

function App() {
  const s = useStore();
  useGlobalKeys();
  useOpCounter();
  return (
    <>
      {s.project ? <Workspace /> : <Start />}
      {s.dialog && <Dialogs />}
      {s.preview && s.project && <Preview />}
      {s.menu && <MenuLayer />}
      {s.toast && (
        <div class={`toast ${s.toast.tone}`} role="status" aria-live="polite">
          <span>{s.toast.text}</span>
          {s.toast.action && <button onClick={s.toast.action.run}>{s.toast.action.label}</button>}
        </div>
      )}
    </>
  );
}

/** Menü katmanı: belge köküne (portal) çizilir; paneller ve kaydırma alanları menüyü kesmez. */
function MenuLayer() {
  const s = useStore();
  const m = s.menu!;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: m.x, y: m.y });
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ x: Math.max(8, Math.min(m.x, innerWidth - r.width - 8)), y: m.y + r.height > innerHeight - 8 ? Math.max(8, m.y - r.height - 8) : m.y });
    (el.querySelector('[role=menuitem]:not([aria-disabled=true])') as HTMLElement | null)?.focus();
  }, [m]);
  useEffect(() => {
    const close = (e: Event) => { if (!ref.current?.contains(e.target as Node)) set({ menu: null }); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); set({ menu: null }); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const items = [...(ref.current?.querySelectorAll('[role=menuitem]:not([aria-disabled=true])') ?? [])] as HTMLElement[];
        const i = items.indexOf(document.activeElement as HTMLElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }
    };
    setTimeout(() => { window.addEventListener('pointerdown', close, true); window.addEventListener('keydown', key, true); }, 0);
    return () => { window.removeEventListener('pointerdown', close, true); window.removeEventListener('keydown', key, true); peek(null); };
  }, []);
  const run = (it: MenuItem) => { if (it.disabled || !it.run) return; set({ menu: null }); it.run(); };
  return createPortal(
    <div class="menu" ref={ref} role="menu" style={`left:${pos.x}px;top:${pos.y}px;min-width:${m.minW ?? 220}px`}>
      {m.items.map((it) => it.sep ? <div class="menu-sep" role="separator" /> : it.head ? <div class="menu-head">{it.head}</div> : (
        <div class={`menu-item ${it.danger ? 'danger' : ''} ${it.tone ?? ''}`} role="menuitem" tabIndex={-1} aria-disabled={it.disabled} aria-selected={it.current} onClick={() => run(it)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && run(it)}
          onMouseEnter={it.peek ? () => peek(it.peek!) : undefined} onFocus={it.peek ? () => peek(it.peek!) : undefined} onMouseLeave={it.peek ? () => peek(null) : undefined}>
          <span>{it.label}</span>{it.hint && <span class="menu-hint">{it.hint}</span>}
        </div>
      ))}
    </div>, document.body);
}

function Start() {
  const [name, setName] = useState('');
  const [recents, setRecents] = useState<RecentEntry[] | null>(null);
  useEffect(() => { listRecents().then(setRecents); }, []);
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => inp.current?.focus(), []);
  return (
    <main class="start2">
      <section class="hero">
        <div class="brand"><Logo s={56} /><div><h1>Demet</h1><div class="tag">Avionics architecture &amp; kablaj · çevrimdışı</div></div></div>
        <p class="lead">Unit’leri bir kez tanımlayın. Mimari görseller, kablaj drawing’leri, wire list, BOM ve test procedure aynı modelden çıksın.</p>
        <ol class="flow" aria-label="İş akışı">
          {[['Units', 'Unit, connector, pin'], ['Schematic', 'Otomatik bağla, RS-422 çapraz'], ['Kablaj', 'Branch, splice, drawing'], ['Publish', 'Tek tık doküman paketi']].map(([t, d], i) => <li><b>{i + 1}</b><span><strong>{t}</strong><small>{d}</small></span></li>)}
        </ol>
        <form class="newform" onSubmit={(e) => { e.preventDefault(); newProject(name || 'Yeni proje'); }}>
          <label for="pn" class="sr">Proje adı</label>
          <input id="pn" ref={inp} placeholder="Yeni proje adı" value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          <button class="btn primary" type="submit">Yeni proje</button>
        </form>
        <div class="actions" style="margin-top:10px">
          <button class="btn" type="button" onClick={openFromFile}><Icon n="open" />Proje aç</button>
          <button class="btn" type="button" onClick={openSample} title="13 unit, RS-422, umbilical ve test connector içeren İHA aviyonik örneği">Örnek aç</button>
        </div>
        <p class="muted small" style="margin-top:14px">Eski Yada <b>.ulgen.json</b> ve önceki <b>.yada / .orgu</b> dosyaları “Proje aç” ile açılır; özgün dosya değiştirilmez.</p>
      </section>
      <section class="recents" aria-label="Son projeler">
        <h2>Son projeler</h2>
        {recents === null ? <div class="empty">Yükleniyor…</div> : recents.length === 0 ? <div class="empty">Henüz proje yok.</div> :
          recents.map((r) => (
            <div class="recent" role="button" tabIndex={0} onClick={() => openRecent(r)} onKeyDown={(e) => e.key === 'Enter' && openRecent(r)} key={r.id}>
              <div style="flex:1;min-width:0">
                <div class="name">{r.name}</div>
                <div class="small muted">{r.number} · {new Date(r.at).toLocaleString('tr-TR')}</div>
                {r.counts && <div class="small muted">{r.counts.units} unit · {r.counts.harnesses} kablaj · {r.counts.wires} hat · {r.handle ? 'dosya' : 'kurtarma kopyası'}</div>}
              </div>
              <button class="btn ghost icon" aria-label={`${r.name} listeden kaldır`} title="Listeden kaldır" onClick={(e) => { e.stopPropagation(); forgetRecent(r.id).then(() => listRecents().then(setRecents)); }}><Icon n="close" /></button>
            </div>
          ))}
      </section>
    </main>
  );
}

function Workspace() {
  const s = useStore();
  // Harness adımında açık harness'ın drawing'i kendi bilgi panelini taşır; Inspector'ı tekrar göstermeyiz (tuval daralmasın).
  const insp = !!s.sel && !(s.view === 'harness' && s.sel.type === 'harness') && !(s.view === 'units' && s.sel.type === 'unit');
  // Denetim paneli en sağda açık kalır; seçilen bulgunun sayfası (Inspector) onun solunda açılır.
  const chk = s.checksPanel;
  return (
    <div class="ws2">
      <TopNav />
      <div class="body2" style={`grid-template-columns:${s.sidebarOpen ? s.sideW + 'px 6px' : '0 0'} minmax(0,1fr) ${insp ? '6px ' + s.inspW + 'px' : '0 0'} ${chk ? CHECKS_W + 'px' : '0'}`}>
        <Sidebar />
        {s.sidebarOpen ? <Resizer k="sideW" dir={1} /> : <span />}
        <div class="center">
          {s.view === 'units' ? <UnitsView /> : s.view === 'schema' ? <SchemaView /> : s.view === 'harness' ? <HarnessView /> : <PublishView />}
        </div>
        {insp ? <Resizer k="inspW" dir={-1} /> : <span />}
        {insp ? <Inspector key={s.sel!.type + s.sel!.id} /> : <span />}
        {chk ? <ChecksPanel /> : <span />}
      </div>
    </div>
  );
}
const CHECKS_W = 340;

/** Panel genişliği tutamacı: sürükle veya ok tuşları; çift tık varsayılana döndürür. */
function Resizer({ k, dir }: { k: 'sideW' | 'inspW'; dir: 1 | -1 }) {
  const [drag, setDrag] = useState<{ x: number; w: number } | null>(null);
  return (
    <div class={`resizer ${drag ? 'on' : ''}`} role="separator" aria-orientation="vertical" aria-label={k === 'sideW' ? 'Sol panel genişliği' : 'Sağ panel genişliği'} tabIndex={0}
      onPointerDown={(e) => { (e.currentTarget as Element).setPointerCapture(e.pointerId); setDrag({ x: e.clientX, w: S[k] }); }}
      onPointerMove={(e) => drag && setPanelW(k, drag.w + (e.clientX - drag.x) * dir)}
      onPointerUp={() => setDrag(null)}
      onDblClick={() => setPanelW(k, k === 'sideW' ? 248 : 340)}
      onKeyDown={(e) => { if (e.key === 'ArrowLeft') setPanelW(k, S[k] - 16 * dir); if (e.key === 'ArrowRight') setPanelW(k, S[k] + 16 * dir); }} />
  );
}

const STEPS: { v: View; label: string }[] = [{ v: 'units', label: 'Units' }, { v: 'schema', label: 'Schematic' }, { v: 'harness', label: 'Kablaj' }, { v: 'publish', label: 'Publish' }];

function TopNav() {
  const s = useStore();
  const p = s.project!;
  const ix = idx();
  const checks = Object.keys(p.wires).length ? projectChecks() : [];
  const blocks = checks.length ? openChecks().filter((x) => x.verdict === 'block').length : 0;
  const badge: Record<View, string> = {
    units: `${ix.units.length}`, schema: `${Object.keys(p.wires).length} hat`, harness: `${ix.harnesses.length}`, publish: blocks ? `${blocks} engel` : checks.length ? '✓' : '',
  };
  const fileMenu = (el: Element) => openMenu(el, [
    { head: p.name },
    { label: 'Kaydet', hint: 'Ctrl+S', run: () => saveProject() }, { label: 'Farklı kaydet…', hint: 'Ctrl+Shift+S', run: () => saveProject(true) },
    { label: 'Proje aç…', run: openFromFile }, { label: 'Proje bilgileri…', run: () => set({ dialog: { kind: 'projectInfo' } }) },
    { sep: true },
    { label: 'Otomatik bağla…', run: () => set({ dialog: { kind: 'autoConnect' } }) }, { label: 'Otomatik düzenle', run: runAutoLayout },
    { label: 'Denetim paneli', run: () => openChecksPanel() },
    { label: 'Katalog…', run: () => set({ dialog: { kind: 'catalog' } }) }, { label: 'Kural paketi…', run: () => set({ dialog: { kind: 'rules' } }) },
    { label: 'Unit içe al (başka projeden)…', run: importUnitsFlow },
    { sep: true },
    { label: 'Doküman paketi (ZIP)', run: () => downloadDocPackage() },
    { label: 'ICD tablosu (XLSX)', run: () => { downloadBlob(new Blob([icdXlsx(p)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${p.name.replace(/[\\/:*?"<>|]+/g, '_')}-ICD.xlsx`); toast('ICD tablosu indirildi.'); } },
    { sep: true },
    { label: 'Kısayollar ve yardım', hint: '?', run: () => set({ dialog: { kind: 'help' } }) }, { label: 'Projeyi kapat', run: closeProject },
  ], 260);
  return (
    <header class="nav">
      <button class="btn ghost icon" aria-label="Sol paneli aç/kapat" aria-pressed={s.sidebarOpen} onClick={() => set({ sidebarOpen: !s.sidebarOpen })}><Icon n="side" /></button>
      <button class="brandbtn" title="Açılış ekranı" onClick={closeProject}><Logo s={26} /><span>Demet</span></button>
      <button class="pname" title={`${p.name} — dosya menüsü`} onClick={(e) => fileMenu(e.currentTarget)}>{p.name}<span class="caret">▾</span>{s.dirty && <span class="dot" aria-label="kaydedilmemiş" />}</button>
      <nav class="steps" aria-label="İş akışı">
        {STEPS.map((st, i) => (
          <button class="step" aria-current={s.view === st.v ? 'page' : undefined} onClick={() => set({ view: st.v })} title={`${st.label} (${i + 1})`}>
            <span class="n">{i + 1}</span>{st.label}{badge[st.v] && <span class={`b ${st.v === 'publish' && blocks ? 'err' : ''}`}>{badge[st.v]}</span>}
          </button>
        ))}
      </nav>
      <div class="spacer" />
      <Search />
      <button class="btn sm" onClick={() => saveProject()} title={`Kaydet (Ctrl+S) · ${s.saveStatus.text}`}><Icon n="save" />Kaydet</button>
      <button class="btn ghost icon" aria-label="Menü" title="Menü" onClick={(e) => fileMenu(e.currentTarget)}>⋯</button>
    </header>
  );
}

export async function importUnitsFlow() {
  const { pickFile } = await import('./store');
  const f = await pickFile('.json,application/json');
  if (!f) return;
  try {
    const { parseProjectText } = await import('../io/projectFile');
    const r = parseProjectText(f.text, f.name);
    set({ dialog: { kind: 'importUnits', source: r.project } });
  } catch (e) { toast((e as Error).message, 'err'); }
}

interface Cmd { label: string; run: () => void; hint?: string }
const COMMANDS = (): Cmd[] => [
  { label: 'Unit ekle', run: () => addUnitQuick() }, { label: 'Otomatik bağla', run: () => set({ dialog: { kind: 'autoConnect' } }) },
  { label: 'Otomatik düzenle', run: runAutoLayout }, { label: 'Doküman paketi indir', run: () => downloadDocPackage() },
  { label: 'Denetim paneli', run: () => openChecksPanel() }, { label: 'Katalog', run: () => set({ dialog: { kind: 'catalog' } }) },
  { label: 'Kablaj map', run: () => set({ view: 'schema', schemaView: 'harness' }) }, { label: 'Mimari dışa aktar', run: () => set({ preview: { kind: 'arch' } }) },
  { label: 'Kaydet', hint: 'Ctrl+S', run: () => saveProject() },
];

/** Tek arama kutusu: nesneler (A/J2/17, W1-23, net, part no) ve komutlar. */
function Search() {
  const s = useStore();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const inp = useRef<HTMLInputElement>(null);
  const res = useMemo(() => (q.trim() && s.project ? idx().find(q, 30) : []), [q, s.project?.modelRev]);
  const cmds = useMemo(() => (q.trim() ? COMMANDS().filter((c) => c.label.toLocaleLowerCase('tr').includes(q.trim().toLocaleLowerCase('tr'))).slice(0, 5) : []), [q]);
  const all: ({ kind: 'obj'; e: SearchEntry } | { kind: 'cmd'; c: Cmd })[] = [...res.map((e) => ({ kind: 'obj' as const, e })), ...cmds.map((c) => ({ kind: 'cmd' as const, c }))];
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => { (window as any).__focusSearch = () => { inp.current?.focus(); inp.current?.select(); }; }, []);
  const go = (k: number) => { const x = all[k]; if (!x) return; if (x.kind === 'obj') goTo(x.e); else x.c.run(); setOpen(false); setQ(''); inp.current?.blur(); };
  return (
    <div class="search" role="combobox" aria-expanded={open && all.length > 0} aria-haspopup="listbox">
      <Icon n="search" />
      <input ref={inp} aria-label="Ara veya komut (Ctrl+K)" placeholder="Ara veya komut… (Ctrl+K)" value={q}
        onInput={(e) => { setQ((e.target as HTMLInputElement).value); setOpen(true); setI(0); setRect(inp.current!.getBoundingClientRect()); }}
        onFocus={() => { setOpen(true); setRect(inp.current!.getBoundingClientRect()); }} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { setI(Math.min(i + 1, all.length - 1)); e.preventDefault(); }
          else if (e.key === 'ArrowUp') { setI(Math.max(i - 1, 0)); e.preventDefault(); }
          else if (e.key === 'Enter') go(i);
          else if (e.key === 'Escape') { setQ(''); inp.current?.blur(); }
        }} />
      {open && q.trim() && rect && createPortal(
        <div class="menu results2" role="listbox" style={`left:${Math.min(rect.left, innerWidth - 440)}px;top:${rect.bottom + 4}px;width:${Math.max(rect.width, 420)}px`}>
          {all.length === 0 && <div class="empty">Sonuç yok</div>}
          {all.map((x, k) => (
            <div class="menu-item" role="option" aria-selected={k === i} onMouseDown={(e) => { e.preventDefault(); go(k); }}>
              {x.kind === 'obj' ? <><span class="t">{SEARCH_TYPE_LABEL[x.e.type]}</span><span class="l">{x.e.label}</span></> : <><span class="t">Komut</span><span class="l">{x.c.label}</span>{x.c.hint && <span class="menu-hint">{x.c.hint}</span>}</>}
            </div>
          ))}
        </div>, document.body)}
    </div>
  );
}

/** Arama sonucunu seç: ilgili görünümü aç ve nesneye odaklan. */
export function goTo(e: { id: string; type: string }) {
  const p = S.project!;
  const t = e.type as Sel['type'];
  if (t === 'pin' || t === 'connector') set({ view: 'units' });
  else if (t === 'harness') set({ view: 'harness' });
  else if (t === 'wire' || t === 'splice' || t === 'net' || t === 'branch') {
    set({ view: 'schema', schemaView: 'physical' });
    if (Object.keys(p.units).length > 80) {
      const hId = t === 'wire' ? p.wires[e.id]?.harnessId : t === 'splice' ? p.splices[e.id]?.harnessId : t === 'branch' ? p.harnessEnds[e.id]?.harnessId : undefined;
      if (hId) set({ schemaScope: { harnessId: hId } });
    }
  }
  select({ type: t, id: e.id }, { focus: true });
}

function Sidebar() {
  const s = useStore();
  const p = s.project!;
  const ix = idx();
  const [f, setF] = useState('');
  const fl = f.toLocaleLowerCase('tr');
  const units = ix.units.filter((u) => !fl || `${u.tag} ${u.name}`.toLocaleLowerCase('tr').includes(fl));
  const hs = ix.harnesses.filter((h) => !fl || `${h.code} ${h.name}`.toLocaleLowerCase('tr').includes(fl));
  const tpls = [...Object.values(p.templates), ...libraryTemplates().filter((t) => !p.templates[t.id])];
  const selUnitId = s.sel?.type === 'unit' ? s.sel.id : s.sel?.type === 'connector' ? p.connectors[s.sel.id]?.unitId : s.sel?.type === 'pin' ? p.connectors[p.pins[s.sel.id]?.connectorId]?.unitId : null;
  const addMenu = (el: Element) => openMenu(el, [
    { label: 'Unit', hint: 'boş', run: () => addUnitQuick() },
    { label: 'Umbilical', hint: 'harici sistem', run: () => { const u = act('Umbilical ekle', (w) => addSpecialUnit(w, 'umbilical')); if (u) select({ type: 'unit', id: u.id }); } },
    { label: 'Test Connector', run: () => { const u = act('Test Connector ekle', (w) => addSpecialUnit(w, 'test')); if (u) select({ type: 'unit', id: u.id }); } },
    ...(tpls.length ? [{ sep: true }, { head: 'Şablonlar' }, ...tpls.map((t) => ({ label: t.name, hint: `r${t.rev}`, run: () => { const u = act(`Şablondan unit: ${t.name}`, (w) => placeTemplate(w, t)); if (u) select({ type: 'unit', id: u.id }); } }))] : []),
    { sep: true }, { label: 'Başka projeden içe al…', run: importUnitsFlow },
  ], 240);
  const ctx = (e: MouseEvent, t: { unit?: string; node?: string }) => { e.preventDefault(); import('./actions').then((a) => openMenu({ x: e.clientX, y: e.clientY }, a.contextItems(t))); };
  return (
    <aside class={`side2 ${s.sidebarOpen ? '' : 'closed'}`} aria-label="Units ve kablajlar">
      <div class="filter"><input aria-label="Listeyi süz" placeholder="Süz…" value={f} onInput={(e) => setF((e.target as HTMLInputElement).value)} /></div>
      <div class="list">
        <h3><span>Units <em>{ix.units.length}</em></span><button class="btn ghost icon sm" aria-label="Ekle" title="Ekle" onClick={(e) => addMenu(e.currentTarget)}><Icon n="plus" /></button></h3>
        {units.map((u) => (
          <div class="item" role="button" tabIndex={0} aria-selected={selUnitId === u.id} onClick={() => select({ type: 'unit', id: u.id }, { focus: true })} onKeyDown={(e) => e.key === 'Enter' && select({ type: 'unit', id: u.id }, { focus: true })}
            onContextMenu={(e) => ctx(e as unknown as MouseEvent, { unit: u.id })}>
            <span class="tag">{u.tag}</span><span class="nm" title={u.name}>{u.name}</span>{u.role === 'umbilical' ? <span class="chip">umb</span> : u.role === 'test' ? <span class="chip">test</span> : <span class="cnt">{ix.connectors(u.id).length}</span>}
          </div>
        ))}
        {ix.units.length === 0 && <div class="empty small">Henüz unit yok. + ile ekleyin.</div>}
        <h3><span>Kablajlar <em>{ix.harnesses.length}</em></span></h3>
        {hs.map((h) => {
          const hi = ix.harnesses.indexOf(h);
          return (
            <div class="item" role="button" tabIndex={0} aria-selected={s.sel?.type === 'harness' && s.sel.id === h.id} onClick={() => select({ type: 'harness', id: h.id })} onKeyDown={(e) => e.key === 'Enter' && select({ type: 'harness', id: h.id })}
              onContextMenu={(e) => ctx(e as unknown as MouseEvent, { node: 'hub:' + h.id })}>
              <span class="sw" style={`background:${HARNESS_COLORS[hi % HARNESS_COLORS.length]}`} /><span class="tag">{h.code}</span><span class="nm" title={h.name}>{h.name}</span><span class="cnt">{ix.wiresOfHarness(h.id).length}</span>
            </div>
          );
        })}
        {ix.harnesses.length === 0 && <div class="empty small">Pinler bağlandığında kablaj oluşur.</div>}
      </div>
    </aside>
  );
}

let clipboard: { kind: 'unit'; template: any } | null = null;

function useGlobalKeys() {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t && ((t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'checkbox') || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      const mod = e.ctrlKey || e.metaKey;
      if (!S.project) return;
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); countOp('key', 'Ctrl+S'); saveProject(e.shiftKey); return; }
      if (mod && (e.key.toLowerCase() === 'k' || e.key.toLowerCase() === 'f')) { e.preventDefault(); countOp('key', 'Ctrl+K'); (window as any).__focusSearch?.(); return; }
      if (e.key === 'Escape') {
        if (S.menu) { set({ menu: null }); return; }
        if (S.dialog) { set({ dialog: null }); return; }
        if (S.preview) { set({ preview: null }); return; }
        if (S.connectFrom) { set({ connectFrom: null }); return; }
        if (S.multi.length) { set({ multi: [] }); return; }
        if (!typing && S.sel) { select(null); return; }
        if (!typing && S.checksPanel) { set({ checksPanel: false }); return; }
      }
      if (typing) return;
      if (!mod && !e.altKey && e.key >= '1' && e.key <= '4' && !S.dialog && !S.preview) { set({ view: STEPS[+e.key - 1].v }); return; }
      if (e.key === '?') { set({ dialog: { kind: 'help' } }); return; }
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); countOp('key', 'undo'); e.shiftKey ? redo() : undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); countOp('key', 'redo'); redo(); return; }
      if (mod && e.key.toLowerCase() === 'c' && S.sel?.type === 'unit') {
        import('../model/commands').then(({ unitToTemplate }) => { clipboard = { kind: 'unit', template: unitToTemplate(S.project!, S.sel!.id) }; toast('Unit kopyalandı. Ctrl+V ile yapıştırın.'); });
        return;
      }
      if (mod && e.key.toLowerCase() === 'v' && clipboard?.kind === 'unit') {
        e.preventDefault();
        const tt = clipboard.template;
        const u = act('Unit yapıştır', (w) => { const x = placeTemplate(w, { ...tt, id: 'clip' }); w.patch('units', x.id, { templateRef: undefined }); return x; });
        if (u) select({ type: 'unit', id: u.id });
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && S.view === 'schema' && S.multi.length > 1) { e.preventDefault(); countOp('key', 'Delete'); deleteTarget({ type: 'unit', id: S.multi[0], ids: [...S.multi] }); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel) { e.preventDefault(); countOp('key', 'Delete'); deleteTarget(S.sel); return; }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
}

function useOpCounter() {
  useEffect(() => {
    const click = (e: MouseEvent) => { const el = (e.target as HTMLElement).closest('button,[role=button],[role=option],[role=menuitem],select,a,g[data-unit],g[data-conn],g[data-edge],input[type=checkbox],td.rowh,.result'); if (el) countOp('click', (el.textContent ?? el.tagName).trim().slice(0, 24)); };
    const change = (e: Event) => { const el = e.target as HTMLElement; if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') countOp('field', (el as HTMLInputElement).name || el.getAttribute('aria-label') || 'alan'); };
    const paste = () => countOp('paste', 'yapıştır');
    window.addEventListener('click', click, true);
    window.addEventListener('change', change, true);
    window.addEventListener('paste', paste, true);
    return () => { window.removeEventListener('click', click, true); window.removeEventListener('change', change, true); window.removeEventListener('paste', paste, true); };
  }, []);
}

window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
window.addEventListener('drop', async (e) => {
  const f = e.dataTransfer?.files?.[0];
  if (!f || !/\.json$/i.test(f.name)) return;
  e.preventDefault();
  loadText(await f.text(), f.name);
});

// Kurum kütüphanesi IndexedDB'de (datasheet ve görünüm dosyaları localStorage sınırını aşar).
void initLibrary({
  load: async () => ((await idbGet('kv', 'catalogLib')) as { v?: unknown } | undefined)?.v as any,
  save: async (list) => { await idbPut('kv', { k: 'catalogLib', v: list }); },
});

render(<App />, document.getElementById('app')!);
