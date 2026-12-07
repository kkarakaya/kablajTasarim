import { newId } from '../model/project';
import { Attachment, Id } from '../model/types';
import { act, downloadBlob, pickFile, S, set, toast } from './store';

export const MAX_ATTACH = 15 * 1024 * 1024;

export function toBase64(u8: Uint8Array) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); }
export function mimeOf(name: string, u8: Uint8Array) {
  if (u8[0] === 0x25 && u8[1] === 0x50) return 'application/pdf';
  if (u8[0] === 0x89 && u8[1] === 0x50) return 'image/png';
  if (u8[0] === 0xff && u8[1] === 0xd8) return 'image/jpeg';
  if (/\.svg$/i.test(name)) return 'image/svg+xml';
  if (/\.txt$|\.csv$/i.test(name)) return 'text/plain';
  return 'application/octet-stream';
}

/** Unit veya connector'a dosya (datasheet, çizim) ekle. Dosya proje içinde taşınır. */
export async function attachFile(kind: 'unit' | 'connector', id: Id) {
  const f = await pickFile('.pdf,.png,.jpg,.jpeg,.svg,.txt,.csv,application/pdf,image/*');
  if (!f) return;
  if (f.bytes.length > MAX_ATTACH) { toast(`Dosya ${(f.bytes.length / 1e6).toFixed(1)} MB; sınır ${MAX_ATTACH / 1e6} MB.`, 'warn'); return; }
  const a: Attachment = { id: newId('file'), name: f.name, mime: mimeOf(f.name, f.bytes), size: f.bytes.length, data: toBase64(f.bytes), addedAt: new Date().toISOString() };
  act(`Dosya ekle: ${f.name}`, (w) => {
    w.put('files', a);
    const coll = kind === 'unit' ? 'units' : 'connectors';
    const cur = (w.p[coll] as any)[id];
    w.patch(coll, id, { attachments: [...(cur.attachments ?? []), a.id] });
  });
  toast(`${f.name} eklendi (${(a.size / 1024).toFixed(0)} KB). Proje dosyasıyla birlikte taşınır.`);
}

export function detachFile(kind: 'unit' | 'connector', id: Id, fileId: Id) {
  act('Dosyayı kaldır', (w) => {
    const coll = kind === 'unit' ? 'units' : 'connectors';
    const cur = (w.p[coll] as any)[id];
    w.patch(coll, id, { attachments: (cur.attachments ?? []).filter((x: Id) => x !== fileId) });
    const stillUsed = [...Object.values(w.p.units), ...Object.values(w.p.connectors)].some((x: any) => x.attachments?.includes(fileId));
    if (!stillUsed) w.del('files', fileId);
  });
}

export function fileBlob(fileId: Id): Blob | null {
  const a = S.project?.files?.[fileId];
  if (!a) return null;
  const bin = atob(a.data); const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([u8], { type: a.mime });
}
export function viewFile(fileId: Id) { set({ dialog: { kind: 'viewer', fileId } }); }
export function downloadFile(fileId: Id) { const b = fileBlob(fileId); const a = S.project?.files?.[fileId]; if (b && a) downloadBlob(b, a.name); }
