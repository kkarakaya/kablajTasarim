import { PDFDocument } from 'pdf-lib';
import { CatalogFile, CatalogView } from '../model/types';
import { downloadBlob, pickFile, toast } from './store';
import { MAX_ATTACH, mimeOf, toBase64 } from './files';

const VIEW_MIME = /^(application\/pdf|image\/png|image\/jpeg)$/;

/** Görsel ya da PDF ilk sayfa boyutu (en-boy oranı için). Okunamazsa boş. */
async function sizeOf(mime: string, bytes: Uint8Array): Promise<{ w?: number; h?: number }> {
  try {
    if (mime === 'application/pdf') { const d = await PDFDocument.load(bytes, { ignoreEncryption: true }); const s = d.getPage(0).getSize(); return { w: s.width, h: s.height }; }
    if (mime.startsWith('image/')) { const bm = await createImageBitmap(new Blob([bytes], { type: mime })); const r = { w: bm.width, h: bm.height }; bm.close(); return r; }
  } catch { /* boyut bilinmiyor: kare kabul edilir */ }
  return {};
}

/** Datasheet seç (PDF ya da görsel). */
export async function pickCatalogFile(): Promise<CatalogFile | null> {
  const f = await pickFile('.pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg');
  if (!f) return null;
  if (f.bytes.length > MAX_ATTACH) { toast(`Dosya ${(f.bytes.length / 1e6).toFixed(1)} MB; sınır ${MAX_ATTACH / 1e6} MB.`, 'warn'); return null; }
  const mime = mimeOf(f.name, f.bytes);
  return { name: f.name, mime, size: f.bytes.length, data: toBase64(f.bytes), addedAt: new Date().toISOString(), ...(await sizeOf(mime, f.bytes)) };
}

/** Görünüm dosyası seç: yalnız PDF, PNG, JPEG (teknik resme gömülebilen türler). */
export async function pickCatalogView(side: CatalogView['side']): Promise<CatalogView | null> {
  const f = await pickCatalogFile();
  if (!f) return null;
  if (!VIEW_MIME.test(f.mime)) { toast('Görünüm dosyası PDF, PNG ya da JPEG olmalı.', 'warn'); return null; }
  return { ...f, side };
}

export function catalogFileBlob(f: CatalogFile): Blob {
  const bin = atob(f.data); const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([u8], { type: f.mime });
}
export function downloadCatalogFile(f: CatalogFile) { downloadBlob(catalogFileBlob(f), f.name); }
