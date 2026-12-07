import { Txt } from './inputs';
import { useMemo, useRef, useState } from 'preact/hooks';
import { searchCatalog, SEED_CATALOG } from '../catalog/seed';
import { addBranch, connectPairs, createHarness, diffTemplate, importUnits, migrateToTemplate, previewBranch, updateConnector } from '../model/commands';
import { newId, parseDecimal } from '../model/project';
import { indexOf } from '../model/index';
import { CatalogDialog, CatalogEdit } from './CatalogDialog';
import { b64, downloadFile, fileBlob, MAX_ATTACH, mimeOf } from './files';
import { useEffect } from 'preact/hooks';
import { applyAutoConnect, planAutoConnect } from '../model/autowire';
import { DEFAULT_WIRES } from '../model/project';
import { downloadDocPackage } from './Preview';
import { Attachment, CatalogPart, Id, KIND_LABEL, Project, RuleDef, SignalKind } from '../model/types';
import { checkPair } from '../rules/check';
import { builtinRules, isBuiltin, packRules, validateRules } from '../rules/pack';
import { connectorCompat, evaluateRow, MappingRow, suggestMapping } from '../rules/suggest';
import { previewCatalogImport, parseDelimited } from '../io/table';
import { readXlsx } from '../export/xlsx';
import { act, Dialog, idx, openProject, pickFile, projectChecks, S, select, set, toast, useStore } from './store';
import { PasteMapping } from './UnitsView';
import { VerChips } from './Inspector';

const V = { ok: ['ok', 'Uygun'], review: ['warn', 'İncele'], block: ['err', 'Engel'], none: ['', '—'] } as const;

export function Dialogs() {
  const s = useStore();
  const d = s.dialog!;
  const close = () => set({ dialog: d.kind === 'viewer' && d.back ? d.back : null });
  const wrap = (title: string, body: any, narrow = false, size = '') => (
    <div class="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div class={`dlg ${narrow ? 'narrow' : ''} ${size}`} role="dialog" aria-modal="true" aria-label={title}>
        <div class="dlg-h"><h2>{title}</h2><button class="btn ghost sm" onClick={close} aria-label="Kapat (Esc)">✕</button></div>
        {body}
      </div>
    </div>
  );
  const ix = s.project ? idx() : null;
  switch (d.kind) {
    case 'mapping': return wrap(`Bağla: ${ix!.connectorPath(d.left)} ↔ ${ix!.connectorPath(d.right)}`, <MappingDialog left={d.left} right={d.right} />);
    case 'paste': return wrap(`Tablo içe al → ${ix!.connectorPath(d.connectorId)}`, <PasteMapping connectorId={d.connectorId} rows={d.rows} />);
    case 'catalog': return wrap('Katalog', <CatalogDialog d={d} />, false, 'wide');
    case 'catalogEdit': return wrap('Katalog parçası', <CatalogEdit partId={d.partId} />);
    case 'viewer': return wrap(S.project?.files?.[d.fileId]?.name ?? 'Dosya', <FileViewer fileId={d.fileId} />, false, 'wide');
    case 'importUnits': return wrap(`Unit içe al: ${d.source.name}`, <ImportUnits src={d.source} />, true);
    case 'importReport': return wrap(d.title, <ImportReport d={d} />, true);
    case 'templateDiff': return wrap(`Şablon farkı: ${d.template.name} r${d.template.rev}`, <TemplateDiffView unitId={d.unitId} t={d.template} />, true);
    case 'branch': return wrap(`Branch ekle: ${ix!.wireCode(s.project!.wires[d.wireId])}`, <BranchDialog wireId={d.wireId} />, true);
    case 'connectPin': return wrap(`Bağla: ${ix!.pinPath(d.pinId)}`, <ConnectPin pinId={d.pinId} />, true);
    case 'pickConnector': return wrap(`${ix!.connectorPath(d.sourceId)} hangi connector’a bağlanacak?`, <PickConnector src={d.sourceId} />, true);
    case 'projectInfo': return wrap('Proje bilgileri', <ProjectInfo />, true);
    case 'rules': return wrap('Kural paketi', <RulesDialog />, false, 'wide');
    case 'help': return wrap('Kısayollar ve yardım', <Help />, true);
    case 'autoConnect': return wrap('Otomatik bağla', <AutoConnect />);
    case 'checks': return wrap('Denetim', <Checks />);
    case 'confirm': return wrap(d.title, <ConfirmDialog d={d} />, true);
    default: return null;
  }
}

function harnessChoices(left: Id, right: Id) {
  const ix = idx();
  const hs = new Set<Id>();
  for (const c of [left, right]) for (const e of ix.endsByConnector.get(c) ?? []) hs.add(e.harnessId);
  return [...hs].map((id) => S.project!.harnesses[id]);
}

function MappingDialog({ left, right }: { left: Id; right: Id }) {
  const p = S.project!; const ix = idx();
  const initial = useMemo(() => suggestMapping(p, left, right), []);
  const [rows, setRows] = useState<MappingRow[]>(initial);
  const [checked, setChecked] = useState<Set<Id>>(new Set(initial.filter((r) => !r.existing && r.verdict === 'ok' && r.right).map((r) => r.left)));
  const hs = harnessChoices(left, right);
  const [harness, setHarness] = useState<string>(hs[0]?.id ?? 'new');
  const R = ix.pins(right);
  const used = new Set(rows.filter((r) => r.right).map((r) => r.right!));
  const setTarget = (i: number, rid: string) => {
    const nx = [...rows];
    const ev = evaluateRow(p, nx[i].left, rid || null);
    nx[i] = { ...nx[i], right: rid || null, verdict: ev.verdict, findings: ev.findings, reason: rid ? 'Elle seçildi' : '' };
    setRows(nx);
    const c = new Set(checked); if (rid && ev.verdict !== 'block') c.add(nx[i].left); else c.delete(nx[i].left); setChecked(c);
  };
  const apply = () => {
    const pairs = rows.filter((r) => checked.has(r.left) && r.right && !r.existing).map((r) => ({ a: r.left, b: r.right! }));
    if (!pairs.length) { toast('Bağlanacak satır seçilmedi.', 'warn'); return; }
    const res = act(`Bağla: ${pairs.length} çift`, (w) => {
      const hId = harness === 'new' ? createHarness(w).id : harness;
      return { hId, ...connectPairs(w, hId, pairs) };
    });
    if (!res) return;
    set({ dialog: null });
    const h = p.harnesses[res.hId];
    toast(`${res.created.length} hat ${h.code} kablajına eklendi${res.skipped.length ? `, ${res.skipped.length} çift engel nedeniyle atlandı` : ''}.`, res.skipped.length ? 'warn' : 'ok', { label: 'Drawing', run: () => set({ preview: { kind: 'harness', id: res.hId } }) });
    select({ type: 'harness', id: res.hId });
  };
  const nOk = rows.filter((r) => !r.existing && r.verdict === 'ok' && r.right).length;
  return (<>
    <div class="dlg-b">
      <div class="actions" style="margin-bottom:10px;align-items:center">
        <span class="small muted">Öneriler tür, yön, protokol, kanal, polarite, çift/grup ve sinyal etiketine dayanır; metin benzerliği tek başına öneri üretmez.</span>
        <span style="flex:1" />
        <label class="small">Kablaj:&nbsp;
          <select value={harness} onChange={(e) => setHarness((e.target as HTMLSelectElement).value)}>
            {hs.map((h) => <option value={h.id}>{h.code} — {h.name}</option>)}
            <option value="new">Yeni kablaj</option>
          </select></label>
      </div>
      <table class="maptable">
        <thead><tr><th style="width:28px"><input type="checkbox" aria-label="Tümünü seç" checked={rows.every((r) => r.existing || !r.right || checked.has(r.left))} onChange={(e) => setChecked(new Set((e.target as HTMLInputElement).checked ? rows.filter((r) => r.right && !r.existing && r.verdict !== 'block').map((r) => r.left) : []))} /></th>
          <th>{ix.connectorPath(left)}</th><th>{ix.connectorPath(right)}</th><th>Durum</th><th>Gerekçe</th></tr></thead>
        <tbody>{rows.map((r, i) => {
          const lp = p.pins[r.left];
          return (
            <tr>
              <td><input type="checkbox" aria-label={`${lp.cavity} satırını bağla`} disabled={r.existing || !r.right || r.verdict === 'block'} checked={r.existing || checked.has(r.left)} onChange={(e) => { const c = new Set(checked); (e.target as HTMLInputElement).checked ? c.add(r.left) : c.delete(r.left); setChecked(c); }} /></td>
              <td><b>{lp.cavity}</b> {lp.signal} <span class="why">{KIND_LABEL[lp.kind]}</span></td>
              <td>{r.existing ? <span>{ix.pinPath(r.right!)} <span class="chip ok">bağlı</span></span> : (
                <select aria-label={`${lp.cavity} hedef pin`} value={r.right ?? ''} onChange={(e) => setTarget(i, (e.target as HTMLSelectElement).value)}>
                  <option value="">— açık —</option>
                  {R.map((x) => <option value={x.id} disabled={(used.has(x.id) && x.id !== r.right) || x.state === 'nc'}>{x.cavity} {x.signal}{r.candidates.includes(x.id) ? ' ★' : ''}</option>)}
                </select>)}</td>
              <td><span class={`chip ${V[r.verdict][0]}`}>{V[r.verdict][1]}</span></td>
              <td class="why">{r.reason}{r.findings.filter((f) => f.verdict !== 'ok').map((f) => <div class={`finding ${f.verdict === 'block' ? 'block' : ''}`}><span class="rid">{f.code ?? f.ruleId}</span>{f.message}</div>)}</td>
            </tr>);
        })}</tbody>
      </table>
    </div>
    <div class="dlg-f">
      <span class="small muted" style="flex:1">{nOk} uygun öneri · {rows.filter((r) => r.verdict === 'review').length} incele · {rows.filter((r) => r.verdict === 'block').length} engel</span>
      <button class="btn" onClick={() => setChecked(new Set(rows.filter((r) => !r.existing && r.verdict === 'ok' && r.right).map((r) => r.left)))}>Uygunları seç</button>
      <button class="btn primary" onClick={apply}>Seçilenleri bağla ({[...checked].filter((id) => rows.find((r) => r.left === id && r.right && !r.existing)).length})</button>
    </div>
  </>);
}

function OldCatalogDialog({ d }: { d: { connectorId?: Id; field?: 'catalogPartId' | 'matingPartId'; harnessEndId?: Id } }) {
  const s = useStore(); const p = s.project!;
  const [q, setQ] = useState('');
  const [imp, setImp] = useState<ReturnType<typeof previewCatalogImport> | null>(null);
  const all = useMemo(() => { const m = new Map<string, CatalogPart>(); for (const c of [...SEED_CATALOG, ...Object.values(p.catalog)]) m.set(c.id, c); return [...m.values()]; }, [p.modelRev]);
  const list = searchCatalog(all, q).filter((c) => c.kind === 'connector' || !d.connectorId).slice(0, 80);
  const choose = (c: CatalogPart) => {
    act('Katalog parçası seç', (w) => {
      if (!p.catalog[c.id]) w.put('catalog', c);
      if (c.contactPartId && !p.catalog[c.contactPartId]) { const ct = all.find((x) => x.id === c.contactPartId); if (ct) w.put('catalog', ct); }
      if (d.connectorId && d.field) {
        updateConnector(w, d.connectorId, { [d.field]: c.id });
        // Device part seçilince katalogdaki mating part kendiliğinden gelir
        const mateId = c.matingPartIds?.find((m) => all.some((x) => x.id === m));
        if (d.field === 'catalogPartId' && mateId && !p.connectors[d.connectorId].matingPartId) {
          if (!p.catalog[mateId]) w.put('catalog', all.find((x) => x.id === mateId)!);
          updateConnector(w, d.connectorId, { matingPartId: mateId });
        }
      }
      if (d.harnessEndId) w.patch('harnessEnds', d.harnessEndId, { matingPartId: c.id });
    });
    set({ dialog: null });
    toast(`${c.partNumber} seçildi. Kaynak: ${c.source.document}. Proje bu revizyonun anlık görüntüsünü taşır.`);
  };
  const importFile = async () => {
    const f = await pickFile('.csv,.tsv,.txt,.xlsx');
    if (!f) return;
    try {
      const rows = /\.xlsx$/i.test(f.name) ? await readXlsx(f.bytes) : parseDelimited(f.text);
      setImp(previewCatalogImport(rows, p.catalog, f.name.replace(/\.\w+$/, '')));
    } catch (e) { toast((e as Error).message, 'err'); }
  };
  if (imp) return (<>
    <div class="dlg-b">
      <p><b>{imp.add.length}</b> yeni parça · <b>{imp.changed.length}</b> farklı (aynı parça/revizyon) · {imp.same} aynı · {imp.errors.length} satır hatası</p>
      {imp.changed.map((c) => <div class="finding">{c.old.partNumber} rev {c.old.revision}: {c.fields.join(', ')} farklı → içe alınan değer uygulanacak</div>)}
      {imp.errors.map((e) => <div class="finding block">Satır {e.row}: {e.message}</div>)}
      <table class="maptable"><thead><tr><th>Parça no</th><th>Rev</th><th>Ad</th><th>Kaynak</th></tr></thead><tbody>{imp.add.slice(0, 30).map((c) => <tr><td>{c.partNumber}</td><td>{c.revision}</td><td>{c.name}</td><td class="why">{c.source.document}</td></tr>)}</tbody></table>
      <p class="small muted">Mevcut projelerdeki parça revizyonları kendiliğinden yükseltilmez. İçe alınan kayıtlar “doğrulanmadı” durumunda başlar.</p>
    </div>
    <div class="dlg-f"><button class="btn" onClick={() => setImp(null)}>Geri</button><button class="btn primary" onClick={() => {
      act(`Katalog içe al: ${imp.add.length + imp.changed.length} kayıt`, (w) => { for (const c of imp.add) w.put('catalog', c); for (const c of imp.changed) w.put('catalog', c.next); });
      setImp(null); toast('Katalog içe alındı. Tek adımda geri alınabilir.');
    }}>Tek seferde uygula</button></div>
  </>);
  return (<>
    <div class="dlg-b">
      <div class="actions" style="margin-bottom:10px">
        <input autoFocus aria-label="Katalogda ara" placeholder="Parça no, aile, seri, kabuk, insert, pin sayısı, kontak, anahtar…" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} style="flex:1;height:36px;border:1px solid var(--border);border-radius:8px;padding:0 10px" />
        <button class="btn" onClick={importFile}>CSV/XLSX içe al…</button>
      </div>
      <table class="maptable">
        <thead><tr><th>Parça no</th><th>Ad</th><th>Aile</th><th>Pin</th><th>Doğrulama</th><th>Kaynak</th><th /></tr></thead>
        <tbody>{list.map((c) => (
          <tr><td><b>{c.partNumber}</b><div class="why">rev {c.revision}</div></td><td>{c.name}</td><td>{c.family}{c.series ? ` s.${c.series}` : ''}</td><td>{c.pinCount ?? '—'}</td>
            <td><VerChips part={c} /></td><td class="why">{c.source.document}{c.matingPartIds?.length ? <div>Eş: {c.matingPartIds.map((m) => all.find((x) => x.id === m)?.partNumber ?? m).join(', ')}</div> : null}</td>
            <td>{(d.connectorId || d.harnessEndId) && <button class="btn sm" onClick={() => choose(c)}>Seç</button>}</td></tr>
        ))}</tbody>
      </table>
      <p class="small muted">MIL-DTL-38999 / 83513 başlangıç kayıtları parça numarası yapısından girilmiştir; DLA detay föyüyle sayfa karşılaştırması yapılmadığı için “doğrulanmadı” durumundadır. YDX-ÖRNEK kayıtları gerçek parça değildir.</p>
    </div>
    {d.connectorId && <div class="dlg-f"><button class="btn" onClick={() => { act('Parçayı kaldır', (w) => updateConnector(w, d.connectorId!, { [d.field!]: undefined })); set({ dialog: null }); }}>Seçimi kaldır</button><button class="btn" onClick={() => {
      const pn = prompt('Özel taslak parça numarası'); if (!pn) return;
      choose({ id: 'cat_custom_' + newId('x'), partNumber: pn, revision: 'taslak', name: 'Özel taslak parça', kind: 'connector', verification: { partNumber: 'unverified', mating: 'none', contactLimit: 'unverified', face: 'none' }, source: { document: 'Kullanıcı taslağı' } });
    }}>Özel taslak oluştur…</button></div>}
  </>);
}

function ImportUnits({ src }: { src: Project }) {
  const six = useMemo(() => indexOf(src), [src]);
  const [sel, setSel] = useState<Set<Id>>(new Set());
  return (<>
    <div class="dlg-b">
      <p class="small muted">Seçilen unit’ler connector’lari, pin haritaları ve katalog kaynaklarıyla birlikte yeni kimliklerle alınır. Kaynak: {src.name} ({src.number}).</p>
      {six.units.map((u: any) => (
        <label class="linkrow"><span><input type="checkbox" checked={sel.has(u.id)} onChange={() => { const n = new Set(sel); n.has(u.id) ? n.delete(u.id) : n.add(u.id); setSel(n); }} /> <b>{u.tag}</b> {u.name}</span>
          <span class="small muted">{six.connectors(u.id).map((c: any) => `${c.label} (${six.pins(c.id).length})`).join(' · ')}</span></label>
      ))}
    </div>
    <div class="dlg-f"><button class="btn primary" disabled={!sel.size} onClick={() => {
      const us = act(`Unit içe al: ${sel.size}`, (w) => importUnits(w, src, [...sel]));
      set({ dialog: null });
      if (us?.length) { select({ type: 'unit', id: us[0].id }); toast(`${us.length} unit içe alındı.`); }
    }}>İçe al ({sel.size})</button></div>
  </>);
}

function ImportReport({ d }: { d: { warnings: string[]; errors: string[]; project?: Project; fileName?: string } }) {
  return (<>
    <div class="dlg-b">
      <p>Özgün dosya değiştirilmedi. Dönüştürülen proje {d.project ? `${Object.keys(d.project.units).length} unit, ${Object.keys(d.project.pins).length} pin, ${Object.keys(d.project.wires).length} hat` : ''} içeriyor.</p>
      {d.errors.length > 0 && <><h4>Aktarılamayan / referans hatası ({d.errors.length})</h4>{d.errors.map((e) => <div class="finding block">{e}</div>)}</>}
      {d.warnings.length > 0 && <><h4>Uyarılar ({d.warnings.length})</h4>{d.warnings.map((e) => <div class="finding">{e}</div>)}</>}
      <p class="small muted">Rapor proje içindeki aktarım günlüğünde de saklanır.</p>
    </div>
    <div class="dlg-f"><button class="btn" onClick={() => set({ dialog: null })}>Vazgeç</button>
      {d.project && <button class="btn primary" onClick={() => { openProject(d.project!, d.fileName, null, { kind: 'none', text: `Dönüştürüldü · yeni dosya olarak kaydedin: ${d.fileName}` }); S.dirty = true; }}>Dönüştürülen projeyi aç</button>}</div>
  </>);
}

function TemplateDiffView({ unitId, t }: { unitId: Id; t: any }) {
  const p = S.project!; const ix = idx();
  const d = diffTemplate(p, unitId, t);
  return (<>
    <div class="dlg-b">
      <p>Eklenecek: {d.added.length} · Kaldırılacak: {d.removed.length} · Değişen: {d.changed.length} · Etkilenen wire: {d.affectedWires.length}</p>
      {d.changed.map((c) => <div class="finding">{c.path}: {c.from} → {c.to}</div>)}
      {d.removed.map((c) => <div class="finding block">Kaldırılır: {c}</div>)}
      {d.added.map((c) => <div class="finding" style="border-color:var(--ok);background:var(--ok-bg)">Eklenir: {c}</div>)}
      {d.lostRefs.length > 0 && <><h4>Kaybolacak bağlantılar</h4>{d.lostRefs.map((x) => <div class="finding block">{x}</div>)}</>}
      {d.affectedWires.length > 0 && <div class="small muted">Etkilenen wire’lar: {d.affectedWires.map((id) => ix.wireCode(p.wires[id])).join(', ')}</div>}
    </div>
    <div class="dlg-f"><button class="btn" onClick={() => set({ dialog: null })}>Şimdilik eski haritada kal</button>
      <button class="btn primary" onClick={() => { act(`Şablona geçir: ${t.name} r${t.rev}`, (w) => migrateToTemplate(w, unitId, t)); set({ dialog: null }); toast('Unit yeni şablon revizyonuna geçirildi. Geri alınabilir.'); }}>Yeni şablona geçir</button></div>
  </>);
}

function PinPicker({ exclude, onPick, value }: { exclude?: Id[]; onPick: (id: Id) => void; value?: Id | null }) {
  const [q, setQ] = useState('');
  const ix = idx();
  const res = q.trim() ? ix.find(q, 30).filter((r) => r.type === 'pin' && !exclude?.includes(r.id)) : [];
  return (
    <div>
      <input autoFocus aria-label="Hedef pin ara" placeholder="Hedef pin: ör. C/J1/3 veya sinyal adı" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} style="width:100%;height:36px;border:1px solid var(--border);border-radius:8px;padding:0 10px" />
      <div style="max-height:220px;overflow:auto;margin-top:6px">{res.map((r) => <div class="linkrow" role="button" tabIndex={0} style={value === r.id ? 'background:var(--sel)' : ''} onClick={() => onPick(r.id)} onKeyDown={(e) => e.key === 'Enter' && onPick(r.id)}>{r.label}</div>)}</div>
    </div>
  );
}

function BranchDialog({ wireId }: { wireId: Id }) {
  const p = S.project!;
  const [target, setTarget] = useState<Id | null>(null);
  const pv = target ? previewBranch(p, wireId, target) : null;
  return (<>
    <div class="dlg-b">
      <PinPicker onPick={setTarget} value={target} exclude={idx().traceNet(p.wires[wireId].netId).pins} />
      {pv && <div style="margin-top:10px">
        <h4>Önizleme</h4>
        {pv.cut !== '—' && <div class="finding">Bölünecek segment: {pv.cut}</div>}
        <div class="finding" style="border-color:var(--ok);background:var(--ok-bg)">Korunan: {pv.keeps}</div>
        {pv.segments.map((sg) => <div class="finding" style="border-color:var(--primary);background:var(--sel)">Yeni segment: {sg}</div>)}
        <div class="small muted">Elektriksel net kimliği korunur; fiziksel segmentler ayrı izlenir. Yeni uç: {pv.newEnd}</div>
        {pv.findings.filter((f) => f.verdict !== 'ok').map((f) => <div class={`finding ${f.verdict === 'block' ? 'block' : ''}`}><span class="rid">{f.code ?? f.ruleId}</span>{f.message}</div>)}
      </div>}
    </div>
    <div class="dlg-f"><button class="btn primary" disabled={!pv || pv.verdict === 'block'} onClick={() => {
      const r = act('Branch ekle', (w) => addBranch(w, wireId, target!));
      if (r) { set({ dialog: null }); select({ type: 'splice', id: r.splice.id }); toast(`Branch eklendi: ${r.splice.code}. Geri almak için Ctrl+Z.`); }
    }}>Branch ekle</button></div>
  </>);
}

function ConnectPin({ pinId }: { pinId: Id }) {
  const p = S.project!; const ix = idx();
  const [target, setTarget] = useState<Id | null>(null);
  const chk = target ? checkPair(p, pinId, target) : null;
  const hs = target ? harnessChoices(p.pins[pinId].connectorId, p.pins[target].connectorId) : [];
  const [harness, setHarness] = useState<string>('');
  const hsel = harness || hs[0]?.id || 'new';
  return (<>
    <div class="dlg-b">
      <PinPicker onPick={setTarget} value={target} exclude={[pinId]} />
      {chk && <div style="margin-top:10px">
        <span class={`chip ${V[chk.verdict][0]}`}>{V[chk.verdict][1]}</span> {ix.pinPath(pinId)} ↔ {ix.pinPath(target!)}
        {chk.findings.map((f) => <div class={`finding ${f.verdict === 'block' ? 'block' : ''}`}><span class="rid">{f.code ?? f.ruleId}</span>{f.message}</div>)}
        <div style="margin-top:8px"><label class="small">Kablaj: <select value={hsel} onChange={(e) => setHarness((e.target as HTMLSelectElement).value)}>{hs.map((h) => <option value={h.id}>{h.code}</option>)}<option value="new">Yeni kablaj</option></select></label></div>
      </div>}
    </div>
    <div class="dlg-f"><button class="btn primary" disabled={!chk || chk.verdict === 'block'} onClick={() => {
      const r = act('Pin bağla', (w) => { const h = hsel === 'new' ? createHarness(w).id : hsel; return connectPairs(w, h, [{ a: pinId, b: target! }]); });
      if (r?.created.length) { set({ dialog: null }); select({ type: 'wire', id: r.created[0].id }); toast(`Bağlandı: ${ix.wireCode(r.created[0])}`); }
    }}>Bağla</button></div>
  </>);
}

function ConfirmDialog({ d }: { d: Extract<Dialog, { kind: 'confirm' }> }) {
  return (<div class="dlg-b">
    <p style="margin-top:0">{d.text}</p>
    {d.items.length > 0 && <ul class="impact">{d.items.map((x) => <li>{x}</li>)}</ul>}
    <p class="small muted">İşlem geri alınabilir (Ctrl+Z).</p>
    <div class="actions" style="justify-content:flex-end">
      <button class="btn" onClick={() => set({ dialog: null })}>Vazgeç</button>
      <button class={`btn ${d.danger ? 'danger-solid' : 'primary'}`} autoFocus onClick={() => { set({ dialog: null }); d.run(); }}>{d.okLabel}</button>
    </div>
  </div>);
}

function PickConnector({ src }: { src: Id }) {
  const p = S.project!; const ix = idx();
  const [q, setQ] = useState('');
  const all = Object.values(p.connectors).filter((c) => c.id !== src && (!q || ix.connectorPath(c.id).toLocaleLowerCase('tr').includes(q.toLocaleLowerCase('tr'))));
  return (<div class="dlg-b">
    <input autoFocus aria-label="Connector ara" placeholder="Connector ara: B/J1" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} style="width:100%;height:36px;border:1px solid var(--border);border-radius:8px;padding:0 10px;margin-bottom:8px"
      onKeyDown={(e) => { if (e.key === 'Enter' && all[0] && connectorCompat(p, src, all[0].id).verdict !== 'block') set({ dialog: { kind: 'mapping', left: src, right: all[0].id } }); }} />
    {all.slice(0, 60).map((c) => {
      // hata önleme: kurulabilir pin çifti olmayan hedef seçilemez, gerekçesi yazılır
      const cp = connectorCompat(p, src, c.id);
      const go = () => { if (cp.verdict === 'block') { toast('Engel: ' + cp.text, 'err'); return; } set({ dialog: { kind: 'mapping', left: src, right: c.id } }); };
      return <div class={`linkrow ${cp.verdict === 'block' ? 'blocked' : ''}`} role="button" tabIndex={0} aria-disabled={cp.verdict === 'block'} title={cp.text} onClick={go} onKeyDown={(e) => e.key === 'Enter' && go()}>
        <b>{ix.connectorPath(c.id)}</b><span class="small muted">{p.units[c.unitId].name} · {ix.pins(c.id).length} pin</span>
        <span class={`chip ${cp.verdict === 'ok' ? 'ok' : cp.verdict === 'review' ? 'warn' : cp.verdict === 'block' ? 'err' : ''}`} style="margin-left:auto">{cp.verdict === 'ok' ? 'Uygun' : cp.verdict === 'review' ? 'İncele' : cp.verdict === 'block' ? 'Engel' : 'Elle'}</span>
      </div>;
    })}
  </div>);
}

function ProjectInfo() {
  const s = useStore(); const p = s.project!;
  const upd = (k: 'name' | 'number' | 'revision', v: string) => act('Proje bilgisi', (w) => w.meta(k, v));
  return (<div class="dlg-b">
    {(['name', 'number', 'revision'] as const).map((k) => <div class="field"><label for={'pi-' + k}>{{ name: 'Proje adı', number: 'Proje no', revision: 'Revizyon' }[k]}</label><Txt id={'pi-' + k} value={p[k]} onCommit={(v: string) => upd(k, v)} /></div>)}
    <div class="field"><label>Kurum logosu</label><span>
      {p.settings.logoDataUrl && <img src={p.settings.logoDataUrl} alt="Logo" style="height:32px;vertical-align:middle;margin-right:8px" />}
      <button class="btn sm" onClick={async () => {
        const f = await pickFile('image/png,image/jpeg');
        if (!f) return;
        if (f.bytes.length > 600_000) { toast('Logo 600 KB sınırını aşıyor.', 'warn'); return; }
        let bin = ''; for (let i = 0; i < f.bytes.length; i += 0x8000) bin += String.fromCharCode(...f.bytes.subarray(i, i + 0x8000));
        const mime = f.bytes[0] === 0x89 ? 'image/png' : 'image/jpeg';
        act('Logo', (w) => w.meta('settings', { ...p.settings, logoDataUrl: `data:${mime};base64,${btoa(bin)}` }));
      }}>Seç (PNG/JPG)</button>
      {p.settings.logoDataUrl && <button class="btn sm ghost" onClick={() => act('Logo kaldır', (w) => w.meta('settings', { ...p.settings, logoDataUrl: undefined }))}>Kaldır</button>}
    </span></div>
    <p class="small muted">Oluşturuldu: {new Date(p.createdAt).toLocaleString('tr-TR')} · Biçim {p.format} v{p.version} · Model rev {p.modelRev}</p>
    {p.importLog?.map((l) => <div class="small muted">Aktarım: {l.from} · {l.warnings.length} not</div>)}
  </div>);
}

/** Referans belgesi seç (PDF, görsel, metin). Dosya proje içinde taşınır. */
async function readDoc(): Promise<Attachment | null> {
  const f = await pickFile('.pdf,.png,.jpg,.jpeg,.svg,.txt,application/pdf,image/*');
  if (!f) return null;
  if (f.bytes.length > MAX_ATTACH) { toast(`Dosya ${(f.bytes.length / 1e6).toFixed(1)} MB; sınır ${MAX_ATTACH / 1e6} MB.`, 'warn'); return null; }
  return { id: newId('file'), name: f.name, mime: mimeOf(f.name, f.bytes), size: f.bytes.length, data: b64(f.bytes), addedAt: new Date().toISOString() };
}
/** Dosya başka bir yerde (unit, connector, referans) kullanılıyor mu. */
function fileInUse(p: Project, fileId: Id) {
  return [...Object.values(p.units), ...Object.values(p.connectors)].some((x: any) => x.attachments?.includes(fileId))
    || p.rulePack.references.some((r) => r.fileId === fileId);
}

function RulesDialog() {
  const s = useStore(); const p = s.project!; const rp = p.rulePack;
  const upd = (f: Partial<typeof rp>) => act('Kural paketi', (w) => w.meta('rulePack', { ...rp, ...f, version: rp.version + 1 }));
  const [ex, setEx] = useState({ ruleId: packRules(p)[0]?.id ?? 'R-TERM', scope: '', reason: '', approvedBy: '' });
  const [amp, setAmp] = useState({ gauge: '', maxA: '', source: '', maxLengthM: '' });
  const [refDoc, setRefDoc] = useState<Attachment | null>(null);
  const setRefFile = (i: number, fileId: Id | undefined) => act(fileId ? 'Referansa belge ekle' : 'Referans belgesini kaldır', (w) => {
    const old = rp.references[i].fileId;
    if (fileId && !w.p.files[fileId] && pendingDoc.current?.id === fileId) w.put('files', pendingDoc.current);
    w.meta('rulePack', { ...rp, references: rp.references.map((r, j) => (j === i ? { ...r, fileId } : r)), version: rp.version + 1 });
    if (old && old !== fileId && !fileInUse(w.p, old)) w.del('files', old);
  });
  const pendingDoc = useRef<Attachment | null>(null);
  const pickDoc = async () => { const f = await readDoc(); pendingDoc.current = f; return f?.id ?? null; };
  const [ref, setRef] = useState({ standard: '', scope: '', approval: '' });
  const ix = idx();
  return (<div class="dlg-b">
    <p class="small muted">{rp.name} · {rp.id} v{rp.version}. Bağlantı denetimi ve çıktı denetimi aynı kural sonucunu kullanır. Standart uygunluğu iddiası yalnız kaynak, kapsam ve onay girildiğinde çıktıya yansır.</p>
    <div class="field"><label for="r-term">Pin yuvası başına sonlandırma</label><input id="r-term" type="number" min={1} max={4} value={rp.maxTerminationsPerCavity} onChange={(e) => upd({ maxTerminationsPerCavity: Number((e.target as HTMLInputElement).value) || 1 })} /></div>
    <RuleList />
    <h4>Referanslar</h4>
    {rp.references.map((r, i) => { const f = r.fileId ? p.files[r.fileId] : undefined; return <div class="actions small">
      <span style="flex:1">{r.standard} · {r.scope || 'kapsam yok'} · {r.approval || 'onay yok'}</span>
      {f ? <><button class="btn sm" title={`${f.name} · ${(f.size / 1024).toFixed(0)} KB`} onClick={() => set({ dialog: { kind: 'viewer', fileId: f.id, back: { kind: 'rules' } } })}>Aç: {f.name}</button>
        <button class="btn sm ghost" onClick={() => setRefFile(i, undefined)}>Belgeyi kaldır</button></>
        : <button class="btn sm ghost" onClick={async () => { const id = await pickDoc(); if (id) setRefFile(i, id); }}>Belge ekle</button>}
      <button class="btn sm ghost" onClick={() => act('Referans sil', (w) => { w.meta('rulePack', { ...rp, references: rp.references.filter((_, j) => j !== i), version: rp.version + 1 }); if (r.fileId && !fileInUse(w.p, r.fileId)) w.del('files', r.fileId); })}>Sil</button>
    </div>; })}
    <div class="actions"><input placeholder="Standart (ör. SAE AS50881 rev …)" value={ref.standard} onInput={(e) => setRef({ ...ref, standard: (e.target as HTMLInputElement).value })} /><input placeholder="Kapsam" value={ref.scope} onInput={(e) => setRef({ ...ref, scope: (e.target as HTMLInputElement).value })} /><input placeholder="Kurum onayı" value={ref.approval} onInput={(e) => setRef({ ...ref, approval: (e.target as HTMLInputElement).value })} />
      <button class="btn sm ghost" onClick={async () => { const f = await readDoc(); if (f) setRefDoc(f); }}>{refDoc ? `Belge: ${refDoc.name}` : 'Belge seç (PDF…)'}</button>
      <button class="btn sm" disabled={!ref.standard} onClick={() => {
        const doc = refDoc;
        act('Referans ekle', (w) => { if (doc) w.put('files', doc); w.meta('rulePack', { ...rp, references: [...rp.references, { ...ref, approval: ref.approval || undefined, fileId: doc?.id }], version: rp.version + 1 }); });
        setRef({ standard: '', scope: '', approval: '' }); setRefDoc(null);
      }}>Ekle</button></div>
    <h4>Kurum wire varsayılanları</h4>
    <p class="small muted" style="margin:0 0 6px">Yeni wire’lara hat türüne göre otomatik atanır; wire başına giriş gerekmez. Mevcut wire’lar değişmez.</p>
    <table class="maptable" style="margin-bottom:8px">
      <thead><tr><th>Hat türü</th><th>Wire type</th><th style="width:70px">Gauge</th><th>Renk (+)</th><th>Renk (−)</th></tr></thead>
      <tbody>{(['comm', 'power', 'ground', 'discrete', 'shield', 'analog'] as const).map((k) => {
        const d = rp.wireDefaults?.[k] ?? DEFAULT_WIRES[k];
        const setD = (f: string, v: string) => upd({ wireDefaults: { ...(rp.wireDefaults ?? DEFAULT_WIRES), [k]: { ...d, [f]: v } } });
        return <tr><td>{KIND_LABEL[k]}</td>
          {(['wireType', 'gauge', 'color', 'colorMinus'] as const).map((f) => <td><Txt class="cell" aria-label={`${KIND_LABEL[k]} ${f}`} value={(d as any)[f] ?? ''} onCommit={(v: string) => setD(f, v)} /></td>)}</tr>;
      })}</tbody>
    </table>
    <h4>Kaynaklı ampasite (kurum tablosu)</h4>
    {!rp.ampacity.length && <div class="small muted">Tanımlı değil: akım kontrolleri “açık” kalır.</div>}
    {rp.ampacity.length > 0 && <table class="maptable" style="margin-bottom:8px">
      <thead><tr><th style="width:70px">AWG</th><th style="width:90px">Maks A</th><th style="width:110px">Maks uzunluk (m)</th><th>Kaynak belge / koşul</th><th style="width:60px"></th></tr></thead>
      <tbody>{rp.ampacity.map((a, i) => {
        const setA = (f: Partial<typeof a>) => upd({ ampacity: rp.ampacity.map((x, j) => (j === i ? { ...x, ...f } : x)) });
        return <tr>
          <td><Txt class="cell" aria-label={`AWG ${a.gauge} gauge`} value={a.gauge} onCommit={(v: string) => v.trim() && setA({ gauge: v.trim() })} /></td>
          <td><Txt class="cell" aria-label={`AWG ${a.gauge} maks A`} value={String(a.maxA)} onCommit={(v: string) => { const n = parseDecimal(v); if (n !== null) setA({ maxA: n }); }} /></td>
          <td><Txt class="cell" placeholder="sınır yok" aria-label={`AWG ${a.gauge} maks uzunluk`} value={a.maxLengthM === undefined ? '' : String(a.maxLengthM)} onCommit={(v: string) => setA({ maxLengthM: parseDecimal(v) ?? undefined })} /></td>
          <td><Txt class="cell" aria-label={`AWG ${a.gauge} kaynak`} value={a.source} onCommit={(v: string) => v.trim() && setA({ source: v.trim() })} /></td>
          <td><button class="btn sm ghost" onClick={() => upd({ ampacity: rp.ampacity.filter((_, j) => j !== i) })}>Sil</button></td>
        </tr>;
      })}</tbody></table>}
    <div class="actions"><input placeholder="AWG" style="width:70px" value={amp.gauge} onInput={(e) => setAmp({ ...amp, gauge: (e.target as HTMLInputElement).value })} /><input placeholder="Maks A" style="width:80px" value={amp.maxA} onInput={(e) => setAmp({ ...amp, maxA: (e.target as HTMLInputElement).value })} /><input placeholder="Maks uzunluk (m)" style="width:130px" value={amp.maxLengthM} onInput={(e) => setAmp({ ...amp, maxLengthM: (e.target as HTMLInputElement).value })} /><input placeholder="Kaynak belge / koşul" value={amp.source} onInput={(e) => setAmp({ ...amp, source: (e.target as HTMLInputElement).value })} />
      <button class="btn sm" disabled={!amp.gauge || parseDecimal(amp.maxA) === null || !amp.source || (amp.maxLengthM.trim() !== '' && parseDecimal(amp.maxLengthM) === null)} onClick={() => { upd({ ampacity: [...rp.ampacity, { gauge: amp.gauge.trim(), maxA: parseDecimal(amp.maxA)!, source: amp.source, maxLengthM: parseDecimal(amp.maxLengthM) ?? undefined }] }); setAmp({ gauge: '', maxA: '', source: '', maxLengthM: '' }); }}>Ekle</button></div>
    <p class="small muted" style="margin:4px 0 0">Maks uzunluk: ampasite değerinin geçerli olduğu en büyük wire uzunluğu. Daha uzun wire R-CURRENT engel verir; uzunluğu girilmemiş wire İncele kalır.</p>
    <h4>İstisnalar</h4>
    {rp.exceptions.map((e) => <div class="finding"><span class="rid">{packRules(p).find((r) => r.id === e.ruleId)?.code ?? e.ruleId}</span>{e.reason} · kapsam: {e.scope.map((id) => S.project!.pins[id] ? ix.pinPath(id) : id).join(', ') || 'tüm proje'} · {e.approvedBy || 'onaysız'} <button class="btn sm ghost" onClick={() => upd({ exceptions: rp.exceptions.filter((x) => x.id !== e.id) })}>Kaldır</button></div>)}
    <div class="actions">
      <select value={ex.ruleId} onChange={(e) => setEx({ ...ex, ruleId: (e.target as HTMLSelectElement).value })}>{packRules(p).map((r) => <option value={r.id}>{r.code} · {r.name}</option>)}</select>
      <input placeholder="Kapsam: pin yolları (A/J1/2, …) boş = tümü" value={ex.scope} onInput={(e) => setEx({ ...ex, scope: (e.target as HTMLInputElement).value })} />
      <input placeholder="Gerekçe (zorunlu)" value={ex.reason} onInput={(e) => setEx({ ...ex, reason: (e.target as HTMLInputElement).value })} />
      <input placeholder="Onaylayan" value={ex.approvedBy} onInput={(e) => setEx({ ...ex, approvedBy: (e.target as HTMLInputElement).value })} />
      <button class="btn sm" disabled={!ex.reason} onClick={() => {
        const scope = ex.scope.split(',').map((x) => x.trim()).filter(Boolean).map((path) => ix.find(path, 5).find((r) => r.type === 'pin' && r.path === path)?.id).filter(Boolean) as Id[];
        upd({ exceptions: [...rp.exceptions, { id: newId('exc'), ruleId: ex.ruleId, scope, reason: ex.reason, approvedBy: ex.approvedBy || undefined }] });
        setEx({ ruleId: packRules(p)[0]?.id ?? 'R-TERM', scope: '', reason: '', approvedBy: '' });
      }}>İstisna ekle</button>
    </div>
  </div>);
}

const KINDS: (SignalKind | 'any')[] = ['any', 'comm', 'power', 'ground', 'discrete', 'shield', 'analog', 'unknown'];
const kindText = (k: SignalKind | 'any') => (k === 'any' ? 'Herhangi' : KIND_LABEL[k]);
const sel = (e: Event) => (e.target as HTMLSelectElement).value;

/** Kural listesi: her kuralda aynı alanlar (kod, ad, açıklama, uç koşulu, protokol, düzey). Kural silinir ya da eklenir. Ctrl+Z ile geri alınır. */
function RuleList() {
  const s = useStore(); const p = s.project!; const rp = p.rulePack;
  const rules = packRules(p);
  const [err, setErr] = useState('');
  const [rev, setRev] = useState(0);
  const save = (next: RuleDef[], label = 'Kural paketi') => {
    const e = validateRules(next); setErr(e ?? '');
    if (e) { setRev(rev + 1); return false; } // reddedilen değer kutuda kalmasın
    act(label, (w) => w.meta('rulePack', { ...rp, rules: next, version: rp.version + 1 }));
    return true;
  };
  const edit = (id: string, f: Partial<RuleDef>) => save(rules.map((r) => (r.id === id ? { ...r, ...f } : r)));
  const when = (r: RuleDef) => r.when ?? { aKind: 'any' as const, bKind: 'any' as const };
  const editW = (r: RuleDef, f: Partial<NonNullable<RuleDef['when']>>) => {
    const w = { ...when(r), ...f };
    edit(r.id, { when: w.aKind === 'any' && w.bKind === 'any' && !w.protocol ? undefined : w });
  };
  const missing = builtinRules().filter((b) => !rules.some((r) => r.id === b.id));
  const blank = { code: '', name: '', description: '', aKind: 'any' as SignalKind | 'any', bKind: 'any' as SignalKind | 'any', protocol: '', verdict: 'review' };
  const [nr, setNr] = useState(blank);
  const inp = (k: keyof typeof blank) => (e: Event) => setNr({ ...nr, [k]: (e.target as HTMLInputElement).value });
  const kindSel = (label: string, v: string, on: (e: Event) => void) => <select class="cell" aria-label={label} value={v} onChange={on}>{KINDS.map((k) => <option value={k}>{kindText(k)}</option>)}</select>;
  const verdictSel = (label: string, v: string, on: (e: Event) => void, builtin: boolean) => <select class="cell" aria-label={label} value={v} onChange={on}>
    {builtin && <option value="">Kurala göre</option>}<option value="review">İncele</option><option value="block">Engel</option></select>;
  return (<>
    <h4>Kural listesi</h4>
    <p class="small muted" style="margin:0 0 6px">Her kuralda kod, ad, açıklama, uç koşulu ve düzey değiştirilir. Uç koşulu R-KIND gibi kurallarda kapsamdır: kural yalnız koşula uyan iki pin arası bağlantıda bulgu verir (net, mating ve akım bulgularına uygulanmaz). Yeni kural koşula uyan her bağlantıda bulgu verir; koşulu olmayan yeni kural yalnız listede durur. Silinen kural denetlenmez. Ctrl+Z ile geri alınır.</p>
    <table class="maptable rules-t" style="margin-bottom:8px;table-layout:fixed">
      <colgroup><col style="width:122px" /><col style="width:160px" /><col /><col style="width:140px" /><col style="width:140px" /><col style="width:96px" /><col style="width:132px" /><col style="width:64px" /></colgroup>
      <thead><tr><th>Kod</th><th>Ad</th><th>Açıklama</th><th>Uç A</th><th>Uç B</th><th>Protokol</th><th>Düzey</th><th></th></tr></thead>
      <tbody key={rev}>{rules.map((r) => { const b = isBuiltin(r.id); const w = when(r); return <tr>
        <td><Txt class="cell" aria-label={`${r.code} kod`} value={r.code} onCommit={(v: string) => edit(r.id, { code: v.trim() })} /></td>
        <td><Txt class="cell" aria-label={`${r.code} ad`} value={r.name} onCommit={(v: string) => edit(r.id, { name: v })} /></td>
        <td><Txt class="cell" aria-label={`${r.code} açıklama`} title={r.description} value={r.description} onCommit={(v: string) => edit(r.id, { description: v })} /></td>
        <td>{kindSel(`${r.code} uç A türü`, w.aKind, (e) => editW(r, { aKind: sel(e) as any }))}</td>
        <td>{kindSel(`${r.code} uç B türü`, w.bKind, (e) => editW(r, { bKind: sel(e) as any }))}</td>
        <td><Txt class="cell" placeholder="—" aria-label={`${r.code} protokol`} value={w.protocol ?? ''} onCommit={(v: string) => editW(r, { protocol: v.trim() || undefined })} /></td>
        <td>{verdictSel(`${r.code} düzey`, r.verdict ?? (b ? '' : 'review'), (e) => edit(r.id, { verdict: (sel(e) || undefined) as any }), b)}</td>
        <td><button class="btn sm ghost" aria-label={`${r.code} sil`} title="Kuralı sil" onClick={() => save(rules.filter((x) => x.id !== r.id), 'Kural sil')}>Sil</button></td>
      </tr>; })}</tbody>
      <tfoot><tr>
        <td><input class="cell" placeholder="Yeni kod" aria-label="Yeni kural kod" value={nr.code} onInput={inp('code')} /></td>
        <td><input class="cell" placeholder="Ad" aria-label="Yeni kural ad" value={nr.name} onInput={inp('name')} /></td>
        <td><input class="cell" placeholder="Açıklama / gerekçe" aria-label="Yeni kural açıklama" value={nr.description} onInput={inp('description')} /></td>
        <td>{kindSel('Yeni kural uç A türü', nr.aKind, inp('aKind'))}</td>
        <td>{kindSel('Yeni kural uç B türü', nr.bKind, inp('bKind'))}</td>
        <td><input class="cell" placeholder="—" aria-label="Yeni kural protokol" value={nr.protocol} onInput={inp('protocol')} /></td>
        <td>{verdictSel('Yeni kural düzey', nr.verdict, inp('verdict'), false)}</td>
        <td><button class="btn sm" disabled={!nr.code.trim() || !nr.name.trim()} onClick={() => {
          const w = nr.aKind === 'any' && nr.bKind === 'any' && !nr.protocol.trim() ? undefined : { aKind: nr.aKind, bKind: nr.bKind, protocol: nr.protocol.trim() || undefined };
          const r: RuleDef = { id: newId('rule'), code: nr.code.trim(), name: nr.name.trim(), description: nr.description.trim(), when: w, verdict: nr.verdict as 'block' | 'review' };
          if (save([...rules, r], 'Kural ekle')) setNr(blank);
        }}>Ekle</button></td>
      </tr></tfoot>
    </table>
    {err && <div class="finding block" role="alert">{err}</div>}
    {missing.length > 0 && <div class="actions"><span class="small muted">Silinen kural: {missing.map((m) => m.code).join(', ')}</span>
      <button class="btn sm ghost" onClick={() => save([...rules, ...missing], 'Silinen kuralları geri ekle')}>Geri ekle</button></div>}
  </>);
}

function Checks() {
  const p = S.project!; const ix = idx();
  const f = projectChecks();
  const [show, setShow] = useState<'all' | 'block' | 'review'>('block');
  const blocks = f.filter((x) => x.verdict === 'block'), reviews = f.filter((x) => x.verdict === 'review');
  const list = show === 'block' ? blocks : show === 'review' ? reviews : f;
  const byRule = new Map<string, number>(); for (const x of f) byRule.set(x.code ?? x.ruleId, (byRule.get(x.code ?? x.ruleId) ?? 0) + 1);
  const pending = planAutoConnect(p);
  const unusedSig = Object.values(p.pins).filter((x) => x.signal && !ix.wiresOfPin(x.id).length && x.state === 'open').length;
  return (<div class="dlg-b">
    <div class="actions" style="margin-bottom:10px">
      <div class="seg" role="group" aria-label="Süzgeç">
        <button aria-pressed={show === 'block'} onClick={() => setShow('block')}>Engel ({blocks.length})</button>
        <button aria-pressed={show === 'review'} onClick={() => setShow('review')}>İncele ({reviews.length})</button>
        <button aria-pressed={show === 'all'} onClick={() => setShow('all')}>Tümü ({f.length})</button>
      </div>
      {[...byRule.entries()].map(([k, n]) => <span class="chip" title={packRules(p).find((r) => r.code === k)?.description ?? ''}>{k} {n}</span>)}
    </div>
    <div class="small muted" style="margin-bottom:8px">Bağlantı ve çıktı denetimi aynı kuralları kullanır. {pending.groups.length > 0 ? `${pending.groups.length} net henüz bağlanmamış (Otomatik bağla).` : 'Bağlanmayı bekleyen net yok.'} Bağlanmamış adlandırılmış pin: {unusedSig}.</div>
    {list.length === 0 && <div class="finding" style="border-color:var(--ok);background:var(--ok-bg)">Bu süzgeçte bulgu yok.</div>}
    {list.slice(0, 300).map((x) => (
      <div class={`finding ${x.verdict === 'block' ? 'block' : ''}`} role={x.refs[0] ? 'button' : undefined} tabIndex={x.refs[0] ? 0 : undefined} style={x.refs[0] ? 'cursor:pointer' : ''}
        onClick={() => { if (x.refs[0] && p.wires[x.refs[0]]) { set({ dialog: null, view: 'schema', schemaView: 'physical' }); select({ type: 'wire', id: x.refs[0] }, { focus: true }); } }}>
        <span class="rid">{x.code ?? x.ruleId}</span>{x.message}{x.exception && <div class="small">{x.exception}</div>}
      </div>
    ))}
    {list.length > 300 && <div class="small muted">… {list.length - 300} bulgu daha</div>}
  </div>);
}

function AutoConnect() {
  const p = S.project!; const ix = idx();
  const plan = useMemo(() => planAutoConnect(p), [p.modelRev]);
  const buses = plan.groups.filter((g) => g.bus);
  const nWires = plan.harnesses.reduce((s, h) => s + h.wires, 0);
  return (<>
    <div class="dlg-b">
      <p style="margin-top:0">Aynı sinyal (net) adını taşıyan ve henüz bağlanmamış pinler aynı nettir. İki uçlu adlar wire, üç ve daha fazla uçlu adlar splice’lı branch olarak bağlanır. Wire type, gauge ve renk kurum varsayılanlarından gelir; kablajlar unit çiftine göre gruplanır.</p>
      {plan.groups.length === 0 ? <div class="finding">Bağlanacak yeni net yok. Pin tablolarında karşılıklı uçlara aynı sinyal adını verin (ör. IMU_FC_TXD+).</div> : <>
        <div class="actions" style="margin-bottom:10px"><span class="chip ok">{plan.groups.length} net</span><span class="chip">~{nWires} hat</span><span class="chip">{buses.length} veri yolu (splice)</span><span class="chip">{plan.harnesses.length} kablaj</span>{plan.skipped.length > 0 && <span class="chip warn">{plan.skipped.length} atlandı</span>}</div>
        <table class="maptable">
          <thead><tr><th>Kablaj (unit çifti)</th><th>Uçlar</th><th style="width:70px">Wire</th></tr></thead>
          <tbody>{plan.harnesses.map((h) => <tr><td><b>{h.name}</b>{Object.values(p.harnesses).some((x) => x.name === h.name) && <span class="chip" style="margin-left:6px">mevcut</span>}</td><td class="why">{h.units.join(', ')}</td><td>{h.wires}</td></tr>)}</tbody>
        </table>
        {buses.length > 0 && <><h4>Veri yolları ve dağıtımlar</h4>{buses.map((g) => <div class="small" style="margin:2px 0"><b>{g.signal}</b>: {g.pins.map((id) => ix.pinPath(id)).join(' · ')}</div>)}</>}
      </>}
      {plan.skipped.length > 0 && <><h4>Bağlanmayanlar ({plan.skipped.length})</h4>{plan.skipped.map((s) => <div class={`finding ${s.findings ? 'block' : ''}`}><b>{s.signal}</b>: {s.reason} <span class="why">({s.pins.map((id) => ix.pinPath(id)).join(', ')})</span></div>)}</>}
      <p class="small muted">Tek uçlu adlar (ör. bakım/test pinleri, dış bağlantılar) bağlanmaz ve test kapsamında “kullanılmayan pin” olarak görünür.</p>
    </div>
    <div class="dlg-f">
      <button class="btn" onClick={() => set({ dialog: null })}>Vazgeç</button>
      <button class="btn primary" disabled={!plan.groups.length} onClick={() => {
        const r = act(`Otomatik bağla: ${plan.groups.length} net`, (w) => applyAutoConnect(w, plan));
        if (!r) return;
        set({ dialog: null, view: 'schema', schemaView: 'physical', fitRequest: S.fitRequest + 1 });
        toast(`${r.wires} hat, ${r.splices} splice, ${r.harnesses} yeni kablaj oluşturuldu. Tek adımda geri almak için Ctrl+Z.`, 'ok', { label: 'Doküman paketi', run: () => downloadDocPackage() });
      }}>Hepsini bağla</button>
    </div>
  </>);
}

function Help() {
  const rows: [string, string][] = [
    ['Ctrl+S', 'Kaydet (Ctrl+Shift+S farklı kaydet)'], ['Ctrl+K / Ctrl+F', 'Projede ara'], ['Ctrl+Z / Ctrl+Y', 'Geri al / yinele'],
    ['Ctrl+C / Ctrl+V', 'Seçili unit’i kopyala / yapıştır'], ['Delete', 'Seçimi sil (geri alınabilir)'], ['Esc', 'Pencere, önizleme veya seçimi kapat'],
    ['Şema: Tab', 'Units arasında dolaş'], ['Şema: ok tuşları', 'Seçili unit(ler)i bir ızgara adımı taşı (Shift: 5 adım)'], ['Şema: Enter', 'Seçili unit’i düzenle'],
    ['Şema: F, +, −', 'Sığdır, yakınlaştır, uzaklaştır'], ['Şema: Shift+tık', 'Seçili connector’ı tıklanan connector’a bağla; unit’te çoklu seçime ekle'],
    ['Şema: G', 'Snap aç/kapat (16 px ızgara)'], ['Şema: Shift+sürükle', 'Kutu seçimi (boş alanda)'], ['Şema: Ctrl+A', 'Görünümdeki tüm unit’leri seç'],
    ['Şema: hattı sürükle', 'Segmenti aşağı/yukarı (sağa/sola) kaydır; sağ tık → Güzergâhı otomatiğe döndür'], ['Şema: etiketi sürükle', 'Hat etiketini taşı'],
    ['Pin tablosu: Enter/↓ ↑', 'Aynı sütunda alt/üst satır'], ['Pin tablosu: Ctrl+V', 'Excel’den çok satır/sütun yapıştır'],
  ];
  return <div class="dlg-b">{rows.map(([k, v]) => <div class="linkrow"><span class="kbd" style="font-size:13px">{k}</span><span>{v}</span></div>)}
    <p class="small muted">Her sürükle-bırak işleminin tıklama karşılığı vardır: unit taşıma için ok tuşları, connector bağlama için “Bağla…”, port tarafı ve güzergâh sıfırlama için sağ tık menüsü.</p></div>;
}

/** Ekli dosya görüntüleyici: PDF ve görseller uygulama içinde. */
function FileViewer({ fileId }: { fileId: Id }) {
  const a = S.project?.files?.[fileId];
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { const b = fileBlob(fileId); if (!b) return; const u = URL.createObjectURL(b); setUrl(u); return () => URL.revokeObjectURL(u); }, [fileId]);
  if (!a) return <div class="dlg-b">Dosya bulunamadı.</div>;
  return (<>
    <div class="dlg-b viewer">
      {!url ? 'Yükleniyor…' : a.mime === 'application/pdf' ? <iframe title={a.name} src={url} /> : a.mime.startsWith('image/') ? <img alt={a.name} src={url} /> : <div class="empty">Bu dosya türü önizlenemiyor. İndirip açın.</div>}
    </div>
    <div class="dlg-f"><span class="small muted" style="flex:1">{a.name} · {(a.size / 1024).toFixed(0)} KB · {new Date(a.addedAt).toLocaleString('tr-TR')}</span><button class="btn" onClick={() => downloadFile(fileId)}>İndir</button></div>
  </>);
}
