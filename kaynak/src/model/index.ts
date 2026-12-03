import { Connector, End, Harness, HarnessEnd, Id, Pin, PinState, Project, Splice, Unit, Wire } from './types';

export const natCmp = (a: string, b: string) => a.localeCompare(b, 'tr', { numeric: true, sensitivity: 'base' });

export interface SearchEntry { id: Id; type: SearchType; text: string; path: string; label: string }
export type SearchType = 'unit' | 'connector' | 'pin' | 'wire' | 'harness' | 'net' | 'splice' | 'branch' | 'part';
export const SEARCH_TYPE_LABEL: Record<SearchType, string> = {
  unit: 'Unit', connector: 'Connector', pin: 'Pin', wire: 'Wire', harness: 'Harness', net: 'Net',
  splice: 'Splice', branch: 'Branch', part: 'Part',
};

export class ModelIndex {
  units: Unit[] = [];
  connectorsByUnit = new Map<Id, Connector[]>();
  pinsByConnector = new Map<Id, Pin[]>();
  wiresByPin = new Map<Id, Wire[]>();
  wiresBySplice = new Map<Id, Wire[]>();
  wiresByHarness = new Map<Id, Wire[]>();
  wiresByNet = new Map<Id, Wire[]>();
  endsByHarness = new Map<Id, HarnessEnd[]>();
  endsByConnector = new Map<Id, HarnessEnd[]>();
  splicesByHarness = new Map<Id, Splice[]>();
  harnesses: Harness[] = [];
  private _search?: SearchEntry[];

  constructor(readonly p: Project) {
    const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
    this.units = Object.values(p.units).sort((a, b) => natCmp(a.tag, b.tag));
    for (const c of Object.values(p.connectors)) push(this.connectorsByUnit, c.unitId, c);
    for (const a of this.connectorsByUnit.values()) a.sort((x, y) => natCmp(x.label, y.label));
    for (const pin of Object.values(p.pins)) push(this.pinsByConnector, pin.connectorId, pin);
    for (const a of this.pinsByConnector.values()) a.sort((x, y) => natCmp(x.cavity, y.cavity));
    for (const w of Object.values(p.wires)) {
      for (const e of [w.a, w.b]) {
        if (e.kind === 'pin') push(this.wiresByPin, e.pinId, w);
        else push(this.wiresBySplice, e.spliceId, w);
      }
      push(this.wiresByHarness, w.harnessId, w);
      push(this.wiresByNet, w.netId, w);
    }
    for (const a of this.wiresByHarness.values()) a.sort((x, y) => x.number - y.number);
    for (const e of Object.values(p.harnessEnds)) { push(this.endsByHarness, e.harnessId, e); push(this.endsByConnector, e.connectorId, e); }
    for (const a of this.endsByHarness.values()) a.sort((x, y) => natCmp(x.branchCode, y.branchCode));
    for (const s of Object.values(p.splices)) push(this.splicesByHarness, s.harnessId, s);
    for (const a of this.splicesByHarness.values()) a.sort((x, y) => natCmp(x.code, y.code));
    this.harnesses = Object.values(p.harnesses).sort((a, b) => natCmp(a.code, b.code));
  }

  connectors(unitId: Id) { return this.connectorsByUnit.get(unitId) ?? []; }
  pins(connectorId: Id) { return this.pinsByConnector.get(connectorId) ?? []; }
  wiresOfPin(pinId: Id) { return this.wiresByPin.get(pinId) ?? []; }
  wiresOfHarness(hId: Id) { return this.wiresByHarness.get(hId) ?? []; }
  endsOf(hId: Id) { return this.endsByHarness.get(hId) ?? []; }
  splicesOf(hId: Id) { return this.splicesByHarness.get(hId) ?? []; }

  pinStatus(pinId: Id): PinState | 'connected' {
    if ((this.wiresByPin.get(pinId)?.length ?? 0) > 0) return 'connected';
    return this.p.pins[pinId]?.state ?? 'open';
  }

  pinPath(pinId: Id): string {
    const pin = this.p.pins[pinId]; if (!pin) return '?';
    const c = this.p.connectors[pin.connectorId]; const u = c && this.p.units[c.unitId];
    return `${u?.tag ?? '?'}/${c?.label ?? '?'}/${pin.cavity}`;
  }
  connectorPath(cId: Id): string {
    const c = this.p.connectors[cId]; const u = c && this.p.units[c.unitId];
    return `${u?.tag ?? '?'}/${c?.label ?? '?'}`;
  }
  wireCode(w: Wire): string { return `${this.p.harnesses[w.harnessId]?.code ?? '?'}-${w.number}`; }
  endPath(e: End): string {
    if (e.kind === 'pin') return this.pinPath(e.pinId);
    const s = this.p.splices[e.spliceId];
    return `${this.p.harnesses[e.harnessId]?.code ?? '?'}/${s?.code ?? '?'}`;
  }
  endConnectorId(e: End): Id | undefined { return e.kind === 'pin' ? e.connectorId : undefined; }
  branchOf(hId: Id, e: End): HarnessEnd | undefined {
    if (e.kind !== 'pin') return undefined;
    return this.endsOf(hId).find((x) => x.connectorId === e.connectorId);
  }

  /** Bir wire’ın elektriksel olarak ulaştığı tüm fiziksel pin uçları (splice'lar üzerinden). */
  traceNet(netId: Id): { pins: Id[]; splices: Id[]; wires: Wire[] } {
    const wires = this.wiresByNet.get(netId) ?? [];
    const pins = new Set<Id>(), splices = new Set<Id>();
    for (const w of wires) for (const e of [w.a, w.b]) (e.kind === 'pin' ? pins.add(e.pinId) : splices.add(e.spliceId));
    return { pins: [...pins], splices: [...splices], wires };
  }

  /** Pin için karşı uçlar: aynı net üzerindeki diğer pinler. */
  counterparts(pinId: Id): Id[] {
    const res = new Set<Id>();
    for (const w of this.wiresOfPin(pinId)) for (const id of this.traceNet(w.netId).pins) if (id !== pinId) res.add(id);
    return [...res];
  }

  get search(): SearchEntry[] {
    if (this._search) return this._search;
    const out: SearchEntry[] = [];
    const p = this.p;
    for (const u of this.units) {
      out.push({ id: u.id, type: 'unit', label: `${u.tag} — ${u.name}`, path: u.tag, text: norm(`${u.tag} ${u.name} ${u.partNumber ?? ''} ${u.model ?? ''}`) });
      for (const c of this.connectors(u.id)) {
        const cp = `${u.tag}/${c.label}`;
        const part = c.catalogPartId ? p.catalog[c.catalogPartId]?.partNumber ?? '' : '';
        out.push({ id: c.id, type: 'connector', label: cp, path: cp, text: norm(`${cp} ${c.label} ${part}`) });
        for (const pin of this.pins(c.id)) {
          const pp = `${cp}/${pin.cavity}`;
          out.push({ id: pin.id, type: 'pin', label: `${pp}  ${pin.signal}`, path: pp, text: norm(`${pp} ${pin.signal}`) });
        }
      }
    }
    for (const h of this.harnesses) {
      out.push({ id: h.id, type: 'harness', label: `${h.code} — ${h.name}`, path: h.code, text: norm(`${h.code} ${h.name} ${h.partNumber ?? ''}`) });
      for (const e of this.endsOf(h.id)) out.push({ id: e.id, type: 'branch', label: `${h.code}/${e.branchCode} → ${this.connectorPath(e.connectorId)}`, path: `${h.code}/${e.branchCode}`, text: norm(`${h.code}/${e.branchCode} ${e.branchCode}`) });
      for (const s of this.splicesOf(h.id)) out.push({ id: s.id, type: 'splice', label: `${h.code}/${s.code}`, path: `${h.code}/${s.code}`, text: norm(`${h.code}/${s.code} ${s.code}`) });
      for (const w of this.wiresOfHarness(h.id)) {
        const code = this.wireCode(w);
        out.push({ id: w.id, type: 'wire', label: `${code}  ${this.endPath(w.a)} → ${this.endPath(w.b)}`, path: code, text: norm(code) });
      }
    }
    for (const n of Object.values(p.nets)) out.push({ id: n.id, type: 'net', label: n.label, path: n.label, text: norm(n.label) });
    for (const c of Object.values(p.catalog)) out.push({ id: c.id, type: 'part', label: `${c.partNumber} — ${c.name}`, path: c.partNumber, text: norm(`${c.partNumber} ${c.name} ${c.family ?? ''}`) });
    return (this._search = out);
  }

  find(query: string, limit = 50): SearchEntry[] {
    const q = norm(query);
    if (!q) return [];
    const exact: SearchEntry[] = [], prefix: SearchEntry[] = [], inner: SearchEntry[] = [];
    for (const e of this.search) {
      if (norm(e.path) === q) exact.push(e);
      else if (e.text.startsWith(q) || e.text.includes(' ' + q)) { if (prefix.length < limit) prefix.push(e); }
      else if (inner.length < limit && e.text.includes(q)) inner.push(e);
      if (exact.length >= limit) break;
    }
    return [...exact, ...prefix, ...inner].slice(0, limit);
  }
}

export function norm(s: string): string { return s.toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim(); }

const cache = new WeakMap<Project, { rev: number; idx: ModelIndex }>();
export function indexOf(p: Project): ModelIndex {
  const c = cache.get(p);
  if (c && c.rev === p.modelRev) return c.idx;
  const idx = new ModelIndex(p);
  cache.set(p, { rev: p.modelRev, idx });
  return idx;
}
