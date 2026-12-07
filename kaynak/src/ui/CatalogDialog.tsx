import { useEffect, useMemo, useState } from 'preact/hooks';
import { familyOf, FAMILIES } from '../catalog/families';
import { withViews, addMate, importLibraryParts, libraryError, libraryParts, matesOf, partIndex, PartIndex, partsFromJson, partsToCsv, partsToJson, removeLibraryPart, removeMate, suggestMates, upsertLibraryPart } from '../catalog/library';
import { generatePins, updateConnector } from '../model/commands';
import { CatalogFile, CatalogPart, CatalogView, Id } from '../model/types';
import { parseDelimited, previewCatalogImport } from '../io/table';
import { readXlsx } from '../export/xlsx';
import { act, downloadBlob, idx, pickFile, S, set, toast, useStore } from './store';
import { VerChips } from './Inspector';
import { catalogFileBlob, downloadCatalogFile, pickCatalogFile, pickCatalogView } from './catalogFiles';

type Target = { connectorId?: Id; field?: 'catalogPartId' | 'matingPartId'; harnessEndId?: Id };

/** Seçilen parçayı connector'a uygula: eş parça ve pin sayısı otomatik. */
function applyPart(c: CatalogPart, t: Target, pix: PartIndex) {
  const p = S.project!;
  const ix = idx();
  let msg = `${c.partNumber} seçildi`;
  act('Katalog parçası seç', (w) => {
    const ensure = (x: CatalogPart) => { if (!w.p.catalog[x.id]) w.put('catalog', x); };
    ensure(c);
    if (t.connectorId && t.field) {
      updateConnector(w, t.connectorId, { [t.field]: c.id });
      const con = w.p.connectors[t.connectorId];
      if (t.field === 'catalogPartId') {
        // eş parça: katalogdaki ilk eş (aynı aile/shell/insert, zıt gender ve gövde)
        const mate = matesOf(c, pix).map((m) => m.part)[0];
        if (mate && !con.matingPartId) { ensure(mate); updateConnector(w, t.connectorId, { matingPartId: mate.id }); msg += `; mating part ${mate.partNumber} otomatik`; }
        // pin sayısı: connector boşsa katalogdaki kontak sayısı kadar pin
        if (c.pinCount && !ix.pins(t.connectorId).length) { generatePins(w, t.connectorId, c.pinCount); msg += `; ${c.pinCount} pin oluşturuldu`; }
      }
    }
    if (t.harnessEndId) w.patch('harnessEnds', t.harnessEndId, { matingPartId: c.id });
  });
  set({ dialog: null });
  toast(`${msg}. AWG ${c.awgMin ?? '?'}–${c.awgMax ?? '?'}, ${c.gender ?? ''} ${c.shellType ?? ''}.`);
  void p;
}

export function CatalogDialog({ d }: { d: Target }) {
  const s = useStore(); const p = s.project!;
  const [tab, setTab] = useState<'browse' | 'library'>('browse');
  const [fam, setFam] = useState<string>('all');
  const [q, setQ] = useState('');
  const [minPins, setMinPins] = useState('');
  const [gender, setGender] = useState('');
  const [st, setSt] = useState('');
  const [term, setTerm] = useState('');
  const [libVer, setLibVer] = useState(0);
  // Düzenle: parça düzenleyici katalog içinde açılır; katalog, filtreler ve seçim hedefi korunur.
  const [editing, setEditing] = useState<{ partId?: Id } | null>(null);
  const pix = useMemo(() => partIndex(p.catalog), [p.modelRev, libVer]);
  const all = pix.list;
  const mateMap = useMemo(() => { const m = new Map<Id, CatalogPart[]>(); return (c: CatalogPart) => { let r = m.get(c.id); if (!r) { r = matesOf(c, pix).map((x) => x.part); m.set(c.id, r); } return r; }; }, [pix]);
  const con = d.connectorId ? p.connectors[d.connectorId] : undefined;
  const dev = con?.catalogPartId ? p.catalog[con.catalogPartId] : undefined;
  const need = con ? idx().pins(con.id).filter((x) => x.signal).length : 0;
  const devMates = useMemo(() => new Set(dev ? matesOf(dev, pix).map((m) => m.part.id) : []), [dev, pix]);
  const list = useMemo(() => {
    const n = q.toLocaleLowerCase('tr').replace(/\s+/g, '');
    let r = all.filter((c) => c.kind === 'connector');
    if (fam === 'lib') r = libraryParts();
    else if (fam === 'project') r = Object.values(p.catalog);
    else if (fam !== 'all') r = r.filter((c) => familyOf(c) === fam);
    if (n) r = r.filter((c) => [c.partNumber, c.name, c.family, c.insert, c.shell, c.manufacturer].filter(Boolean).join(' ').toLocaleLowerCase('tr').replace(/\s+/g, '').includes(n));
    if (minPins) r = r.filter((c) => (c.pinCount ?? 0) >= Number(minPins));
    if (gender) r = r.filter((c) => c.gender === gender);
    if (st) r = r.filter((c) => c.shellType === st);
    if (term) r = r.filter((c) => c.termination === term);
    // mating part seçiliyorsa: önce cihaz parçasının eşleri
    r = r.sort((a, b) => (a.pinCount ?? 0) - (b.pinCount ?? 0));
    // mating part seçiliyorsa: önce cihaz parçasının eşleri (iki yön)
    if (d.field === 'matingPartId' && devMates.size) r = [...r.filter((c) => devMates.has(c.id)), ...r.filter((c) => !devMates.has(c.id))];
    return r.slice(0, 300);
  }, [all, fam, q, minPins, gender, st, term, devMates]);
  // arama önerisi: ilk sonuçların eşleri (“mates with”)
  const mateHints = useMemo(() => (q.trim() ? list.slice(0, 4).map((c) => ({ c, mates: mateMap(c) })).filter((x) => x.mates.length).slice(0, 3) : []), [list, q]);
  const counts = useMemo(() => Object.fromEntries(FAMILIES.map((f) => [f.key, all.filter((c) => familyOf(c) === f.key).length])), [all]);
  const target = d.connectorId || d.harnessEndId;
  return (
    <div class="catalog">
      <div class="catalog-side">
        <div class="seg" role="tablist"><button aria-pressed={tab === 'browse'} onClick={() => setTab('browse')}>Katalog</button><button aria-pressed={tab === 'library'} onClick={() => setTab('library')}>Kurum kütüphanesi</button></div>
        {tab === 'browse' && <div class="famlist">
          <button class="fam" aria-pressed={fam === 'all'} onClick={() => setFam('all')}><b>Tümü</b><span>{all.filter((c) => c.kind === 'connector').length}</span></button>
          {FAMILIES.map((f) => <button class="fam" aria-pressed={fam === f.key} onClick={() => setFam(f.key)} title={f.note}><b>{f.name}</b><span>{counts[f.key]}</span><small>{f.note}</small></button>)}
          <button class="fam" aria-pressed={fam === 'lib'} onClick={() => setFam('lib')}><b>Kurum kütüphanesi</b><span>{libraryParts().length}</span></button>
          <button class="fam" aria-pressed={fam === 'project'} onClick={() => setFam('project')}><b>Bu projede</b><span>{Object.keys(p.catalog).length}</span></button>
        </div>}
        {target && con && <div class="small muted" style="padding:8px 4px">{d.field === 'matingPartId' ? 'Mating part' : 'Device part'} → <b>{idx().connectorPath(con.id)}</b>{need ? ` · ${need} sinyal tanımlı` : ''}{dev && d.field === 'matingPartId' ? ` · device ${dev.partNumber}` : ''}</div>}
      </div>
      {editing ? <div class="catalog-main cat-edit"><CatalogEdit partId={editing.partId} onDone={() => { setEditing(null); setLibVer((n) => n + 1); }} /></div> : tab === 'browse' ? (
        <div class="catalog-main">
          <div class="filters">
            <input autoFocus aria-label="Katalogda ara" placeholder="Part no, insert, shell…" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
            <input aria-label="En az pin" placeholder="≥ pin" inputMode="numeric" value={minPins} onInput={(e) => setMinPins((e.target as HTMLInputElement).value)} style="width:80px" />
            <select aria-label="Gender" value={gender} onChange={(e) => setGender((e.target as HTMLSelectElement).value)}><option value="">Pin / socket</option><option value="pin">Pin (male)</option><option value="socket">Socket (female)</option></select>
            <select aria-label="Shell type" value={st} onChange={(e) => setSt((e.target as HTMLSelectElement).value)}><option value="">Plug / receptacle</option><option value="plug">Plug</option><option value="receptacle">Receptacle</option></select>
            <select aria-label="Termination" value={term} onChange={(e) => setTerm((e.target as HTMLSelectElement).value)}><option value="">Termination</option><option value="crimp">Crimp</option><option value="solder">Solder</option><option value="pre-wired">Pre-wired</option></select>
          </div>
          {!!mateHints.length && <div class="mate-hints" aria-label="Mates with önerileri">
            {mateHints.map(({ c, mates }) => <div class="small"><b>{c.partNumber}</b> <span class="muted">mates with</span> {mates.slice(0, 6).map((m) => <button class="chip ok" title={`${m.name} · aramaya al`} onClick={() => setQ(m.partNumber)}>{m.partNumber}</button>)}{mates.length > 6 && <span class="muted"> +{mates.length - 6}</span>}</div>)}
          </div>}
          <div class="ctable-wrap">
            <table class="maptable ctable">
              <thead><tr><th>Part no</th><th>Pin</th><th>Contact</th><th>AWG</th><th>Gender</th><th>Shell</th><th>Term.</th><th>Doğrulama</th><th /></tr></thead>
              <tbody>{list.map((c) => {
                const isMate = d.field === 'matingPartId' && devMates.has(c.id);
                const mates = mateMap(c);
                const fit = need && c.pinCount ? c.pinCount >= need : true;
                return (
                  <tr class={isMate ? 'mate' : ''}>
                    <td><b>{c.partNumber}</b>{isMate && <span class="chip ok" style="margin-left:6px">eş</span>}{(c.datasheet || c.views?.length) && <span class="chip" style="margin-left:6px" title="Ekli dosyalar">{[c.datasheet && 'datasheet', c.views?.length && `${c.views.length} görünüm`].filter(Boolean).join(' · ')}</span>}<div class="why">{c.name}</div>
                      {!!mates.length && <div class="why mates-with">Mates with: {mates.slice(0, 3).map((m, i) => <>{i ? ', ' : ''}<button class="mlink" title="Aramaya al" onClick={() => setQ(m.partNumber)}>{m.partNumber}</button></>)}{mates.length > 3 && ` +${mates.length - 3}`}</div>}</td>
                    <td class={fit ? '' : 'bad'}>{c.pinCount ?? '—'}</td><td>{c.contactSize ? '#' + c.contactSize : '—'}</td><td>{c.awgMin ? `${c.awgMin}–${c.awgMax}` : '—'}</td>
                    <td>{c.gender || '—'}</td><td>{c.shellType || '—'}</td><td>{c.termination || '—'}</td>
                    <td><span class={`chip ${c.verification.partNumber === 'verified' ? 'ok' : 'warn'}`}>{c.verification.partNumber === 'verified' ? 'doğrulandı' : 'doğrulanmadı'}</span></td>
                    <td class="actions" style="flex-wrap:nowrap">{target && <button class="btn sm primary" onClick={() => applyPart(c, d, pix)}>Seç</button>}<button class="btn sm ghost" title="Kurum kütüphanesine kopyala ve düzenle" onClick={() => setEditing({ partId: c.id })}>Düzenle</button></td>
                  </tr>
                );
              })}</tbody>
            </table>
            {list.length === 300 && <div class="small muted" style="padding:6px">İlk 300 sonuç; filtreyi daraltın.</div>}
          </div>
          <div class="small muted" style="padding-top:6px">Standart aile kayıtları ekleme düzeni tablolarından üretilmiştir (MIL-DTL-38999 III, 26482 I, D-Sub, Micro-D; Amphenol, Glenair, ITT Cannon vb. üretir). Üreticiye özel PN üretilmez; tümü “doğrulanmadı” durumundadır.</div>
        </div>
      ) : <LibraryTab onChange={() => setLibVer(libVer + 1)} onEdit={(partId) => setEditing({ partId })} />}
    </div>
  );
}

function LibraryTab({ onChange, onEdit }: { onChange: () => void; onEdit: (partId?: Id) => void }) {
  const [, force] = useState(0);
  const lib = libraryParts();
  const p = S.project!;
  const imp = async () => {
    const f = await pickFile('.json,.csv,.tsv,.xlsx,application/json');
    if (!f) return;
    try {
      let parts: CatalogPart[];
      if (/\.json$/i.test(f.name)) parts = partsFromJson(f.text);
      else { const rows = /\.xlsx$/i.test(f.name) ? await readXlsx(f.bytes) : parseDelimited(f.text); const pv = previewCatalogImport(rows, {}, f.name); parts = [...pv.add, ...pv.changed.map((c) => c.next)]; if (pv.errors.length) toast(`${pv.errors.length} satır hatası atlandı`, 'warn'); }
      if (!confirm(`${parts.length} parça kurum kütüphanesine eklenecek / güncellenecek. Devam edilsin mi?`)) return;
      importLibraryParts(parts); onChange(); force((n) => n + 1); toast(`${parts.length} parça içe alındı.`);
    } catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <div class="catalog-main">
      <div class="actions" style="margin-bottom:8px">
        <button class="btn primary" onClick={() => onEdit()}>Yeni parça</button>
        <button class="btn" onClick={imp}>İçe aktar (JSON / CSV / XLSX)</button>
        <button class="btn" disabled={!lib.length} onClick={() => downloadBlob(new Blob([partsToJson(lib)], { type: 'application/json' }), 'demet-katalog.json')}>Dışa aktar JSON</button>
        <button class="btn" disabled={!lib.length} onClick={() => downloadBlob(new Blob([partsToCsv(lib)], { type: 'text/csv' }), 'demet-katalog.csv')}>Dışa aktar CSV</button>
        <button class="btn" onClick={() => downloadBlob(new Blob([partsToCsv(Object.values(p.catalog))], { type: 'text/csv' }), 'proje-katalogu.csv')}>Proje kataloğu CSV</button>
      </div>
      <div class="ctable-wrap">
        <table class="maptable ctable">
          <thead><tr><th>Part no</th><th>Ad</th><th>Pin</th><th>AWG</th><th>Gender</th><th>Shell</th><th /></tr></thead>
          <tbody>{lib.map((c) => (
            <tr><td><b>{c.partNumber}</b><div class="why">rev {c.revision}</div></td><td>{c.name}</td><td>{c.pinCount ?? '—'}</td><td>{c.awgMin ? `${c.awgMin}–${c.awgMax}` : '—'}</td><td>{c.gender || '—'}</td><td>{c.shellType || '—'}</td>
              <td class="actions" style="flex-wrap:nowrap"><button class="btn sm" onClick={() => onEdit(c.id)}>Düzenle</button><button class="btn sm danger" onClick={() => { if (confirm(`${c.partNumber} kütüphaneden silinsin mi? (Projelerdeki anlık görüntüler etkilenmez)`)) { removeLibraryPart(c.id); onChange(); force((n) => n + 1); } }}>Sil</button></td></tr>
          ))}</tbody>
        </table>
        {!lib.length && <div class="empty">Kurum kütüphanesi boş. “Yeni parça” ile ekleyin veya bir standart parçayı “Düzenle” ile kopyalayın.</div>}
      </div>
      <p class="small muted">Kütüphane bu tarayıcıda saklanır ve tüm projelerde görünür. Paylaşmak için JSON olarak dışa aktarın; proje dosyası kullandığı parçaların anlık görüntüsünü ayrıca taşır.</p>
    </div>
  );
}

/** Parça düzenleyici: kurum kütüphanesine kaydeder. Standart kayıt düzenlenirse kopyası oluşur. */
export function CatalogEdit({ partId, onDone }: { partId?: Id; onDone?: () => void }) {
  const pix = useMemo(() => partIndex(S.project!.catalog), []);
  const src = pix.get(partId);
  const isLib = !!src && libraryParts().some((x) => x.id === src.id);
  const [c, setC] = useState<CatalogPart>(src ? withViews({ ...src, id: isLib ? src.id : 'lib_' + src.partNumber.replace(/[^A-Za-z0-9]/g, '_'), catalogPackage: 'kurum-kutuphanesi' }, src.views)
    : { id: 'lib_' + Date.now().toString(36), partNumber: '', revision: 'A', name: '', kind: 'connector', verification: { partNumber: 'unverified', mating: 'none', contactLimit: 'unverified', face: 'none' }, source: { document: 'Kurum kataloğu' }, catalogPackage: 'kurum-kutuphanesi' });
  const f = (k: keyof CatalogPart, v: any) => setC({ ...c, [k]: v });
  const num = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')));
  const row = (label: string, el: any) => <div class="field"><label>{label}</label>{el}</div>;
  const inp = (k: keyof CatalogPart, ph = '') => <input value={(c[k] as any) ?? ''} placeholder={ph} onInput={(e) => f(k, (e.target as HTMLInputElement).value)} />;
  const save = () => {
    if (!c.partNumber.trim()) { toast('Part number gerekli.', 'warn'); return; }
    upsertLibraryPart(c);
    // projede aynı kimlikli parça varsa anlık görüntüyü güncelle
    // (standart parçanın kütüphane kopyası farklı kimlik taşır: aynı PN ve rev olan anlık görüntü de güncellenir; kimliği korunur)
    const snaps = Object.values(S.project!.catalog).filter((x) => x.id === c.id || (x.partNumber === c.partNumber && x.revision === c.revision) || (src && x.id === src.id));
    if (snaps.length) act('Katalog parçası güncelle', (w) => { for (const x of snaps) w.put('catalog', { ...c, id: x.id }); });
    toast(`${c.partNumber} kurum kütüphanesine kaydedildi.`);
    // IndexedDB yazımı zaman uyumsuz: hata varsa kısa süre sonra bildirilir
    setTimeout(() => { const err = libraryError(); if (err) toast(err, 'err'); }, 400);
    done();
  };
  const done = () => (onDone ? onDone() : set({ dialog: { kind: 'catalog' } }));
  return (<>
    <div class="dlg-b" style="display:grid;grid-template-columns:1fr 1fr;gap:4px 24px">
      {row('Part number', inp('partNumber', 'ör. D38999/26WB35SN'))}{row('Rev', inp('revision'))}
      {row('Ad', inp('name'))}{row('Üretici', inp('manufacturer'))}
      {row('Aile', inp('family', 'MIL-DTL-38999'))}{row('Seri', inp('series'))}
      {row('Shell', inp('shell'))}{row('Insert', inp('insert'))}
      {row('Pin sayısı', <input inputMode="numeric" value={c.pinCount ?? ''} onInput={(e) => f('pinCount', num((e.target as HTMLInputElement).value))} />)}
      {row('Contact size', inp('contactSize', '22D, 20, 16…'))}
      {row('AWG min', <input inputMode="numeric" value={c.awgMin ?? ''} onInput={(e) => f('awgMin', num((e.target as HTMLInputElement).value) ?? undefined)} />)}
      {row('AWG max', <input inputMode="numeric" value={c.awgMax ?? ''} onInput={(e) => f('awgMax', num((e.target as HTMLInputElement).value) ?? undefined)} />)}
      {row('Gender', <select value={c.gender ?? ''} onChange={(e) => f('gender', (e.target as HTMLSelectElement).value)}><option value="">—</option><option value="pin">Pin (male)</option><option value="socket">Socket (female)</option></select>)}
      {row('Shell type', <select value={c.shellType ?? ''} onChange={(e) => f('shellType', (e.target as HTMLSelectElement).value || undefined)}><option value="">—</option><option value="plug">Plug</option><option value="receptacle">Receptacle</option></select>)}
      {row('Termination', <select value={c.termination ?? ''} onChange={(e) => f('termination', (e.target as HTMLSelectElement).value)}><option value="">—</option><option value="crimp">Crimp</option><option value="solder">Solder</option><option value="pre-wired">Pre-wired</option><option value="pcb">PCB</option></select>)}
      {row('Keying', inp('keying', 'N, A, B…'))}
      {row('Kontak dahil', <select value={c.contactsIncluded ? '1' : '0'} onChange={(e) => f('contactsIncluded', (e.target as HTMLSelectElement).value === '1')}><option value="1">Evet</option><option value="0">Hayır (ayrı kalem)</option></select>)}
      {row('Kaynak belge', <input value={c.source.document} onInput={(e) => f('source', { ...c.source, document: (e.target as HTMLInputElement).value })} />)}
      {row('PN doğrulama', <select value={c.verification.partNumber} onChange={(e) => f('verification', { ...c.verification, partNumber: (e.target as HTMLSelectElement).value })}><option value="unverified">Doğrulanmadı</option><option value="verified">Doğrulandı (kurum onayı)</option></select>)}
      {row('Onay', <input value={c.source.approval ?? ''} placeholder="Onaylayan / tarih" onInput={(e) => f('source', { ...c.source, approval: (e.target as HTMLInputElement).value })} />)}
      {row('Mating doğrulama', <select value={c.verification.mating} onChange={(e) => f('verification', { ...c.verification, mating: (e.target as HTMLSelectElement).value })}><option value="none">Yok</option><option value="unverified">Doğrulanmadı</option><option value="verified">Doğrulandı (kurum onayı)</option></select>)}
      {row('Kontak sınırı doğrulama', <select value={c.verification.contactLimit} onChange={(e) => f('verification', { ...c.verification, contactLimit: (e.target as HTMLSelectElement).value })}><option value="unverified">Doğrulanmadı</option><option value="verified">Doğrulandı (kurum onayı)</option></select>)}
      {row('Yüz doğrulama', <select value={c.verification.face} title="Görünüm dosyası ya da pin yuvası yüz verisi eklenince “Doğrulanmadı” olur" onChange={(e) => f('verification', { ...c.verification, face: (e.target as HTMLSelectElement).value })}>
        {!(c.views?.length || c.face?.cavities.length) && <option value="none">Yok (görünüm dosyası yok)</option>}<option value="unverified">Doğrulanmadı</option><option value="verified">Doğrulandı (kurum onayı)</option></select>)}
      <div />
      <MateEditor part={c} pix={pix} onChange={setC} />
      <FilesEditor part={c} onChange={setC} />
      <div style="grid-column:1/-1"><VerChips part={c} /></div>
    </div>
    <div class="dlg-f"><button class="btn" onClick={done}>Vazgeç</button><button class="btn primary" onClick={save}>Kütüphaneye kaydet</button></div>
  </>);
}

const partLine = (m: CatalogPart) => [m.gender === 'pin' ? 'pin' : m.gender === 'socket' ? 'socket' : '', m.shellType ?? '', m.pinCount ? `${m.pinCount} pin` : ''].filter(Boolean).join(' · ');

/** Eş parçalar: birden çok alternatif. Liste, uyumlu öneriler ve arama ile ekleme. */
function MateEditor({ part, pix, onChange }: { part: CatalogPart; pix: PartIndex; onChange: (c: CatalogPart) => void }) {
  const [mq, setMq] = useState('');
  const mates = matesOf(part, pix);
  const sugg = suggestMates(part, pix, 6);
  const have = new Set(mates.map((m) => m.part.id));
  const found = useMemo(() => {
    const n = mq.toLocaleLowerCase('tr').replace(/\s+/g, '');
    if (!n) return [];
    return pix.list.filter((x) => x.kind === 'connector' && x.id !== part.id && !have.has(x.id) && [x.partNumber, x.name, x.insert, x.family].filter(Boolean).join(' ').toLocaleLowerCase('tr').replace(/\s+/g, '').includes(n)).slice(0, 8);
  }, [mq, part.matingPartIds]);
  const add = (m: CatalogPart) => { onChange(addMate(part, m.id)); setMq(''); };
  return (
    <div class="cat-section" style="grid-column:1/-1">
      <h4>Mating part (eşler) <span class="small muted">· {mates.length ? `${mates.length} alternatif` : 'eş yok'}</span></h4>
      <div class="mate-list">
        {mates.map(({ part: m, how }) => (
          <span class="chip ok mate-chip" title={m.name}>
            <b>{m.partNumber}</b><span class="muted">{partLine(m)}</span>
            {how === 'reverse' ? <span class="muted" title="Eş kaydı karşı parçada tanımlı">karşı kayıtta</span>
              : <button class="x" aria-label={`${m.partNumber} eşini kaldır`} title="Eşi kaldır" onClick={() => onChange(removeMate(part, m.id, pix))}>×</button>}
          </span>
        ))}
        {!mates.length && <span class="small muted">Henüz eş eklenmedi. Aşağıdan arayın ya da öneriden ekleyin.</span>}
      </div>
      {!!sugg.length && <div class="small" style="margin-top:6px"><span class="muted">Uyumlu öneri (aile / shell / insert aynı, cinsiyet ve gövde zıt): </span>
        {sugg.map((m) => <button class="chip" title={m.name} onClick={() => add(m)}>+ {m.partNumber}</button>)}</div>}
      <div class="mate-search">
        <input aria-label="Eş parça ara" placeholder="Eş ekle: part no, insert…" value={mq} onInput={(e) => setMq((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && found[0]) add(found[0]); }} />
        {!!found.length && <div class="mate-results">{found.map((m) => (
          <button class="result" onClick={() => add(m)}><b>{m.partNumber}</b> <span class="small muted">{partLine(m)} · {m.name}</span></button>
        ))}</div>}
      </div>
    </div>
  );
}

/** Datasheet ve ön / arka görünüm dosyaları. Dosyalar parçaya gömülür; proje anlık görüntüsüyle taşınır. */
function FilesEditor({ part, onChange }: { part: CatalogPart; onChange: (c: CatalogPart) => void }) {
  const [side, setSide] = useState<CatalogView['side']>('front');
  const [viewing, setViewing] = useState<CatalogFile | null>(null);
  const views = part.views ?? [];
  const sideLbl = (s: CatalogView['side']) => (s === 'front' ? 'Ön yüz (eşleşme yüzü)' : 'Arka yüz (kablo girişi)');
  const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;
  const addDs = async () => { const f = await pickCatalogFile(); if (f) onChange({ ...part, datasheet: f }); };
  const addView = async () => { const v = await pickCatalogView(side); if (v) onChange(withViews(part, [...views, v])); };
  const setViews = (vs: CatalogView[]) => onChange(withViews(part, vs));
  return (
    <div class="cat-section" style="grid-column:1/-1">
      <h4>Datasheet</h4>
      <div class="actions">
        {part.datasheet ? <>
          <span class="chip">{part.datasheet.name} · {kb(part.datasheet.size)}</span>
          <button class="btn sm" onClick={() => setViewing(part.datasheet!)}>Aç</button>
          <button class="btn sm" onClick={addDs}>Değiştir</button>
          <button class="btn sm danger" onClick={() => onChange({ ...part, datasheet: undefined })}>Kaldır</button>
        </> : <button class="btn sm" onClick={addDs}>Datasheet ekle (PDF / resim)</button>}
      </div>
      <h4 style="margin-top:10px">Görünüm dosyaları <span class="small muted">· teknik resimde connector önden görünümünde kullanılır</span></h4>
      <div class="actions">
        <select aria-label="Görünüm yüzü" value={side} onChange={(e) => setSide((e.target as HTMLSelectElement).value as CatalogView['side'])}>
          <option value="front">Ön yüz (eşleşme yüzü)</option><option value="rear">Arka yüz (kablo girişi)</option>
        </select>
        <button class="btn sm" onClick={addView}>Dosya ekle (PDF / PNG / JPEG)</button>
      </div>
      <div class="view-list">
        {views.map((v, i) => (
          <div class="view-item">
            <ViewThumb f={v} />
            <div style="min-width:0;flex:1">
              <div class="small"><b>{v.name}</b> <span class="muted">· {kb(v.size)}</span></div>
              <select aria-label={`${v.name} yüzü`} value={v.side} onChange={(e) => setViews(views.map((x, k) => (k === i ? { ...x, side: (e.target as HTMLSelectElement).value as CatalogView['side'] } : x)))}>
                <option value="front">{sideLbl('front')}</option><option value="rear">{sideLbl('rear')}</option>
              </select>
            </div>
            <button class="btn sm" onClick={() => setViewing(v)}>Aç</button>
            <button class="btn sm danger" onClick={() => setViews(views.filter((_, k) => k !== i))}>Kaldır</button>
          </div>
        ))}
        {!views.length && <span class="small muted">Görünüm yok. Teknik resimde şematik dizilim çizilir.</span>}
      </div>
      {viewing && <InlineViewer f={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

function useBlobUrl(f: CatalogFile) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { const u = URL.createObjectURL(catalogFileBlob(f)); setUrl(u); return () => URL.revokeObjectURL(u); }, [f]);
  return url;
}
function ViewThumb({ f }: { f: CatalogFile }) {
  const url = useBlobUrl(f);
  return <div class="view-thumb">{f.mime.startsWith('image/') && url ? <img alt={f.name} src={url} /> : <span class="small muted">PDF</span>}</div>;
}
function InlineViewer({ f, onClose }: { f: CatalogFile; onClose: () => void }) {
  const url = useBlobUrl(f);
  return (
    <div class="cat-viewer" role="dialog" aria-label={f.name}>
      <div class="actions"><b style="flex:1">{f.name}</b><button class="btn sm" onClick={() => downloadCatalogFile(f)}>İndir</button><button class="btn sm" onClick={onClose}>Kapat</button></div>
      <div class="viewer">{!url ? 'Yükleniyor…' : f.mime === 'application/pdf' ? <iframe title={f.name} src={url} /> : <img alt={f.name} src={url} />}</div>
    </div>
  );
}
