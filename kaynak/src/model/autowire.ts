import { checkPair, Finding, isRs } from '../rules/check';
import { addBranch, connectPairs, createHarness } from './commands';
import { indexOf, natCmp } from './index';
import { Writer } from './tx';
import { Id, Pin, Project } from './types';

/**
 * Tek tıkla otomatik bağlama.
 * Kural: aynı sinyal (net) adını taşıyan, henüz bağlanmamış pinler aynı elektriksel nettir.
 *  - 2 uç → doğrudan wire
 *  - 3+ uç → bir telle başlayıp splice üzerinden branch’ler (ör. CAN veri yolu, PPS dağıtımı)
 * Kural denetiminden engel çıkan, aynı connector’da tekrar eden veya tek uçlu adlar bağlanmaz ve gerekçesiyle listelenir.
 * Harness’lar unit çiftine göre gruplanır; veri yolu branch’lerı ilk çiftin harness’ına eklenir (dallı harness).
 */
export interface AutoGroup { signal: string; pins: Id[]; source: Id; harnessKey: string; harnessName: string; bus: boolean; netLabel?: string }
export interface AutoSkip { signal: string; pins: Id[]; reason: string; findings?: Finding[] }
export interface AutoPlan { groups: AutoGroup[]; skipped: AutoSkip[]; harnesses: { key: string; name: string; units: string[]; wires: number }[] }

const norm = (s: string) => s.trim().toLocaleUpperCase('tr').replace(/\s+/g, '');

const roleRank = (r?: string) => (r === 'test' ? 2 : r === 'umbilical' ? 1 : 0);

export function planAutoConnect(p: Project): AutoPlan {
  const idx = indexOf(p);
  const plan: AutoPlan = { groups: [], skipped: [], harnesses: [] };
  const unitOf = (pin: Pin) => p.units[p.connectors[pin.connectorId].unitId];
  const hmap = new Map<string, { key: string; name: string; units: string[]; wires: number }>();
  const free = (pin: Pin) => pin.state !== 'nc' && !idx.wiresOfPin(pin.id).length;
  const used = new Set<Id>();

  // 1) RS-422: yapısal eşleme. TX (çıkış) karşı unit’in aynı polariteli RX'ine (giriş) çaprazlanır.
  const rsByLink = new Map<string, Pin[]>();
  for (const pin of Object.values(p.pins)) {
    if (!isRs(pin) || !pin.pairGroup || !free(pin)) continue;
    (rsByLink.get(pin.pairGroup) ?? rsByLink.set(pin.pairGroup, []).get(pin.pairGroup)!).push(pin);
  }
  const rsGroups: { source: Pin; rest: Pin[]; link: string }[] = [];
  for (const [link, pins] of [...rsByLink.entries()].sort(([a], [b]) => natCmp(a, b))) {
    for (const x of pins) used.add(x.id);
    const units = new Set(pins.map((x) => unitOf(x).id));
    const bad = pins.filter((x) => (x.direction !== 'in' && x.direction !== 'out') || (x.polarity !== '+' && x.polarity !== '-'));
    if (bad.length) { plan.skipped.push({ signal: link, pins: bad.map((x) => x.id), reason: 'RS-422 pininde yön (giriş/çıkış) veya polarite (+/−) tanımlı değil; çaprazlama belirlenemiyor' }); }
    if (units.size < 2) { plan.skipped.push({ signal: link, pins: pins.map((x) => x.id), reason: 'RS-422 link’inin tüm uçları aynı unit’te' }); continue; }
    const drivers = pins.filter((x) => x.direction === 'out' && !bad.includes(x));
    const receivers = pins.filter((x) => x.direction === 'in' && !bad.includes(x));
    const assigned = new Map<Id, Pin[]>();
    for (const r of receivers) {
      // Alıcının dinlediği sürücü: Kanal alanı sürücü unit etiketiyse o; iki birimli bağda karşı unit
      const cands = drivers.filter((d) => d.polarity === r.polarity && unitOf(d).id !== unitOf(r).id && (r.channel ? unitOf(d).tag === r.channel : true));
      if (cands.length === 1) { const a = assigned.get(cands[0].id) ?? []; a.push(r); assigned.set(cands[0].id, a); }
      else if (!cands.length) plan.skipped.push({ signal: `${link} RX${r.polarity}`, pins: [r.id], reason: `${idx.pinPath(r.id)} alıcısı için ${r.channel ? r.channel + ' unit’inde' : 'karşı unit’te'} aynı polariteli verici (TX${r.polarity}) yok` });
      else plan.skipped.push({ signal: `${link} RX${r.polarity}`, pins: [r.id], reason: `${idx.pinPath(r.id)} birden fazla vericiyi dinleyebilir (${cands.map((c) => idx.pinPath(c.id)).join(', ')}); Kanal alanına dinlenen unit’i yazın` });
    }
    for (const d of drivers) {
      const rs = (assigned.get(d.id) ?? []).sort((a, b) => roleRank(unitOf(a).role) - roleRank(unitOf(b).role) || natCmp(unitOf(a).tag, unitOf(b).tag));
      if (!rs.length) { plan.skipped.push({ signal: `${link} TX${d.polarity}`, pins: [d.id], reason: `${idx.pinPath(d.id)} vericisi için alıcı (RX${d.polarity}) yok` }); continue; }
      rsGroups.push({ source: d, rest: rs, link });
    }
  }

  // 2) Diğer hatlar: aynı net adını taşıyan uçlar
  const by = new Map<string, Pin[]>();
  for (const pin of Object.values(p.pins)) {
    if (used.has(pin.id) || !pin.signal?.trim() || !free(pin)) continue;
    const k = norm(pin.signal);
    (by.get(k) ?? by.set(k, []).get(k)!).push(pin);
  }
  const addGroup = (source: Pin, rest: Pin[], signal: string, netLabel?: string) => {
    const first = rest[0];
    const us = [unitOf(source), unitOf(first)].sort((a, b) => natCmp(a.tag, b.tag));
    const key = us.map((u) => u.id).join('|');
    const name = `${us[0].name} – ${us[1].name}`;
    const h = hmap.get(key) ?? { key, name, units: [us[0].tag, us[1].tag], wires: 0 };
    h.wires += rest.length + (rest.length > 1 ? 1 : 0);
    for (const r of rest.slice(1)) if (!h.units.includes(unitOf(r).tag)) h.units.push(unitOf(r).tag);
    hmap.set(key, h);
    plan.groups.push({ signal, pins: [source.id, ...rest.map((x) => x.id)], source: source.id, harnessKey: key, harnessName: name, bus: rest.length > 1, netLabel });
  };
  for (const g of rsGroups) {
    const blocks = g.rest.flatMap((r) => checkPair(p, g.source.id, r.id, { viaSplice: g.rest.length > 1 }).findings.filter((f) => f.verdict === 'block'));
    if (blocks.length) { plan.skipped.push({ signal: g.link, pins: [g.source.id, ...g.rest.map((x) => x.id)], reason: blocks[0].message, findings: blocks }); continue; }
    const tx = unitOf(g.source).tag;
    addGroup(g.source, g.rest, `${g.link} ${tx} TX${g.source.polarity} → ${g.rest.map((r) => `${unitOf(r).tag} RX${r.polarity}`).join(', ')}`, `${g.link}_${tx}_TX${g.source.polarity}`);
  }
  for (const [sig, pins] of [...by.entries()].sort(([a], [b]) => natCmp(a, b))) {
    if (pins.length < 2) continue; // tek uçlu ad: bağlantı değil (ör. yedek, test)
    const cons = new Set(pins.map((x) => x.connectorId));
    if (cons.size !== pins.length) { plan.skipped.push({ signal: pins[0].signal, pins: pins.map((x) => x.id), reason: 'Aynı connector’da aynı ad birden fazla pinde; köprü/çoklu pin kurum kararıdır' }); continue; }
    if (new Set(pins.map((x) => p.connectors[x.connectorId].unitId)).size < 2) { plan.skipped.push({ signal: pins[0].signal, pins: pins.map((x) => x.id), reason: 'Tüm uçlar aynı unit’te' }); continue; }
    const sorted = [...pins].sort((a, b) => natCmp(unitOf(a).tag, unitOf(b).tag) || natCmp(a.cavity, b.cavity));
    const source = sorted.find((x) => x.direction === 'out') ?? sorted[0];
    const rest = sorted.filter((x) => x !== source);
    const blocks: Finding[] = [];
    for (const r of rest) blocks.push(...checkPair(p, source.id, r.id, { viaSplice: rest.length > 1 }).findings.filter((f) => f.verdict === 'block'));
    if (blocks.length) { plan.skipped.push({ signal: source.signal, pins: sorted.map((x) => x.id), reason: blocks[0].message, findings: blocks }); continue; }
    rest.sort((a, b) => roleRank(unitOf(a).role) - roleRank(unitOf(b).role));
    addGroup(source, rest, source.signal);
  }
  plan.harnesses = [...hmap.values()];
  return plan;
}

export function applyAutoConnect(w: Writer, plan: AutoPlan): { wires: number; splices: number; harnesses: number } {
  const p = w.p;
  const res = { wires: 0, splices: 0, harnesses: 0 };
  const wires0 = Object.keys(p.wires).length, splices0 = Object.keys(p.splices).length;
  const hId = new Map<string, Id>();
  // Mevcut harness’ları ada göre yeniden kullan (aynı unit çifti)
  for (const h of Object.values(p.harnesses)) hId.set(h.name, h.id);
  for (const g of plan.groups) {
    let harness = hId.get(g.harnessName);
    if (!harness) { harness = createHarness(w, { name: g.harnessName }).id; hId.set(g.harnessName, harness); res.harnesses++; }
    const rest = g.pins.filter((x) => x !== g.source);
    const r = connectPairs(w, harness, [{ a: g.source, b: rest[0] }]);
    if (!r.created.length) continue;
    let wireId = r.created[0].id;
    if (g.netLabel) w.patch('nets', r.created[0].netId, { label: g.netLabel });
    for (const extra of rest.slice(1)) {
      p.modelRev++;
      const br = addBranch(w, wireId, extra);
      wireId = br.wires[0].id;
    }
    p.modelRev++;
  }
  res.wires = Object.keys(p.wires).length - wires0;
  res.splices = Object.keys(p.splices).length - splices0;
  return res;
}
