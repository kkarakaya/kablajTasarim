import { Txt } from './inputs';
import { addConnector, rewireEnd, sortedPinIds, updateWire } from '../model/commands';
import { formatLength, modelHash, parseDecimal } from '../model/project';
import { Harness, HarnessEnd, Id, KIND_LABEL, STATE_LABEL, Wire } from '../model/types';
import { checkPair } from '../rules/check';
import { effectiveStatus, openItems } from '../rules/production';
import { act, idx, openMenu, peek, S, sceneRef, select, selectBack, set, toast, undo, useStore } from './store';
import { useState } from 'preact/hooks';
import { addUnitQuick } from './main';
import { downloadDocPackage } from './Preview';
import { Icon } from './icons';
import { deleteTarget, saveAsTemplate } from './actions';
import { attachFile, detachFile, downloadFile, viewFile } from './files';
import { connectorMate, mateCompat } from '../rules/mating';

/** Inspector içinden gidilen seçim: Geri düğmesi önceki sayfaya döner */
const nav = (sel: Parameters<typeof select>[0], opts: { focus?: boolean } = {}) => select(sel, { ...opts, push: true });

export function primaryAction(): { label: string; run: () => void } | null {
  const p = S.project; if (!p) return null;
  const sel = S.sel;
  const ix = idx();
  if (!sel) {
    if (!ix.units.length) return { label: 'Unit ekle', run: addUnitQuick };
    if (ix.units.length >= 2 && Object.keys(p.wires).length === 0) return { label: 'Otomatik bağla', run: () => set({ dialog: { kind: 'autoConnect' } }) };
    if (ix.harnesses.length) return { label: 'Doküman paketi', run: () => downloadDocPackage() };
    if (S.view === 'schema') return { label: 'Mimariyi dışa aktar', run: () => set({ preview: { kind: 'arch' } }) };
    return { label: 'Unit ekle', run: addUnitQuick };
  }
  switch (sel.type) {
    case 'unit': return { label: 'Connector ekle', run: () => { const c = act('Connector ekle', (w) => addConnector(w, sel.id)); if (c) { (window as any).__pendingFocus = 'con-' + c.id; set({ view: 'units' }); select({ type: 'connector', id: c.id }); } } };
    case 'connector': return { label: 'Bağla…', run: () => set({ dialog: { kind: 'pickConnector', sourceId: sel.id } }) };
    case 'pin': return ix.pinStatus(sel.id) === 'connected' ? { label: 'Karşı ucu göster', run: () => showCounterpart(sel.id) } : { label: 'Bağla…', run: () => set({ dialog: { kind: 'connectPin', pinId: sel.id } }) };
    case 'wire': return { label: 'Uçları izle', run: () => traceWire(sel.id) };
    case 'harness': return { label: 'Drawing', run: () => set({ preview: { kind: 'harness', id: sel.id } }) };
    case 'branch': { const e = p.harnessEnds[sel.id]; return e ? { label: 'Drawing’de göster', run: () => set({ preview: { kind: 'harness', id: e.harnessId, focus: sel.id } }) } : null; }
    case 'splice': { const sp = p.splices[sel.id]; return sp ? { label: 'Drawing’de göster', run: () => set({ preview: { kind: 'harness', id: sp.harnessId, focus: sel.id } }) } : null; }
    case 'edge': return { label: 'Mimariyi dışa aktar', run: () => set({ preview: { kind: 'arch' } }) };
    default: return null;
  }
}

export function showCounterpart(pinId: Id) {
  const o = idx().counterparts(pinId);
  if (!o.length) { toast('Bu pinin karşı ucu yok.', 'warn'); return; }
  select({ type: 'pin', id: o[0], ids: [o[0]] }, { focus: true });
  if (o.length > 1) toast(`${o.length} karşı uç var (splice üzerinden): ${o.map((x) => idx().pinPath(x)).join(', ')}`);
}

export function traceWire(wireId: Id) {
  set({ view: 'schema', schemaView: 'physical' });
  select({ type: 'wire', id: wireId }, { focus: true });
}

const Field = ({ label, value, onChange, placeholder, id, type = 'text' }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; id: string; type?: string }) => (
  <div class="field"><label for={id}>{label}</label><Txt id={id} type={type} value={value} placeholder={placeholder} onCommit={(v: string) => onChange(v)} /></div>
);

export function Inspector() {
  const s = useStore();
  const p = s.project!;
  const sel = s.sel!;
  const ix = idx();
  const close = <>
    <button class="btn insp-close" title="Kapat (Esc)" aria-label="Paneli kapat (Esc)" onClick={() => select(null)}><Icon n="close" /></button>
    {s.selBack.length > 0 && <button class="btn insp-back" title="Önceki sayfaya dön" aria-label="Geri" onClick={selectBack}><Icon n="back" /><span>Geri</span></button>}
  </>;
  const body = (() => {
    switch (sel.type) {
      case 'unit': {
        const u = p.units[sel.id]; if (!u) return null;
        return (<>
          <div class="insp-h">{close}<div class="kind">Unit</div><div class="title">{u.tag} · {u.name}</div>{u.templateRef && <div class="small muted">Şablon r{u.templateRef.rev}</div>}</div>
          <div class="insp-s"><h4>Connector’lar</h4>
            {ix.connectors(u.id).map((c) => <div class="linkrow" role="button" tabIndex={0} onClick={() => nav({ type: 'connector', id: c.id })} onMouseEnter={() => peek({ type: 'connector', id: c.id })} onMouseLeave={() => peek(null)}><b>{c.label}</b><span class="small muted">{ix.pins(c.id).length} pin · {ix.pins(c.id).filter((x) => ix.pinStatus(x.id) === 'connected').length} bağlı</span></div>)}
            {!ix.connectors(u.id).length && <div class="small muted">Henüz connector yok.</div>}
          </div>
          <Attachments kind="unit" id={u.id} />
          <div class="insp-s actions"><button class="btn primary" onClick={() => set({ view: 'units' })}>Düzenle</button><button class="btn" onClick={() => saveAsTemplate(u.id)}>Şablon olarak kaydet</button><button class="btn danger" onClick={() => deleteTarget({ type: 'unit', id: u.id })}>Sil</button></div>
        </>);
      }
      case 'connector': {
        const c = p.connectors[sel.id]; if (!c) return null;
        const pins = ix.pins(c.id);
        const cnt = (st: string) => pins.filter((x) => ix.pinStatus(x.id) === st).length;
        const dev = c.catalogPartId ? p.catalog[c.catalogPartId] : undefined, mate = c.matingPartId ? p.catalog[c.matingPartId] : undefined;
        return (<>
          <div class="insp-h">{close}<div class="kind">Connector</div><div class="title">{ix.connectorPath(c.id)}</div></div>
          <div class="insp-s"><h4>Pinler</h4><div class="actions"><span class="chip ok">{cnt('connected')} bağlı</span><span class="chip">{cnt('open')} açık</span><span class="chip warn">{cnt('reserved')} ayrılmış</span><span class="chip">{cnt('nc')} NC</span></div></div>
          <div class="insp-s"><h4>Parça</h4>
            <div class="linkrow" onClick={() => set({ dialog: { kind: 'catalog', connectorId: c.id, field: 'catalogPartId' } })}><span>Device side</span><span class="small">{dev?.partNumber ?? 'seçilmedi'}</span></div>
            <div class="linkrow" onClick={() => set({ dialog: { kind: 'catalog', connectorId: c.id, field: 'matingPartId' } })}><span>Kablaj mating part’ı</span><span class="small">{mate?.partNumber ?? 'seçilmedi'}</span></div>
            {(dev || mate) && <div class="small muted" style="margin-top:4px">{[dev && `${dev.pinCount ?? '?'} pin`, (mate ?? dev)?.contactSize && `#${(mate ?? dev)!.contactSize}`, (mate ?? dev)?.awgMin && `AWG ${(mate ?? dev)!.awgMin}–${(mate ?? dev)!.awgMax}`, dev?.gender && `cihaz ${dev.gender}`, dev?.shellType].filter(Boolean).join(' · ')}</div>}
            <MateBadge connectorId={c.id} />
            {mate && <VerChips part={mate} />}
          </div>
          <Attachments kind="connector" id={c.id} />
          <div class="insp-s"><h4>Kablajlar</h4>{(ix.endsByConnector.get(c.id) ?? []).map((e) => <div class="linkrow" onClick={() => nav({ type: 'branch', id: e.id })} onMouseEnter={() => peek({ type: 'branch', id: e.id })} onMouseLeave={() => peek(null)}><span>{p.harnesses[e.harnessId]?.code}/{e.branchCode}</span><span class="small muted">{e.harnessLabel}</span></div>)}
            {!(ix.endsByConnector.get(c.id) ?? []).length && <div class="small muted">Bağlı kablaj yok.</div>}</div>
          <div class="insp-s actions">
            <button class="btn primary" onClick={() => set({ view: 'units' })}>Pinleri düzenle</button>
            <button class="btn danger" onClick={() => deleteTarget({ type: 'connector', id: c.id })}>Sil</button>
            <button class="btn" onClick={() => { set({ connectFrom: c.id, view: 'schema' }); toast('Hedef connector’ı şemada tıklayın veya sürükleyin. Esc iptal.'); }}><Icon n="link" />Şemada bağla</button>
          </div>
        </>);
      }
      case 'pin': {
        const pin = p.pins[sel.id]; if (!pin) return null;
        const ws = ix.wiresOfPin(pin.id);
        const others = ix.counterparts(pin.id);
        const st = ix.pinStatus(pin.id);
        return (<>
          <div class="insp-h">{close}<div class="kind">Pin{sel.ids && sel.ids.length > 1 ? ` · ${sel.ids.length} seçili` : ''}</div><div class="title">{ix.pinPath(pin.id)}</div><div class="small">{pin.signal || '—'} · {KIND_LABEL[pin.kind]} · {STATE_LABEL[st]}</div></div>
          <div class="insp-s"><h4>Karşı uçlar</h4>
            {others.map((o) => <div class="linkrow" role="button" tabIndex={0} onClick={() => nav({ type: 'pin', id: o, ids: [o] }, { focus: true })} onMouseEnter={() => peek({ type: 'pin', id: o, ids: [o] })} onMouseLeave={() => peek(null)}><b>{ix.pinPath(o)}</b><span class="small muted">{p.pins[o].signal}</span></div>)}
            {!others.length && <div class="small muted">Bağlı değil.</div>}
          </div>
          {ws.length > 0 && <div class="insp-s"><h4>Wire’lar</h4>{ws.map((w) => <div class="linkrow" onClick={() => nav({ type: 'wire', id: w.id })} onMouseEnter={() => peek({ type: 'wire', id: w.id })} onMouseLeave={() => peek(null)}><b>{ix.wireCode(w)}</b><span class="small muted">{ix.endPath(w.a)} → {ix.endPath(w.b)}</span></div>)}</div>}
          <div class="insp-s"><h4>Ayrıntı</h4><div class="small muted">
            {pin.protocol && <div>Protokol: {pin.protocol}{pin.channel ? ` · kanal ${pin.channel}` : ''}</div>}
            {pin.polarity && <div>Polarite: {pin.polarity}</div>}
            {pin.direction && pin.direction !== 'unknown' && <div>Yön: {{ in: 'Giriş', out: 'Çıkış', bidir: 'Çift yönlü' }[pin.direction]}</div>}
            {pin.currentA !== undefined && <div>Akım: {pin.currentA === null ? 'eksik' : `${pin.currentA} A`}</div>}
            {(pin.voltageMin !== undefined || pin.voltageMax !== undefined) && <div>Gerilim: {pin.voltageMin ?? '—'} … {pin.voltageMax ?? '—'} V</div>}
          </div></div>
          <div class="insp-s actions">
            {others.length > 0 && <button class="btn" onClick={() => showCounterpart(pin.id)}>Karşı ucu göster</button>}
            <button class="btn" onClick={() => set({ dialog: { kind: 'connectPin', pinId: pin.id } })}><Icon n="link" />Bağla…</button>
            {ws[0] && <button class="btn" onClick={() => traceWire(ws[0].id)}><Icon n="trace" />Şemada izle</button>}
          </div>
        </>);
      }
      case 'wire': return <WireInspector id={sel.id} close={close} />;
      case 'harness': return <HarnessInspector h={p.harnesses[sel.id]} close={close} />;
      case 'branch': return <BranchInspector e={p.harnessEnds[sel.id]} close={close} />;
      case 'splice': {
        const sp = p.splices[sel.id]; if (!sp) return null;
        const ws = Object.values(p.wires).filter((w) => [w.a, w.b].some((e) => e.kind === 'splice' && e.spliceId === sp.id)).sort((a, b) => a.number - b.number);
        return (<>
          <div class="insp-h">{close}<div class="kind">Splice</div><div class="title">{p.harnesses[sp.harnessId]?.code}/{sp.code}</div><div class="small muted">Net: {ws[0] ? p.nets[ws[0].netId]?.label : '—'}</div></div>
          <div class="insp-s"><h4>Segmentler ({ws.length})</h4>{ws.map((w) => <div class="linkrow" onClick={() => nav({ type: 'wire', id: w.id })} onMouseEnter={() => peek({ type: 'wire', id: w.id })} onMouseLeave={() => peek(null)}><b>{ix.wireCode(w)}</b><span class="small muted">{ix.endPath(w.a)} → {ix.endPath(w.b)}</span></div>)}</div>
          <div class="insp-s actions"><button class="btn" onClick={() => set({ preview: { kind: 'harness', id: sp.harnessId, focus: sp.id } })}><Icon n="doc" />Drawing’de göster</button></div>
        </>);
      }
      case 'edge': {
        const parts = sel.id.split('|');
        const wires = Object.values(p.wires).filter((w) => w.harnessId === parts[0] && [w.a, w.b].every((e) => parts.includes(e.kind === 'pin' ? e.connectorId : e.spliceId)));
        return (<>
          <div class="insp-h">{close}<div class="kind">Demet segmenti</div><div class="title">{p.harnesses[parts[0]]?.code ?? 'Arayüz'} · {wires.length} hat</div></div>
          <div class="insp-s"><h4>Bağlantılar</h4>{wires.sort((a, b) => a.number - b.number).map((w) => <WireEnds w={w} />)}
            {!wires.length && <EdgeConnections edgeId={sel.id} />}</div>
        </>);
      }
      case 'net': {
        const n = p.nets[sel.id]; if (!n) return null;
        const tr = ix.traceNet(n.id);
        return (<>
          <div class="insp-h">{close}<div class="kind">Elektriksel net</div><div class="title">{n.label}</div><div class="small muted">{KIND_LABEL[n.kind]}</div></div>
          <div class="insp-s"><h4>Uçlar ({tr.pins.length})</h4>{tr.pins.map((id) => <div class="linkrow" onClick={() => nav({ type: 'pin', id, ids: [id] }, { focus: true })} onMouseEnter={() => peek({ type: 'pin', id, ids: [id] })} onMouseLeave={() => peek(null)}><b>{ix.pinPath(id)}</b></div>)}</div>
          <div class="insp-s"><h4>Fiziksel segmentler ({tr.wires.length})</h4>{tr.wires.map((w) => <div class="linkrow" onClick={() => nav({ type: 'wire', id: w.id })} onMouseEnter={() => peek({ type: 'wire', id: w.id })} onMouseLeave={() => peek(null)}><b>{ix.wireCode(w)}</b><span class="small muted">{ix.endPath(w.a)} → {ix.endPath(w.b)}</span></div>)}</div>
        </>);
      }
      case 'part': {
        const c = p.catalog[sel.id]; if (!c) return null;
        return (<>
          <div class="insp-h">{close}<div class="kind">Katalog parçası</div><div class="title">{c.partNumber}</div><div class="small">{c.name}</div></div>
          <div class="insp-s"><VerChips part={c} /><div class="small muted" style="margin-top:8px">Kaynak: {c.source.document}{c.source.revision ? ` rev ${c.source.revision}` : ''}{c.source.page ? ` s.${c.source.page}` : ''}</div></div>
        </>);
      }
    }
    return null;
  })();
  return <aside class="inspector" aria-label="Seçim ayrıntısı">{body ?? <div class="insp-h">{close}<div class="muted">Kayıt bulunamadı.</div></div>}</aside>;
}

export function VerChips({ part }: { part: { verification: Record<string, string> } }) {
  const lbl: Record<string, string> = { partNumber: 'Parça no', mating: 'Eşleşme', contactLimit: 'Kontak sınırı', face: 'Yüz' };
  return <div class="actions">{Object.entries(part.verification).map(([k, v]) => <span class={`chip ${v === 'verified' ? 'ok' : v === 'none' ? '' : 'warn'}`}>{lbl[k]}: {v === 'verified' ? 'doğrulandı' : v === 'none' ? 'yok' : 'doğrulanmadı'}</span>)}</div>;
}

/** Bir wire satırı: kod, iki uç ve uçları düzenlemek için wire'a geçiş */
function WireEnds({ w }: { w: Wire }) {
  const ix = idx();
  return <div class="linkrow" role="button" tabIndex={0} onClick={() => nav({ type: 'wire', id: w.id })} onMouseEnter={() => peek({ type: 'wire', id: w.id })} onMouseLeave={() => peek(null)} onKeyDown={(e) => e.key === 'Enter' && nav({ type: 'wire', id: w.id })} title="Uçları görmek ve değiştirmek için açın">
    <b>{ix.wireCode(w)}</b><span class="small muted">{ix.endPath(w.a)} → {ix.endPath(w.b)}</span><span class="small" style="margin-left:auto;color:var(--primary)">Düzenle</span>
  </div>;
}

/** Architecture görünümünde işlevsel hat: taşıdığı netler ve pinleri; wire'a tıklayınca uçlar düzenlenir */
function EdgeConnections({ edgeId }: { edgeId: string }) {
  const p = S.project!; const ix = idx();
  const sc = sceneRef.current;
  const e = sc?.edges.find((x) => x.id === edgeId);
  if (!e) return <div class="small muted">Bu architecture görünümünde bağlantı işlevsel arayüzdür; fiziksel wire’lar Physical görünümündedir.</div>;
  return <>
    <div class="small muted" style="margin-bottom:4px">{e.netIds.length} net · {e.wireIds.length} hat. Uçları değiştirmek için wire’ı açın.</div>
    {!e.netIds.length && e.wireIds.map((id) => p.wires[id] && <WireEnds w={p.wires[id]} />)}
    {e.netIds.map((n) => <div style="margin-bottom:6px">
      <div class="small"><b>{p.nets[n]?.label}</b> <span class="muted">{KIND_LABEL[p.nets[n]?.kind ?? 'unknown']}</span></div>
      {ix.traceNet(n).wires.map((w) => <WireEnds w={w} />)}
    </div>)}
  </>;
}

/**
 * Wire ucunu başka bir pine taşıma. Aday pinler karşı uçla kural denetiminden geçirilir:
 * engelli adaylar seçilemez ve gerekçesi yazılır; incele düzeyindekiler işaretlenir.
 */
function EndEditor({ w, side }: { w: Wire; side: 'a' | 'b' }) {
  const p = S.project!; const ix = idx();
  const end = w[side], other = side === 'a' ? w.b : w.a;
  const [open, setOpen] = useState(false);
  const [conn, setConn] = useState<Id>(end.kind === 'pin' ? end.connectorId : '');
  const [pin, setPin] = useState<Id>('');
  if (end.kind !== 'pin') return <div class="small muted" style="margin:2px 0 6px 18px">Splice ucu; branch düzenlemesi Kablaj adımındadır.</div>;
  if (!open) return <button class="btn ghost sm" style="margin:0 0 6px 18px" onClick={() => setOpen(true)}>{side.toUpperCase()} ucunu değiştir…</button>;
  const counter = other.kind === 'pin' ? [other.pinId] : ix.traceNet(w.netId).pins.filter((x) => x !== end.pinId);
  const verdictOf = (pid: Id) => {
    let v: 'ok' | 'review' | 'block' = 'ok'; let msg = '';
    for (const o of counter) {
      const r = checkPair(p, pid, o, { ignoreWireId: w.id, viaSplice: other.kind === 'splice' });
      if (r.verdict === 'block') return { v: 'block' as const, msg: r.findings.find((f) => f.verdict === 'block')?.message ?? '' };
      if (r.verdict === 'review') { v = 'review'; msg = msg || (r.findings[0]?.message ?? ''); }
    }
    return { v, msg };
  };
  const conns = ix.units.flatMap((u) => ix.connectors(u.id));
  const pins = conn ? sortedPinIds(p, conn) : [];
  const chosen = pin ? verdictOf(pin) : null;
  const apply = () => {
    if (!pin || chosen?.v === 'block') return;
    const r = act('Wire ucunu değiştir', (wr) => rewireEnd(wr, w.id, side, pin));
    if (r) { toast(`${ix.wireCode(w)} ${side.toUpperCase()} ucu ${idx().pinPath(pin)} oldu. Geri almak için Ctrl+Z.`, 'ok', { label: 'Geri al', run: undo }); setOpen(false); setPin(''); }
  };
  return <div class="endedit">
    <span class="small muted">Connector</span>
    <button type="button" class="pickbtn" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget as Element, conns.map((c) => ({
      label: ix.connectorPath(c.id), current: c.id === conn, peek: { type: 'connector', id: c.id }, run: () => { setConn(c.id); setPin(''); },
    })), 260)}><span>{conn ? ix.connectorPath(conn) : 'Seçin…'}</span><Icon n="down" /></button>
    <span class="small muted">Pin (cavity)</span>
    <button type="button" class="pickbtn" aria-haspopup="menu" disabled={!conn} onClick={(e) => openMenu(e.currentTarget as Element, pins.map((pid) => {
      const x = p.pins[pid]; const vv = verdictOf(pid); const used = ix.wiresOfPin(pid).filter((q) => q.id !== w.id);
      return { label: `${x.cavity}${x.signal ? ' · ' + x.signal : ''}`, hint: [used.length ? 'dolu · ' + used.map((q) => ix.wireCode(q)).join(', ') : '', vv.v === 'block' ? 'engel' : vv.v === 'review' ? 'incele' : ''].filter(Boolean).join(' · '),
        disabled: vv.v === 'block', current: pid === pin, tone: vv.v === 'review' ? 'warn' as const : undefined, peek: { type: 'pin' as const, id: pid, ids: [pid] }, run: () => setPin(pid) };
    }), 300)}><span>{pin ? `${p.pins[pin].cavity}${p.pins[pin].signal ? ' · ' + p.pins[pin].signal : ''}` : 'Seçin…'}</span><Icon n="down" /></button>
    {chosen && chosen.v !== 'ok' && <div class={`finding ${chosen.v === 'block' ? 'block' : ''}`}>{chosen.msg}</div>}
    {chosen && chosen.v === 'ok' && <div class="small" style="color:var(--ok)">Kural denetimi uygun.</div>}
    <div class="actions"><button class="btn sm primary" style="height:30px" disabled={!pin || chosen?.v === 'block'} onClick={apply}>Uygula</button><button class="btn sm" onClick={() => { setOpen(false); setPin(''); }}>Vazgeç</button></div>
  </div>;
}

function WireInspector({ id, close }: { id: Id; close: any }) {
  const s = useStore(); const p = s.project!; const ix = idx();
  const w = p.wires[id]; if (!w) return null;
  const tr = ix.traceNet(w.netId);
  const upd = (f: Partial<Wire>) => act('Wire düzenle', (wr) => updateWire(wr, id, f));
  const f = w.a.kind === 'pin' && w.b.kind === 'pin' ? checkPair(p, w.a.pinId, w.b.pinId, { ignoreWireId: w.id }).findings : [];
  const endRow = (e: Wire['a'], lbl: string) => (
    <div class="linkrow" role="button" tabIndex={0} onClick={() => e.kind === 'pin' ? nav({ type: 'pin', id: e.pinId, ids: [e.pinId] }, { focus: true }) : nav({ type: 'splice', id: e.spliceId }, { focus: true })}>
      <span class="small muted">{lbl}</span><b>{ix.endPath(e)}</b><span class="small muted">{ix.branchOf(w.harnessId, e)?.branchCode ?? (e.kind === 'splice' ? 'splice' : '')}</span>
    </div>
  );
  return (<>
    <div class="insp-h">{close}<div class="kind">Wire segmenti</div><div class="title">{ix.wireCode(w)}</div><div class="small muted">Net {p.nets[w.netId]?.label} · {KIND_LABEL[p.nets[w.netId]?.kind ?? 'unknown']}</div></div>
    <div class="insp-s"><h4>Fiziksel uçlar</h4>{endRow(w.a, 'A')}<EndEditor w={w} side="a" />{endRow(w.b, 'B')}<EndEditor w={w} side="b" /></div>
    {(() => {
      const pins = tr.pins.map((x) => p.pins[x]);
      const drv = pins.find((x) => x.direction === 'out' && x.protocol === 'RS-422');
      if (!drv) return null;
      const rcv = pins.filter((x) => x.direction === 'in');
      return <div class="insp-s"><h4>RS-422 · link {drv.pairGroup}</h4>
        <div class="small">Verici: <b>{ix.pinPath(drv.id)}</b> {drv.signal}</div>
        <div class="small">Alıcı: {rcv.map((x) => <span><b>{ix.pinPath(x.id)}</b> {x.signal}{x.scope === 'test' ? ' (izleme)' : ''}; </span>)}</div>
        <div class="small muted" style="margin-top:4px">Çaprazlama modelden doğrulanır: tek verici, aynı polarite ({drv.polarity}).</div></div>;
    })()}
    {tr.wires.length > 1 && <div class="insp-s"><h4>Aynı net: {tr.wires.length} segment, {tr.splices.length} splice</h4>
      {tr.wires.map((x) => <div class="linkrow" style={x.id === id ? 'background:var(--sel)' : ''} onClick={() => nav({ type: 'wire', id: x.id })} onMouseEnter={() => peek({ type: 'wire', id: x.id })} onMouseLeave={() => peek(null)}><b>{ix.wireCode(x)}</b><span class="small muted">{ix.endPath(x.a)} → {ix.endPath(x.b)}</span></div>)}
      <div class="small muted" style="margin-top:6px">Tüm uçlar: {tr.pins.map((x) => ix.pinPath(x)).join(', ')}</div></div>}
    <div class="insp-s"><h4>Üretim verisi</h4>
      <Field id="w-type" label="Wire type" value={w.wireType ?? ''} placeholder="ör. M22759/16-20" onChange={(v) => upd({ wireType: v || undefined })} />
      <Field id="w-g" label="Gauge (AWG)" value={w.gauge ?? ''} onChange={(v) => upd({ gauge: v || undefined })} />
      <Field id="w-c" label="Fiziksel renk" value={w.color ?? ''} onChange={(v) => upd({ color: v || undefined })} />
      <Field id="w-l" label="Cut length (mm)" value={w.lengthMm === null || w.lengthMm === undefined ? '' : String(w.lengthMm).replace('.', ',')} placeholder="boş = açık" onChange={(v) => upd({ lengthMm: parseDecimal(v) })} />
      <Field id="w-ls" label="Boy kaynağı" value={w.lengthSource ?? ''} placeholder="belge, rev" onChange={(v) => upd({ lengthSource: v || undefined })} />
      <div class="small muted">AWG tek başına akım yeterliliği kanıtı değildir.</div>
    </div>
    {f.length > 0 && <div class="insp-s"><h4>Kural bulguları</h4>{f.map((x) => <div class={`finding ${x.verdict === 'block' ? 'block' : ''}`}><span class="rid">{x.code ?? x.ruleId}</span>{x.message}{x.exception && <div class="small">{x.exception}</div>}</div>)}</div>}
    <div class="insp-s actions">
      <button class="btn" onClick={() => traceWire(id)}><Icon n="trace" />Uçları izle</button>
      <button class="btn" onClick={() => set({ dialog: { kind: 'branch', wireId: id } })}>Branch ekle…</button>
      <button class="btn" onClick={() => set({ preview: { kind: 'harness', id: w.harnessId, focus: id } })}><Icon n="doc" />Drawing’de göster</button>
    </div>
  </>);
}

function HarnessInspector({ h, close }: { h: Harness; close: any }) {
  const s = useStore(); const p = s.project!; const ix = idx();
  if (!h) return null;
  const upd = (f: Partial<Harness>) => act('Kablaj düzenle', (w) => w.patch('harnesses', h.id, f));
  const items = openItems(p, h.id);
  const st = effectiveStatus(p, h.id);
  const ws = ix.wiresOfHarness(h.id);
  return (<>
    <div class="insp-h">{close}<div class="kind">Kablaj</div><div class="title">{h.code}</div><div class="small">{h.name}</div>
      <div style="margin-top:6px" class="actions"><span class={`chip ${st.status === 'TASLAK' ? 'warn' : 'ok'}`}>{st.status}</span><span class="chip">{ws.length} hat · {ix.endsOf(h.id).length} branch · {ix.splicesOf(h.id).length} splice</span></div></div>
    <div class="insp-s actions">
      <button class="btn primary" onClick={() => set({ preview: { kind: 'harness', id: h.id } })}><Icon n="doc" />Drawing</button>
    </div>
    <div class="insp-s"><h4>Branch’ler</h4>{ix.endsOf(h.id).map((e) => <div class="linkrow" onClick={() => nav({ type: 'branch', id: e.id })} onMouseEnter={() => peek({ type: 'branch', id: e.id })} onMouseLeave={() => peek(null)}><b>{e.branchCode}</b><span>{ix.connectorPath(e.connectorId)}</span><span class="small muted">{formatLength(e.branchLengthMm ?? null)}</span></div>)}</div>
    <div class="insp-s"><h4>Kimlik</h4>
      <Field id="h-code" label="Kod" value={h.code} onChange={(v) => v.trim() && upd({ code: v.trim() })} />
      <Field id="h-name" label="Ad" value={h.name} onChange={(v) => upd({ name: v })} />
      <Field id="h-pn" label="Parça no" value={h.partNumber ?? ''} onChange={(v) => upd({ partNumber: v || undefined })} />
      <Field id="h-dn" label="Sheet no" value={h.drawingNo ?? ''} onChange={(v) => upd({ drawingNo: v || undefined })} />
      <Field id="h-rev" label="Revizyon" value={h.revision ?? ''} onChange={(v) => upd({ revision: v || undefined })} />
    </div>
    <div class="insp-s"><h4>Açık üretim maddeleri ({items.length})</h4>
      {items.slice(0, 8).map((it) => <div class={`finding ${it.severity === 'block' ? 'block' : ''}`} role="button" tabIndex={0} style="cursor:pointer" onClick={() => it.refType === 'wire' ? nav({ type: 'wire', id: it.refId }) : it.refType === 'branch' ? nav({ type: 'branch', id: it.refId }) : null}>{it.text}</div>)}
      {items.length > 8 && <div class="small muted">… {items.length - 8} madde daha (drawing önizlemesinde tümü).</div>}
    </div>
  </>);
}

function BranchInspector({ e, close }: { e: HarnessEnd; close: any }) {
  const s = useStore(); const p = s.project!; const ix = idx();
  if (!e) return null;
  const upd = (f: Partial<HarnessEnd>) => act('Branch düzenle', (w) => w.patch('harnessEnds', e.id, f));
  const ws = ix.wiresOfHarness(e.harnessId).filter((w) => [w.a, w.b].some((x) => x.kind === 'pin' && x.connectorId === e.connectorId));
  const mate = e.matingPartId ?? p.connectors[e.connectorId]?.matingPartId;
  return (<>
    <div class="insp-h">{close}<div class="kind">Kablaj branchı</div><div class="title">{p.harnesses[e.harnessId]?.code}/{e.branchCode}</div><div class="small">{e.harnessLabel} ↔ {ix.connectorPath(e.connectorId)}</div></div>
    <div class="insp-s"><h4>Uçlar ({ws.length})</h4>{ws.map((w) => <div class="linkrow" onClick={() => nav({ type: 'wire', id: w.id })} onMouseEnter={() => peek({ type: 'wire', id: w.id })} onMouseLeave={() => peek(null)}><b>{ix.wireCode(w)}</b><span class="small muted">{ix.endPath(w.a)} → {ix.endPath(w.b)}</span></div>)}</div>
    <MateBadge connectorId={e.connectorId} endId={e.id} />
    <div class="insp-s"><h4>Fiziksel</h4>
      <Field id="b-code" label="Branch kodu" value={e.branchCode} onChange={(v) => v.trim() && upd({ branchCode: v.trim() })} />
      <Field id="b-lbl" label="Kablaj etiketi" value={e.harnessLabel ?? ''} onChange={(v) => upd({ harnessLabel: v || undefined })} />
      <div class="linkrow" onClick={() => set({ dialog: { kind: 'catalog', harnessEndId: e.id } })}><span>Mating part</span><span class="small">{mate ? p.catalog[mate]?.partNumber : 'seçilmedi'}</span></div>
      <Field id="b-len" label="Branch boyu (mm)" value={e.branchLengthMm === null || e.branchLengthMm === undefined ? '' : String(e.branchLengthMm).replace('.', ',')} placeholder="boş = ölçeksiz" onChange={(v) => upd({ branchLengthMm: parseDecimal(v) })} />
      <Field id="b-src" label="Boy kaynağı" value={e.lengthSource ?? ''} placeholder="belge, rev, sayfa" onChange={(v) => upd({ lengthSource: v || undefined })} />
    </div>
    <div class="insp-s actions"><button class="btn" onClick={() => set({ preview: { kind: 'harness', id: e.harnessId, focus: e.id } })}><Icon n="doc" />Drawing’de göster</button></div>
  </>);
}

export { modelHash };

/** Ekli dosyalar: datasheet, ICD, çizim. Görüntüle uygulama içinde açar. */
export function Attachments({ kind, id }: { kind: 'unit' | 'connector'; id: string }) {
  const s = useStore(); const p = s.project!;
  const owner = kind === 'unit' ? p.units[id] : p.connectors[id];
  const files = (owner?.attachments ?? []).map((f) => p.files?.[f]).filter(Boolean);
  return (
    <div class="insp-s"><h4>Datasheet ve dosyalar</h4>
      {files.map((a) => (
        <div class="file">
          <button class="linkbtn" title="Görüntüle" onClick={() => viewFile(a!.id)}><span class="fi">{a!.mime === 'application/pdf' ? 'PDF' : a!.mime.startsWith('image/') ? 'IMG' : 'DOC'}</span>{a!.name}</button>
          <button class="btn ghost icon sm" title="İndir" aria-label="İndir" onClick={() => downloadFile(a!.id)}>↓</button>
          <button class="btn ghost icon sm" title="Kaldır" aria-label="Kaldır" onClick={() => detachFile(kind, id, a!.id)}>✕</button>
        </div>
      ))}
      {!files.length && <div class="small muted">Dosya yok.</div>}
      <button class="btn sm" style="margin-top:6px" onClick={() => attachFile(kind, id)}>Dosya ekle (PDF, görsel)</button>
    </div>
  );
}

/** Mating durumu: boşsa sarı, uyumsuzsa kırmızı. */
export function MateBadge({ connectorId, endId }: { connectorId: string; endId?: string }) {
  const s = useStore(); const p = s.project!;
  let r;
  if (endId) { const e = p.harnessEnds[endId]; const c = p.connectors[connectorId]; const m = e?.matingPartId ?? c?.matingPartId; r = mateCompat(c?.catalogPartId ? p.catalog[c.catalogPartId] : undefined, m ? p.catalog[m] : undefined); }
  else r = connectorMate(p, connectorId);
  if (!r) return null;
  const cls = r.state === 'bad' ? 'err' : r.state === 'empty' ? 'warn' : r.state === 'ok' ? 'ok' : '';
  return <div class={`mate-badge ${cls}`} role="status"><b>{r.state === 'bad' ? 'Mating uyumsuz' : r.state === 'empty' ? 'Mating part boş' : r.state === 'ok' ? 'Mating uyumlu' : 'Mating doğrulanamadı'}</b><span>{r.text}</span></div>;
}
