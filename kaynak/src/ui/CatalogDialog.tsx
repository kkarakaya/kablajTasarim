import { useMemo, useState } from 'preact/hooks';
import { familyOf, FAMILIES } from '../catalog/families';
import { allParts, importLibraryParts, libraryParts, partsFromJson, partsToCsv, partsToJson, removeLibraryPart, upsertLibraryPart } from '../catalog/library';
import { generatePins, updateConnector } from '../model/commands';
import { CatalogPart, Id } from '../model/types';
import { parseDelimited, previewCatalogImport } from '../io/table';
import { readXlsx } from '../export/xlsx';
import { act, downloadBlob, idx, pickFile, S, set, toast, useStore } from './store';
import { VerChips } from './Inspector';

type Target = { connectorId?: Id; field?: 'catalogPartId' | 'matingPartId'; harnessEndId?: Id };

/** Seçilen parçayı connector'a uygula: eş parça ve pin sayısı otomatik. */
function applyPart(c: CatalogPart, t: Target, all: CatalogPart[]) {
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
        const mate = (c.matingPartIds ?? []).map((m) => all.find((x) => x.id === m)).find(Boolean);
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
  const all = useMemo(() => allParts(p.catalog), [p.modelRev, libVer]);
  const con = d.connectorId ? p.connectors[d.connectorId] : undefined;
  const dev = con?.catalogPartId ? p.catalog[con.catalogPartId] : undefined;
  const need = con ? idx().pins(con.id).filter((x) => x.signal).length : 0;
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
    if (d.field === 'matingPartId' && dev?.matingPartIds?.length) r = [...r.filter((c) => dev.matingPartIds!.includes(c.id)), ...r.filter((c) => !dev.matingPartIds!.includes(c.id))];
    return r.sort((a, b) => (a.pinCount ?? 0) - (b.pinCount ?? 0)).slice(0, 300);
  }, [all, fam, q, minPins, gender, st, term]);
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
      {tab === 'browse' ? (
        <div class="catalog-main">
          <div class="filters">
            <input autoFocus aria-label="Katalogda ara" placeholder="Part no, insert, shell…" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
            <input aria-label="En az pin" placeholder="≥ pin" inputMode="numeric" value={minPins} onInput={(e) => setMinPins((e.target as HTMLInputElement).value)} style="width:80px" />
            <select aria-label="Gender" value={gender} onChange={(e) => setGender((e.target as HTMLSelectElement).value)}><option value="">Pin / socket</option><option value="pin">Pin (male)</option><option value="socket">Socket (female)</option></select>
            <select aria-label="Shell type" value={st} onChange={(e) => setSt((e.target as HTMLSelectElement).value)}><option value="">Plug / receptacle</option><option value="plug">Plug</option><option value="receptacle">Receptacle</option></select>
            <select aria-label="Termination" value={term} onChange={(e) => setTerm((e.target as HTMLSelectElement).value)}><option value="">Termination</option><option value="crimp">Crimp</option><option value="solder">Solder</option><option value="pre-wired">Pre-wired</option></select>
          </div>
          <div class="ctable-wrap">
            <table class="maptable ctable">
              <thead><tr><th>Part no</th><th>Pin</th><th>Contact</th><th>AWG</th><th>Gender</th><th>Shell</th><th>Term.</th><th>Doğrulama</th><th /></tr></thead>
              <tbody>{list.map((c) => {
                const isMate = d.field === 'matingPartId' && dev?.matingPartIds?.includes(c.id);
                const fit = need && c.pinCount ? c.pinCount >= need : true;
                return (
                  <tr class={isMate ? 'mate' : ''}>
                    <td><b>{c.partNumber}</b>{isMate && <span class="chip ok" style="margin-left:6px">eş</span>}<div class="why">{c.name}</div></td>
                    <td class={fit ? '' : 'bad'}>{c.pinCount ?? '—'}</td><td>{c.contactSize ? '#' + c.contactSize : '—'}</td><td>{c.awgMin ? `${c.awgMin}–${c.awgMax}` : '—'}</td>
                    <td>{c.gender || '—'}</td><td>{c.shellType || '—'}</td><td>{c.termination || '—'}</td>
                    <td><span class={`chip ${c.verification.partNumber === 'verified' ? 'ok' : 'warn'}`}>{c.verification.partNumber === 'verified' ? 'doğrulandı' : 'doğrulanmadı'}</span></td>
                    <td class="actions" style="flex-wrap:nowrap">{target && <button class="btn sm primary" onClick={() => applyPart(c, d, all)}>Seç</button>}<button class="btn sm ghost" title="Kurum kütüphanesine kopyala ve düzenle" onClick={() => set({ dialog: { kind: 'catalogEdit', partId: c.id } })}>Düzenle</button></td>
                  </tr>
                );
              })}</tbody>
            </table>
            {list.length === 300 && <div class="small muted" style="padding:6px">İlk 300 sonuç; filtreyi daraltın.</div>}
          </div>
          <div class="small muted" style="padding-top:6px">Standart aile kayıtları ekleme düzeni tablolarından üretilmiştir (MIL-DTL-38999 III, 26482 I, D-Sub, Micro-D; Amphenol, Glenair, ITT Cannon vb. üretir). Üreticiye özel PN üretilmez; tümü “doğrulanmadı” durumundadır.</div>
        </div>
      ) : <LibraryTab onChange={() => setLibVer(libVer + 1)} />}
    </div>
  );
}

function LibraryTab({ onChange }: { onChange: () => void }) {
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
        <button class="btn primary" onClick={() => set({ dialog: { kind: 'catalogEdit' } })}>Yeni parça</button>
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
              <td class="actions" style="flex-wrap:nowrap"><button class="btn sm" onClick={() => set({ dialog: { kind: 'catalogEdit', partId: c.id } })}>Düzenle</button><button class="btn sm danger" onClick={() => { if (confirm(`${c.partNumber} kütüphaneden silinsin mi? (Projelerdeki anlık görüntüler etkilenmez)`)) { removeLibraryPart(c.id); onChange(); force((n) => n + 1); } }}>Sil</button></td></tr>
          ))}</tbody>
        </table>
        {!lib.length && <div class="empty">Kurum kütüphanesi boş. “Yeni parça” ile ekleyin veya bir standart parçayı “Düzenle” ile kopyalayın.</div>}
      </div>
      <p class="small muted">Kütüphane bu tarayıcıda saklanır ve tüm projelerde görünür. Paylaşmak için JSON olarak dışa aktarın; proje dosyası kullandığı parçaların anlık görüntüsünü ayrıca taşır.</p>
    </div>
  );
}

/** Parça düzenleyici: kurum kütüphanesine kaydeder. Standart kayıt düzenlenirse kopyası oluşur. */
export function CatalogEdit({ partId }: { partId?: Id }) {
  const src = partId ? allParts(S.project!.catalog).find((c) => c.id === partId) : undefined;
  const isLib = !!src && libraryParts().some((x) => x.id === src.id);
  const [c, setC] = useState<CatalogPart>(src ? { ...src, id: isLib ? src.id : 'lib_' + src.partNumber.replace(/[^A-Za-z0-9]/g, '_'), catalogPackage: 'kurum-kutuphanesi' }
    : { id: 'lib_' + Date.now().toString(36), partNumber: '', revision: 'A', name: '', kind: 'connector', verification: { partNumber: 'unverified', mating: 'none', contactLimit: 'unverified', face: 'none' }, source: { document: 'Kurum kataloğu' }, catalogPackage: 'kurum-kutuphanesi' });
  const f = (k: keyof CatalogPart, v: any) => setC({ ...c, [k]: v });
  const num = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')));
  const row = (label: string, el: any) => <div class="field"><label>{label}</label>{el}</div>;
  const inp = (k: keyof CatalogPart, ph = '') => <input value={(c[k] as any) ?? ''} placeholder={ph} onInput={(e) => f(k, (e.target as HTMLInputElement).value)} />;
  const save = () => {
    if (!c.partNumber.trim()) { toast('Part number gerekli.', 'warn'); return; }
    upsertLibraryPart(c);
    // projede aynı kimlikli parça varsa anlık görüntüyü güncelle
    if (S.project!.catalog[c.id]) act('Katalog parçası güncelle', (w) => w.put('catalog', c));
    set({ dialog: { kind: 'catalog' } }); toast(`${c.partNumber} kurum kütüphanesine kaydedildi.`);
  };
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
      <div style="grid-column:1/-1"><VerChips part={c} /></div>
    </div>
    <div class="dlg-f"><button class="btn" onClick={() => set({ dialog: { kind: 'catalog' } })}>Vazgeç</button><button class="btn primary" onClick={save}>Kütüphaneye kaydet</button></div>
  </>);
}
