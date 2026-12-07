import { Txt } from './inputs';
import { useEffect, useRef, useState } from 'preact/hooks';
import { addConnector, addPins, applyGroup, generatePins, GROUP_PROFILES, PinInput, unitToTemplate, updateConnector, updatePins, updateUnit } from '../model/commands';
import { parseDecimal } from '../model/project';
import { Connector, Id, KIND_LABEL, Pin, PinState, SignalKind, STATE_LABEL, Unit } from '../model/types';
import { guessMapping, headerSignature, looksLikeHeader, parseDelimited, PIN_FIELD_LABEL, PinField, rowsToPins } from '../io/table';
import { KIND_STYLE } from '../drawing/sceneSvg';
import { act, idx, libraryTemplates, S, saveLibraryTemplate, select, set, toast, useStore } from './store';
import { addUnitQuick, importUnitsFlow } from './main';
import { Icon } from './icons';
import { newId } from '../model/project';

const OPT_COLS: { key: keyof Pin; label: string; num?: boolean }[] = [
  { key: 'direction', label: 'Yön' }, { key: 'protocol', label: 'Protokol' }, { key: 'channel', label: 'Kanal / dinlenen' },
  { key: 'pairGroup', label: 'Link / pair' }, { key: 'polarity', label: 'Polarite' }, { key: 'voltageMin', label: 'V min', num: true },
  { key: 'voltageMax', label: 'V maks', num: true }, { key: 'currentA', label: 'Akım (A)', num: true }, { key: 'func', label: 'İşlev' },
  { key: 'scope', label: 'Kapsam' }, { key: 'source', label: 'Kaynak' },
];
const COLS_KEY = 'demet.pinCols';
const pasteHandlers = new Map<Id, (e: ClipboardEvent) => void>();
const loadCols = (): string[] => { try { return JSON.parse(localStorage.getItem(COLS_KEY) ?? '[]'); } catch { return []; } };

export function UnitsView() {
  const s = useStore();
  const p = s.project!;
  const ix = idx();
  let unitId: Id | null = null;
  if (s.sel?.type === 'unit') unitId = s.sel.id;
  else if (s.sel?.type === 'connector') unitId = p.connectors[s.sel.id]?.unitId;
  else if (s.sel?.type === 'pin') unitId = p.connectors[p.pins[s.sel.id]?.connectorId]?.unitId;
  if (!ix.units.length) {
    return (
      <div class="uview"><div class="emptystate">
        <h2>Boş proje</h2>
        <p>Önce unit’leri ekleyin. Bir unit için ad yeterli; kimlik (A, B, C…) önerilir.</p>
        <div class="actions" style="justify-content:center">
          <button class="btn primary" onClick={addUnitQuick}><Icon n="plus" />Unit ekle</button>
          <button class="btn" onClick={importUnitsFlow}>Unit içe al</button>
          {libraryTemplates().length > 0 && <span class="muted small">veya kenar çubuğundaki + ile şablondan</span>}
        </div>
      </div></div>
    );
  }
  if (!unitId || !p.units[unitId]) {
    return (
      <div class="uview">
        <div class="uhead"><h2 style="margin:0;font-size:20px">Units</h2><button class="btn primary" onClick={addUnitQuick}><Icon n="plus" />Unit ekle</button></div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px">
          {ix.units.map((u) => (
            <div class="card" role="button" tabIndex={0} style="padding:12px 14px;cursor:pointer;margin:0" onClick={() => select({ type: 'unit', id: u.id })} onKeyDown={(e) => e.key === 'Enter' && select({ type: 'unit', id: u.id })}>
              <div style="font-weight:700;font-size:16px">{u.tag} <span style="font-weight:400">{u.name}</span></div>
              <div class="small muted">{ix.connectors(u.id).map((c) => `${c.label} (${ix.pins(c.id).length})`).join(' · ') || 'Connector yok'}</div>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return <UnitEditor unit={p.units[unitId]} key={unitId} />;
}

function UnitEditor({ unit }: { unit: Unit }) {
  const s = useStore();
  const p = s.project!;
  const ix = idx();
  const cons = ix.connectors(unit.id);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if ((window as any).__pendingFocus === 'unit-name') { (window as any).__pendingFocus = null; nameRef.current?.focus(); nameRef.current?.select(); }
  });
  const upd = (f: Partial<Unit>) => act('Unit düzenle', (w) => updateUnit(w, unit.id, f));
  const tpl = unit.templateRef ? (p.templates[unit.templateRef.templateId] ?? libraryTemplates().find((t) => t.id === unit.templateRef!.templateId)) : undefined;
  const newCon = () => {
    const c = act('Connector ekle', (w) => addConnector(w, unit.id));
    if (c) { (window as any).__pendingFocus = 'con-' + c.id; select({ type: 'connector', id: c.id }); }
  };
  return (
    <div class="uview">
      <div class="uhead">
        <div>
          <div class="small muted">Unit</div>
          <div style="display:flex;gap:6px;align-items:center">
            <Txt class="big tagin" aria-label="Unit kimliği" value={unit.tag} onCommit={(v: string) => upd({ tag: v })} />
            <Txt class="big" ref={nameRef} aria-label="Unit adı" value={unit.name} size={Math.max(10, unit.name.length + 2)}
              onCommit={(v: string) => upd({ name: v })}
              onKeyDown={(e) => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); if (!cons.length) setTimeout(newCon, 0); } }} />
          </div>
        </div>
        <div class="actions">
          <button class="btn primary" onClick={newCon}><Icon n="plus" />Connector ekle</button>
          <button class="btn" onClick={() => {
            const t = unitToTemplate(p, unit.id, unit.name, tpl);
            act('Şablon olarak kaydet', (w) => { w.put('templates', t); w.patch('units', unit.id, { templateRef: { templateId: t.id, rev: t.rev } }); });
            saveLibraryTemplate(t);
            toast(`Şablon kaydedildi: ${t.name} r${t.rev} (bu proje ve tarayıcı kütüphanesi)`);
          }}>Şablon olarak kaydet</button>
          {tpl && tpl.rev !== unit.templateRef!.rev && <button class="btn" onClick={() => set({ dialog: { kind: 'templateDiff', unitId: unit.id, template: tpl } })}>Şablon r{tpl.rev} farkını göster</button>}
        </div>
      </div>
      <details class="more">
        <summary>Ayrıntılar (alt sistem, model, parça no, üretici, revizyon, datasheet)</summary>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:4px 20px;max-width:900px">
          <div class="field"><label for="u-sub">Alt sistem</label>
            <select id="u-sub" value={unit.subsystemId ?? ''} onChange={(e) => {
              const v = (e.target as HTMLSelectElement).value;
              if (v === '__new') { const n = prompt('Alt sistem adı'); if (n) act('Alt sistem', (w) => { const sId = newId('sub'); w.put('subsystems', { id: sId, name: n }); updateUnit(w, unit.id, { subsystemId: sId }); }); }
              else upd({ subsystemId: v || undefined });
            }}>
              <option value="">—</option>
              {Object.values(p.subsystems).map((x) => <option value={x.id}>{x.name}</option>)}
              <option value="__new">+ Yeni alt sistem…</option>
            </select></div>
          {([['model', 'Model'], ['partNumber', 'Parça no'], ['manufacturer', 'Üretici'], ['revision', 'Revizyon'], ['datasheet', 'Datasheet/ister']] as [keyof Unit, string][]).map(([k, l]) => (
            <div class="field"><label for={'u-' + k}>{l}</label><Txt id={'u-' + k} value={(unit[k] as string) ?? ''} onCommit={(v: string) => upd({ [k]: v || undefined } as Partial<Unit>)} /></div>
          ))}
        </div>
        {unit.sourceRef && <div class="small muted">Kaynak: {unit.sourceRef}</div>}
      </details>
      {cons.length === 0 && <div class="card" style="padding:20px;text-align:center" ><div class="muted">Bu unit’te connector yok.</div><div class="actions" style="justify-content:center;margin-top:10px"><button class="btn primary" onClick={newCon}><Icon n="plus" />Connector ekle</button></div></div>}
      {cons.map((c) => <ConnectorCard con={c} key={c.id} />)}
    </div>
  );
}

function ConnectorCard({ con }: { con: Connector }) {
  const s = useStore();
  const p = s.project!;
  const ix = idx();
  const pins = ix.pins(con.id);
  const [n, setN] = useState('');
  const labelRef = useRef<HTMLInputElement>(null);
  const countRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if ((window as any).__pendingFocus === 'con-' + con.id) { (window as any).__pendingFocus = null; countRef.current?.focus(); labelRef.current?.scrollIntoView({ block: 'nearest' }); }
  });
  const dev = con.catalogPartId ? p.catalog[con.catalogPartId] : undefined;
  const mate = con.matingPartId ? p.catalog[con.matingPartId] : undefined;
  const isSel = s.sel?.type === 'connector' && s.sel.id === con.id;
  const addN = () => {
    const k = parseInt(n, 10);
    if (!(k > 0 && k <= 500)) { toast('1–500 arası bir pin sayısı girin.', 'warn'); return; }
    const start = pins.length ? Math.max(...pins.map((x) => parseInt(x.cavity, 10) || 0)) + 1 : 1;
    act(`${k} pin ekle`, (w) => generatePins(w, con.id, k, start));
    setN('');
    setTimeout(() => (document.querySelector(`[data-con="${con.id}"] input[data-col="signal"]`) as HTMLInputElement)?.focus(), 0);
  };
  return (
    <section class="card" data-con={con.id} style={isSel ? 'border-color:var(--primary)' : ''} aria-label={`Connector ${con.label}`} onPaste={(e) => pasteHandlers.get(con.id)?.(e as unknown as ClipboardEvent)}>
      <div class="card-h">
        <Txt class="cl" ref={labelRef} aria-label="Connector etiketi" value={con.label} onCommit={(v: string) => act('Connector düzenle', (w) => updateConnector(w, con.id, { label: v }))} onFocus={() => select({ type: 'connector', id: con.id })} />
        <span class="chip">{pins.length} pin</span>
        <button class="btn sm ghost" onClick={() => set({ dialog: { kind: 'catalog', connectorId: con.id, field: 'catalogPartId' } })} title="Device side katalog parçası">{dev ? dev.partNumber : 'Device part seç'}</button>
        <button class="btn sm ghost" onClick={() => set({ dialog: { kind: 'catalog', connectorId: con.id, field: 'matingPartId' } })} title="Kablaj mating part’ı">{mate ? `Eş: ${mate.partNumber}` : 'Mating part seç'}</button>
        <span style="flex:1" />
        <form style="display:flex;gap:6px" onSubmit={(e) => { e.preventDefault(); addN(); }}>
          <input ref={countRef} aria-label="Eklenecek pin sayısı" placeholder="Pin sayısı" inputMode="numeric" value={n} onInput={(e) => setN((e.target as HTMLInputElement).value)} style="width:96px;height:30px;border:1px solid var(--border);border-radius:6px;padding:0 8px" />
          <button class="btn sm" type="submit">Pin ekle</button>
        </form>
        <button class="btn sm" onClick={() => { select({ type: 'connector', id: con.id }); set({ dialog: { kind: 'pickConnector', sourceId: con.id } }); }}><Icon n="link" />Bağla…</button>
      </div>
      <PinTable con={con} pins={pins} />
    </section>
  );
}

function PinTable({ con, pins }: { con: Connector; pins: Pin[] }) {
  const s = useStore();
  const ix = idx();
  const [cols, setCols] = useState<string[]>(loadCols());
  const [showCols, setShowCols] = useState(false);
  const [scroll, setScroll] = useState(0);
  const anchor = useRef<number>(-1);
  const selIds = s.sel?.type === 'pin' ? new Set(s.sel.ids?.length ? s.sel.ids : [s.sel.id]) : new Set<string>();
  const selInThis = pins.filter((x) => selIds.has(x.id));
  const visCols = OPT_COLS.filter((c) => cols.includes(c.key as string));
  const toggleCol = (k: string) => { const nx = cols.includes(k) ? cols.filter((x) => x !== k) : [...cols, k]; setCols(nx); try { localStorage.setItem(COLS_KEY, JSON.stringify(nx)); } catch { /* */ } };
  const rowH = 33, viewH = 440;
  const virtual = pins.length > 150;
  const start = virtual ? Math.max(0, Math.floor(scroll / rowH) - 10) : 0;
  const end = virtual ? Math.min(pins.length, Math.ceil((scroll + viewH) / rowH) + 10) : pins.length;
  const commit = (pin: Pin, key: keyof Pin, raw: string) => {
    let v: any = raw;
    if (['voltageMin', 'voltageMax', 'currentA'].includes(key as string)) v = parseDecimal(raw);
    if (key === 'cavity' && !raw.trim()) { toast('Pin numarası boş olamaz.', 'warn'); return; }
    if ((pin as any)[key] === v || ((pin as any)[key] ?? '') === v) return;
    act('Pin düzenle', (w) => updatePins(w, [pin.id], { [key]: v === '' ? undefined : v } as Partial<Pin>));
  };
  const clickRow = (e: MouseEvent, i: number) => {
    const id = pins[i].id;
    if (e.shiftKey && anchor.current >= 0) {
      const [a, b] = [Math.min(anchor.current, i), Math.max(anchor.current, i)];
      select({ type: 'pin', id, ids: pins.slice(a, b + 1).map((x) => x.id) });
    } else if (e.ctrlKey || e.metaKey) {
      const set2 = new Set(selIds); set2.has(id) ? set2.delete(id) : set2.add(id);
      select({ type: 'pin', id, ids: [...set2] }); anchor.current = i;
    } else { select({ type: 'pin', id, ids: [id] }); anchor.current = i; }
  };
  const onPaste = (e: ClipboardEvent) => {
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (!text.includes('\t') && !text.includes('\n')) return; // tek hücre: varsayılan yapıştırma
    e.preventDefault();
    const rows = parseDelimited(text);
    if (!rows.length) return;
    if (looksLikeHeader(rows[0])) { set({ dialog: { kind: 'paste', connectorId: con.id, rows } }); return; }
    // başlıksız: odaklı hücreden itibaren görünen sütun sırasıyla
    const el = document.activeElement as HTMLElement;
    const r0 = Number(el?.dataset?.row ?? pins.length), c0 = el?.dataset?.col ?? 'cavity';
    const order = ['cavity', 'signal', 'kind', ...visCols.map((c) => c.key as string)];
    const ci = Math.max(0, order.indexOf(c0));
    const mapping = order.slice(ci, ci + rows[0].length) as PinField[];
    if (!mapping.includes('cavity')) {
      // mevcut satırlara yaz: pin yuvasını satırdan al
      const res = rowsToPins(rows.map((r, k) => [pins[r0 + k]?.cavity ?? String(r0 + k + 1), ...r]), ['cavity', ...mapping] as PinField[]);
      act(`Yapıştır: ${rows.length} satır`, (w) => addPins(w, con.id, res.pins));
      if (res.errors.length) toast(`${res.errors.length} satır uyarısı: ${res.errors[0].message}`, 'warn'); else toast(`${rows.length} satır yapıştırıldı. Geri almak için Ctrl+Z.`);
    } else {
      const res = rowsToPins(rows, mapping);
      act(`Yapıştır: ${rows.length} satır`, (w) => addPins(w, con.id, res.pins));
      toast(`${res.pins.length} pin yapıştırıldı${res.errors.length ? `, ${res.errors.length} uyarı` : ''}. Geri almak için Ctrl+Z.`, res.errors.length ? 'warn' : 'ok');
    }
  };
  const moveFocus = (e: KeyboardEvent, i: number, col: string) => {
    if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey)) {
      e.preventDefault(); (e.target as HTMLInputElement).blur();
      setTimeout(() => (document.querySelector(`[data-con="${con.id}"] [data-row="${i + 1}"][data-col="${col}"]`) as HTMLElement)?.focus(), 0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault(); (e.target as HTMLInputElement).blur();
      setTimeout(() => (document.querySelector(`[data-con="${con.id}"] [data-row="${i - 1}"][data-col="${col}"]`) as HTMLElement)?.focus(), 0);
    }
  };
  pasteHandlers.set(con.id, onPaste);
  return (
    <div>
      {selInThis.length > 1 && <BulkBar ids={selInThis.map((x) => x.id)} />}
      <div style="display:flex;gap:8px;align-items:center;padding:6px 14px" class="small muted">
        <span>Excel’den satır ve sütun yapıştırabilirsiniz (başlıklı veya başlıksız). Satır seçimi: sol sütun, Shift/Ctrl ile çoklu.</span>
        <span style="flex:1" />
        <span style="position:relative">
          <button class="btn sm ghost" aria-expanded={showCols} onClick={() => setShowCols(!showCols)}>Sütunlar ▾</button>
          {showCols && (
            <div class="results" style="right:0;left:auto;min-width:200px;padding:6px">
              {OPT_COLS.map((c) => <label class="result" style="gap:8px"><input type="checkbox" checked={cols.includes(c.key as string)} onChange={() => toggleCol(c.key as string)} />{c.label}</label>)}
            </div>
          )}
        </span>
      </div>
      {pins.length === 0 ? <div class="empty small" style="padding:8px 14px 16px">Pin yok. Üstten pin sayısı girin veya tabloyu buraya yapıştırın (Ctrl+V).
        <input aria-label="Yapıştırma alanı" placeholder="Buraya yapıştırın" style="margin-left:8px;height:30px;border:1px dashed var(--border-strong);border-radius:6px;padding:0 8px" /></div> : (
        <div class="pscroll" onScroll={(e) => setScroll((e.target as HTMLElement).scrollTop)} style={virtual ? `height:${viewH}px` : ''}>
          <table class="ptable" role="grid" aria-label={`${ix.connectorPath(con.id)} pin tablosu`} aria-rowcount={pins.length}>
            <thead><tr><th aria-label="Seç" /><th style="width:72px">Pin</th><th>Sinyal</th><th style="width:150px">Tür</th><th style="width:180px">Bağlantı durumu</th>{visCols.map((c) => <th>{c.label}</th>)}</tr></thead>
            <tbody>
              {virtual && start > 0 && <tr style={`height:${start * rowH}px`}><td colSpan={5 + visCols.length} /></tr>}
              {pins.slice(start, end).map((pin, k) => {
                const i = start + k;
                const st = ix.pinStatus(pin.id);
                const others = st === 'connected' ? ix.counterparts(pin.id) : [];
                return (
                  <tr aria-selected={selIds.has(pin.id)} key={pin.id}>
                    <td class="rowh" onClick={(e) => clickRow(e as unknown as MouseEvent, i)} title="Satırı seç">{selIds.has(pin.id) ? '■' : '□'}</td>
                    <td><Txt data-row={i} data-col="cavity" aria-label={`Pin ${pin.cavity} numara`} value={pin.cavity} onCommit={(v: string) => commit(pin, 'cavity', v)} onKeyDown={(e) => moveFocus(e, i, 'cavity')} onFocus={() => !selIds.has(pin.id) && select({ type: 'pin', id: pin.id, ids: [pin.id] })} /></td>
                    <td><Txt data-row={i} data-col="signal" aria-label={`Pin ${pin.cavity} sinyal`} value={pin.signal} onCommit={(v: string) => commit(pin, 'signal', v)} onKeyDown={(e) => moveFocus(e, i, 'signal')} onFocus={() => !selIds.has(pin.id) && select({ type: 'pin', id: pin.id, ids: [pin.id] })} /></td>
                    <td><select data-row={i} data-col="kind" aria-label={`Pin ${pin.cavity} tür`} value={pin.kind} onChange={(e) => commit(pin, 'kind', (e.target as HTMLSelectElement).value)}>
                      {(Object.keys(KIND_LABEL) as SignalKind[]).map((k) => <option value={k}>{KIND_STYLE[k].tag} · {KIND_LABEL[k]}</option>)}
                    </select></td>
                    <td>
                      {st === 'connected'
                        ? <button class="pinst connected" style="cursor:pointer" title={`Karşı ucu göster: ${others.map((o) => ix.pinPath(o)).join(', ')}`} onClick={() => others[0] && select({ type: 'pin', id: others[0], ids: [others[0]] }, { focus: true })}>Bağlı → {others.map((o) => ix.pinPath(o)).join(', ')}</button>
                        : <select class={`pinst ${st}`} aria-label={`Pin ${pin.cavity} durum`} value={st} onChange={(e) => commit(pin, 'state', (e.target as HTMLSelectElement).value as PinState)}>
                          {(['open', 'reserved', 'nc'] as PinState[]).map((x) => <option value={x}>{STATE_LABEL[x]}</option>)}
                        </select>}
                    </td>
                    {visCols.map((c) => (
                      <td>
                        {c.key === 'direction' ? <select aria-label="Yön" value={pin.direction ?? 'unknown'} onChange={(e) => commit(pin, 'direction', (e.target as HTMLSelectElement).value)}><option value="unknown">—</option><option value="in">Giriş</option><option value="out">Çıkış</option><option value="bidir">Çift yönlü</option></select>
                          : c.key === 'polarity' ? <select aria-label="Polarite" value={pin.polarity ?? ''} onChange={(e) => commit(pin, 'polarity', (e.target as HTMLSelectElement).value)}><option value="">—</option><option value="+">+</option><option value="-">−</option></select>
                          : c.key === 'scope' ? <select aria-label="Kapsam" value={pin.scope ?? 'operational'} onChange={(e) => commit(pin, 'scope', (e.target as HTMLSelectElement).value)}><option value="operational">İşletim</option><option value="test">Test</option></select>
                          : <Txt data-row={i} data-col={c.key as string} aria-label={c.label} value={c.num ? (pin[c.key] === null || pin[c.key] === undefined ? '' : String(pin[c.key]).replace('.', ',')) : (pin[c.key] as string) ?? ''} onCommit={(v: string) => commit(pin, c.key, v)} onKeyDown={(e) => moveFocus(e, i, c.key as string)} />}
                      </td>
                    ))}
                  </tr>
                );
              })}
              {virtual && end < pins.length && <tr style={`height:${(pins.length - end) * rowH}px`}><td colSpan={5 + visCols.length} /></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function BulkBar({ ids }: { ids: Id[] }) {
  const [prof, setProf] = useState('0');
  const [ch, setCh] = useState('1');
  const [pat, setPat] = useState('');
  return (
    <div class="bulk" role="toolbar" aria-label="Toplu işlem">
      <b>{ids.length} pin seçili</b>
      <select aria-label="Tür ata" onChange={(e) => { const v = (e.target as HTMLSelectElement).value; if (v) act('Toplu tür', (w) => updatePins(w, ids, { kind: v as SignalKind })); (e.target as HTMLSelectElement).value = ''; }}>
        <option value="">Tür ata…</option>{(Object.keys(KIND_LABEL) as SignalKind[]).map((k) => <option value={k}>{KIND_LABEL[k]}</option>)}
      </select>
      <select aria-label="Durum ata" onChange={(e) => { const v = (e.target as HTMLSelectElement).value; if (v) act('Toplu durum', (w) => updatePins(w, ids, { state: v as PinState })); (e.target as HTMLSelectElement).value = ''; }}>
        <option value="">Durum ata…</option>{(['open', 'reserved', 'nc'] as PinState[]).map((k) => <option value={k}>{STATE_LABEL[k]}</option>)}
      </select>
      <span style="display:inline-flex;gap:4px;align-items:center">
        <select aria-label="Grup profili" value={prof} onChange={(e) => setProf((e.target as HTMLSelectElement).value)}>{GROUP_PROFILES.map((g, i) => <option value={i}>{g.name}</option>)}</select>
        <input aria-label="Kanal veya RS-422 bağ adı" placeholder="Bağ: FC-IMU" value={ch} onInput={(e) => setCh((e.target as HTMLInputElement).value)} style="width:110px;height:30px;border:1px solid var(--border);border-radius:6px;padding:0 6px" />
        <button class="btn sm" title="Seçili pinlere sırayla uygular; gerçek pin sırası sizin seçiminizdir" onClick={() => act(`Grup uygula: ${GROUP_PROFILES[+prof].name}`, (w) => applyGroup(w, ids, GROUP_PROFILES[+prof], ch))}>Grubu uygula</button>
      </span>
      <span style="display:inline-flex;gap:4px;align-items:center">
        <input aria-label="Sinyal etiketi deseni" placeholder="Etiket: DISC_{n}" value={pat} onInput={(e) => setPat((e.target as HTMLInputElement).value)} style="width:140px;height:30px;border:1px solid var(--border);border-radius:6px;padding:0 6px" />
        <button class="btn sm" disabled={!pat} onClick={() => act('Toplu etiket', (w) => ids.forEach((id, i) => w.patch('pins', id, { signal: pat.replace('{n}', String(i + 1)) })))}>Etiketle</button>
      </span>
    </div>
  );
}

/** Başlıklı yapıştırma: alan eşleme (kaydedilir ve sonraki içe aktarımlarda kullanılır). */
export function PasteMapping({ connectorId, rows }: { connectorId: Id; rows: string[][] }) {
  const p = S.project!;
  const sig = headerSignature(rows[0]);
  const saved = p.settings.importMappings[sig] as unknown as PinField[] | undefined;
  const [map, setMap] = useState<PinField[]>(saved ?? guessMapping(rows[0]));
  const res = rowsToPins(rows.slice(1), map);
  return (
    <>
      <div class="dlg-b">
        <p class="small muted">{saved ? 'Bu başlık düzeni için kayıtlı eşleme kullanılıyor.' : 'Sütunları pin alanlarıyla eşleyin. Eşleme bu proje için kaydedilir.'}</p>
        <div style="overflow:auto">
          <table class="maptable">
            <thead><tr>{rows[0].map((h, i) => (
              <th><div>{h}</div><select aria-label={`${h} sütunu`} value={map[i]} onChange={(e) => { const m = [...map]; m[i] = (e.target as HTMLSelectElement).value as PinField; setMap(m); }}>
                <option value="">— aktarma —</option>{Object.entries(PIN_FIELD_LABEL).map(([k, l]) => <option value={k}>{l}</option>)}
              </select></th>
            ))}</tr></thead>
            <tbody>{rows.slice(1, 9).map((r) => <tr>{r.map((c) => <td>{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
        <p class="small">{res.pins.length} pin aktarılacak{rows.length > 9 ? ` (önizlemede ilk 8 satır)` : ''}.</p>
        {res.errors.slice(0, 8).map((e) => <div class="finding">Satır {e.row}: {e.message}</div>)}
      </div>
      <div class="dlg-f">
        <button class="btn" onClick={() => set({ dialog: null })}>Vazgeç</button>
        <button class="btn primary" disabled={!map.includes('cavity')} onClick={() => {
          act(`Tablo içe al: ${res.pins.length} pin`, (w) => {
            addPins(w, connectorId, res.pins as PinInput[]);
            w.meta('settings', { ...p.settings, importMappings: { ...p.settings.importMappings, [sig]: map as unknown as Record<string, string> } });
          });
          set({ dialog: null });
          toast(`${res.pins.length} pin içe alındı. Tek adımda geri almak için Ctrl+Z.`);
        }}>İçe al</button>
      </div>
    </>
  );
}
