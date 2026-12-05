import { Collection, Id, Project, UnitLayout, ViewLayoutKind } from './types';

/**
 * Tek tutarlı işlem (transaction). Her değişiklik önceki değeriyle kaydedilir.
 * İşlev hata fırlatırsa tüm değişiklikler geri alınır; model yarım kalmaz.
 * Varlıklar değişmez kabul edilir: güncelleme her zaman yeni nesneyle yapılır.
 */
type MetaKey = 'name' | 'number' | 'revision' | 'rulePack' | 'settings';

export interface Change {
  coll: Collection | '$layout' | '$node' | '$meta' | '$view';
  id: string;
  before: unknown;
  after: unknown;
}

export interface TxRecord {
  label: string;
  kind: 'semantic' | 'layout';
  changes: Change[];
  at: number;
}

export class Writer {
  readonly changes: Change[] = [];
  private seen = new Map<string, number>();
  constructor(readonly p: Project) {}

  private record(coll: Change['coll'], id: string, before: unknown, after: unknown) {
    const key = coll + '\u0000' + id;
    const idx = this.seen.get(key);
    if (idx !== undefined) this.changes[idx].after = after;
    else { this.seen.set(key, this.changes.length); this.changes.push({ coll, id, before, after }); }
  }
  get<T>(coll: Collection, id: Id): T | undefined { return (this.p[coll] as Record<Id, T>)[id]; }
  put<T extends { id: Id }>(coll: Collection, entity: T): T {
    const map = this.p[coll] as unknown as Record<Id, T>;
    this.record(coll, entity.id, map[entity.id], entity);
    map[entity.id] = entity;
    return entity;
  }
  patch<T extends { id: Id } = any>(coll: Collection, id: Id, fields: Partial<T> & Record<string, unknown>): T {
    const cur = this.get<T>(coll, id);
    if (!cur) throw new Error(`Kayıt bulunamadı: ${coll}/${id}`);
    return this.put(coll, { ...cur, ...fields });
  }
  del(coll: Collection, id: Id) {
    const map = this.p[coll] as Record<Id, unknown>;
    if (!(id in map)) return;
    this.record(coll, id, map[id], undefined);
    delete map[id];
  }
  layout(unitId: Id, l: UnitLayout | undefined) {
    const map = this.p.layout.units;
    this.record('$layout', unitId, map[unitId], l);
    if (l) map[unitId] = l; else delete map[unitId];
  }
  /** Splice / harness hub düğüm konumu (yalnız çizim katmanı) */
  node(id: Id, pos: { x: number; y: number } | undefined) {
    const map = (this.p.layout.nodes ??= {});
    this.record('$node', id, map[id], pos);
    if (pos) map[id] = pos; else delete map[id];
  }
  /** Çizim katmanı kaydı (elle güzergâh, etiket kayması, connector tarafı). undefined siler. */
  view(kind: ViewLayoutKind, key: string, value: unknown) {
    const map = ((this.p.layout as any)[kind] ??= {}) as Record<string, unknown>;
    this.record('$view', kind + '\u0001' + key, map[key], value);
    if (value === undefined) delete map[key]; else map[key] = value;
  }
  meta<K extends MetaKey>(key: K, value: Project[K]) {
    this.record('$meta', key, this.p[key], value);
    (this.p as any)[key] = value;
  }
}

function applySide(p: Project, changes: Change[], side: 'before' | 'after') {
  const list = side === 'before' ? [...changes].reverse() : changes;
  for (const c of list) {
    const v = c[side];
    if (c.coll === '$meta') (p as any)[c.id] = v;
    else if (c.coll === '$node') { const m = (p.layout.nodes ??= {}); if (v) m[c.id] = v as { x: number; y: number }; else delete m[c.id]; }
    else if (c.coll === '$view') { const [kind, key] = c.id.split('\u0001'); const m = ((p.layout as any)[kind] ??= {}); if (v === undefined) delete m[key]; else m[key] = v; }
    else if (c.coll === '$layout') { if (v) p.layout.units[c.id] = v as UnitLayout; else delete p.layout.units[c.id]; }
    else { const map = p[c.coll] as Record<string, unknown>; if (v === undefined) delete map[c.id]; else map[c.id] = v; }
  }
}

export class History {
  undoStack: TxRecord[] = [];
  redoStack: TxRecord[] = [];
  limit = 500;
  constructor(public p: Project) {}

  run<R>(label: string, fn: (w: Writer) => R, kind: 'semantic' | 'layout' = 'semantic'): R {
    const w = new Writer(this.p);
    let result: R;
    try {
      result = fn(w);
    } catch (e) {
      applySide(this.p, w.changes, 'before');
      throw e;
    }
    if (w.changes.length) {
      if (kind === 'semantic') this.p.modelRev++;
      const last = this.undoStack[this.undoStack.length - 1];
      // Ardışık yerleşim sürüklemeleri tek kayıtta birleşir.
      if (kind === 'layout' && last && last.kind === 'layout' && last.label === label && Date.now() - last.at < 800) {
        for (const c of w.changes) {
          const ex = last.changes.find((x) => x.coll === c.coll && x.id === c.id);
          if (ex) ex.after = c.after; else last.changes.push(c);
        }
        last.at = Date.now();
      } else {
        this.undoStack.push({ label, kind, changes: w.changes, at: Date.now() });
        if (this.undoStack.length > this.limit) this.undoStack.shift();
      }
      this.redoStack = [];
    }
    return result;
  }
  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  undo(): TxRecord | undefined {
    const r = this.undoStack.pop();
    if (!r) return;
    applySide(this.p, r.changes, 'before');
    if (r.kind === 'semantic') this.p.modelRev++;
    this.redoStack.push(r);
    return r;
  }
  redo(): TxRecord | undefined {
    const r = this.redoStack.pop();
    if (!r) return;
    applySide(this.p, r.changes, 'after');
    if (r.kind === 'semantic') this.p.modelRev++;
    this.undoStack.push(r);
    return r;
  }
}
