import { toCsv } from '../export/bom';
import { CatalogPart } from '../model/types';
import { standardParts } from './families';
import { SEED_CATALOG } from './seed';

/**
 * Kurum kütüphanesi: kullanıcının eklediği / düzenlediği parçalar (tarayıcıda, projeler arası).
 * Projede kullanılan her parçanın anlık görüntüsü proje dosyasına da yazılır; kütüphane değişince projeler kendiliğinden değişmez.
 */
const KEY = 'demet.catalogLib';
/**
 * Depolama: bellekteki kopya senkron okunur. Kalıcı depo IndexedDB'dir (datasheet ve görünüm dosyaları localStorage
 * sınırını aşar). IndexedDB yoksa localStorage kullanılır. Eski sürümlerin localStorage kaydı ilk açılışta okunur.
 */
export interface LibraryBackend { load(): Promise<CatalogPart[] | undefined>; save(list: CatalogPart[]): Promise<void> }
let cache: CatalogPart[] | null = null;
let backend: LibraryBackend | null = null;
let lastError: string | null = null;
function legacy(): CatalogPart[] { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } }
export function libraryParts(): CatalogPart[] { return (cache ??= legacy()); }
/** Son kaydetme hatası (ör. depolama dolu). Yoksa null. */
export function libraryError(): string | null { return lastError; }
function store(list: CatalogPart[]) {
  cache = list; lastError = null;
  if (backend) { backend.save(list).catch((e) => { lastError = `Kurum kütüphanesi kaydedilemedi: ${(e as Error)?.message ?? e}`; }); return; }
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { lastError = `Kurum kütüphanesi kaydedilemedi (depolama dolu olabilir): ${(e as Error)?.message ?? e}`; }
}
/** Kalıcı depoyu bağla ve oku. Depoda kayıt yoksa eski localStorage kaydı depoya taşınır. */
export async function initLibrary(b: LibraryBackend) {
  backend = b;
  try {
    const got = await b.load();
    if (got) cache = got;
    else { cache = legacy(); if (cache.length) await b.save(cache); }
  } catch { backend = null; cache = legacy(); }
}
export function upsertLibraryPart(p: CatalogPart) { const l = libraryParts().filter((x) => x.id !== p.id); l.push({ ...p, catalogPackage: p.catalogPackage ?? 'kurum-kutuphanesi' }); store(l); }
export function removeLibraryPart(id: string) { store(libraryParts().filter((x) => x.id !== id)); }
export function importLibraryParts(parts: CatalogPart[]) { const m = new Map(libraryParts().map((x) => [x.id, x])); for (const p of parts) m.set(p.id, p); store([...m.values()]); }
/** Testler için: bellekteki kopyayı ayarla. */
export function setLibraryForTest(list: CatalogPart[]) { cache = list; backend = null; }

/** Tüm kaynaklar: proje anlık görüntüleri > kurum kütüphanesi > başlangıç kayıtları > standart aileler (aynı PN ilk kaynaktan). */
export function allParts(project: Record<string, CatalogPart> = {}): CatalogPart[] { return partIndex(project).list; }

export interface PartIndex {
  list: CatalogPart[];
  /** Kimlik çözümü: gölgelenen kayıtların kimliği de kazanan kayda gider (ör. kütüphaneye kopyalanan standart parça). */
  get(id?: string): CatalogPart | undefined;
}
export function partIndex(project: Record<string, CatalogPart> = {}): PartIndex {
  const byKey = new Map<string, CatalogPart>(); const byId = new Map<string, CatalogPart>(); const out: CatalogPart[] = [];
  for (const list of [Object.values(project), libraryParts(), SEED_CATALOG, standardParts()]) for (const c of list) {
    const k = c.partNumber + '|' + c.revision;
    const win = byKey.get(k) ?? byId.get(c.id);
    if (win) { if (!byId.has(c.id)) byId.set(c.id, win); continue; }
    byKey.set(k, c); byId.set(c.id, c); out.push(c);
  }
  return { list: out, get: (id) => (id ? byId.get(id) : undefined) };
}

export interface MateLink { part: CatalogPart; how: 'listed' | 'reverse' }
/** Parçanın eşleri: kendi listesi ve onu eş olarak listeleyen parçalar (ters yön). Tekrarsız. */
export function matesOf(part: CatalogPart, ix: PartIndex): MateLink[] {
  const out = new Map<string, MateLink>();
  // kendisi: aynı kimlik ya da aynı PN + rev (kütüphaneye kopyalanan standart parça yeni kimlik taşır)
  const self = (x?: CatalogPart) => !!x && (x.id === part.id || (x.partNumber === part.partNumber && x.revision === part.revision));
  for (const id of part.matingPartIds ?? []) { const m = ix.get(id); if (m && !self(m)) out.set(m.id, { part: m, how: 'listed' }); }
  for (const c of ix.list) if (!self(c) && !out.has(c.id) && (c.matingPartIds ?? []).some((id) => self(ix.get(id)))) out.set(c.id, { part: c, how: 'reverse' });
  return [...out.values()];
}

/** Eş önerisi: listede olmayan, aile + shell + insert aynı ve cinsiyet/gövde zıt parçalar. */
export function suggestMates(part: CatalogPart, ix: PartIndex, limit = 8): CatalogPart[] {
  if (!part.family || !part.insert) return [];
  const have = new Set(matesOf(part, ix).map((m) => m.part.id));
  const plug = (c: CatalogPart) => (c.shellType ? c.shellType === 'plug' : /plug|fiş/i.test(c.name));
  return ix.list.filter((c) => c.id !== part.id && !have.has(c.id) && c.kind === 'connector' && c.family === part.family && (c.shell ?? '') === (part.shell ?? '') && c.insert === part.insert
    && !(c.gender && part.gender && c.gender === part.gender) && plug(c) !== plug(part) && !(c.keying && part.keying && c.keying !== part.keying)).slice(0, limit);
}

/** Eş ekle: kimlik listede yoksa eklenir. Kullanıcının eklediği eş, onaylanana dek “doğrulanmadı” durumundadır. */
export function addMate(part: CatalogPart, mateId: string): CatalogPart {
  if (mateId === part.id || (part.matingPartIds ?? []).includes(mateId)) return part;
  return { ...part, matingPartIds: [...(part.matingPartIds ?? []), mateId], verification: { ...part.verification, mating: part.verification.mating === 'none' ? 'unverified' : part.verification.mating } };
}
export function removeMate(part: CatalogPart, mateId: string, ix?: PartIndex): CatalogPart {
  const target = ix?.get(mateId)?.id ?? mateId;
  const ids = (part.matingPartIds ?? []).filter((x) => x !== mateId && (ix?.get(x)?.id ?? x) !== target);
  return { ...part, matingPartIds: ids, verification: { ...part.verification, mating: ids.length ? part.verification.mating : 'none' } };
}

/**
 * Görünüm listesini ayarla. Yüz doğrulaması: görünüm dosyası ya da pin yuvası yüz verisi varsa “yok” olamaz
 * (eklenince “doğrulanmadı” olur); ikisi de yoksa “yok” olur. Kurum onayı (“doğrulandı”) korunur.
 */
export function withViews(part: CatalogPart, views: CatalogPart['views']): CatalogPart {
  const vs = views?.length ? views : undefined;
  const hasFace = !!vs || !!part.face?.cavities.length;
  const face = !hasFace ? 'none' : part.verification.face === 'none' ? 'unverified' : part.verification.face;
  return { ...part, views: vs, verification: { ...part.verification, face } };
}

export const PART_CSV_HEADERS = ['id', 'Part number', 'Rev', 'Name', 'Family', 'Series', 'Shell', 'Insert', 'Pin count', 'Contact size', 'AWG min', 'AWG max', 'Gender', 'Shell type', 'Termination', 'Keying', 'Manufacturer', 'Mating ids', 'Kind', 'Source'];
export function partsToCsv(parts: CatalogPart[]): string {
  return toCsv([PART_CSV_HEADERS, ...parts.map((c) => [c.id, c.partNumber, c.revision, c.name, c.family ?? '', c.series ?? '', c.shell ?? '', c.insert ?? '', c.pinCount ?? null, c.contactSize ?? '', c.awgMin ?? null, c.awgMax ?? null, c.gender ?? '', c.shellType ?? '', c.termination ?? '', c.keying ?? '', c.manufacturer ?? '', (c.matingPartIds ?? []).join(' '), c.kind, c.source.document])]);
}
export function partsToJson(parts: CatalogPart[]): string { return JSON.stringify({ format: 'demet.catalog', version: 1, exportedAt: new Date().toISOString(), parts }, null, 1); }
export function partsFromJson(text: string): CatalogPart[] {
  const raw = JSON.parse(text);
  const list = Array.isArray(raw) ? raw : raw.parts;
  if (!Array.isArray(list)) throw new Error('Katalog JSON dosyasında parça listesi yok.');
  return list.filter((x: any) => x && typeof x.partNumber === 'string').map((x: any) => ({ verification: { partNumber: 'unverified', mating: 'none', contactLimit: 'unverified', face: 'none' }, source: { document: 'içe aktarılan katalog' }, kind: 'connector', revision: '—', name: x.partNumber, ...x, id: x.id || 'lib_' + x.partNumber.replace(/[^A-Za-z0-9]/g, '_') }));
}
