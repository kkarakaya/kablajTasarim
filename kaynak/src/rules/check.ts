import { indexOf } from '../model/index';
import { mateCompat } from './mating';
import { applyPack, customPairFindings } from './pack';
import { Id, KIND_LABEL, Pin, Project, SignalKind } from '../model/types';

export type Verdict = 'ok' | 'review' | 'block';
export interface Finding {
  ruleId: string;
  verdict: Verdict;
  a: string;
  b: string;
  message: string;
  inputs: Record<string, string>;
  exception?: string;
  /** Kural paketindeki görünen kod (applyPack doldurur); yoksa ruleId gösterilir. */
  code?: string;
}
export interface PairResult { verdict: Verdict; findings: Finding[] }

export { RULE_TEXT } from './pack';

const COMPAT: Partial<Record<SignalKind, SignalKind[]>> = {
  comm: ['comm'],
  power: ['power'],
  ground: ['ground'],
  discrete: ['discrete'],
  shield: ['shield', 'ground'],
  analog: ['analog'],
};

const rank: Record<Verdict, number> = { ok: 0, review: 1, block: 2 };
export const worst = (vs: Verdict[]): Verdict => vs.reduce<Verdict>((m, v) => (rank[v] > rank[m] ? v : m), 'ok');

/**
 * İki pin arasında bağlantı denetimi. Bağlantı denetimi ve çıktı denetimi aynı işlevi kullanır.
 * `ignoreWireId`: mevcut bir wire’ı yeniden değerlendirirken o wire’ın kendisini sayma.
 */
export function checkPair(p: Project, aId: Id, bId: Id, opts: { ignoreWireId?: Id; viaSplice?: boolean } = {}): PairResult {
  const idx = indexOf(p);
  const a = p.pins[aId], b = p.pins[bId];
  const A = idx.pinPath(aId), B = idx.pinPath(bId);
  const f: Finding[] = [];
  const add = (ruleId: string, verdict: Verdict, message: string, inputs: Record<string, string>) => f.push({ ruleId, verdict, a: A, b: B, message, inputs });
  if (!a || !b) return { verdict: 'block', findings: [{ ruleId: 'R-REF', verdict: 'block', a: A, b: B, message: 'Pin kaydı bulunamadı.', inputs: {} }] };
  if (aId === bId) add('R-SAME', 'block', `${A} kendisine bağlanamaz.`, {});

  // Tür
  if (a.kind === 'unknown' || b.kind === 'unknown') {
    add('R-UNKNOWN', 'review', `${a.kind === 'unknown' ? A : B} için hat türü tanımlı değil. Bağlantı taslak olarak taşınabilir.`, { [A]: KIND_LABEL[a.kind], [B]: KIND_LABEL[b.kind] });
  } else if (!(COMPAT[a.kind]?.includes(b.kind) || COMPAT[b.kind]?.includes(a.kind))) {
    add('R-KIND', 'block', `${A} ${KIND_LABEL[a.kind].toLocaleLowerCase('tr')}, ${B} ${KIND_LABEL[b.kind].toLocaleLowerCase('tr')}. Hat türleri uyuşmuyor.`, { [A]: KIND_LABEL[a.kind], [B]: KIND_LABEL[b.kind] });
  }
  // Protokol
  if (a.protocol && b.protocol && norm(a.protocol) !== norm(b.protocol)) {
    add('R-PROTO', 'block', `${A} ${a.protocol}, ${B} ${b.protocol}. Protokoller uyuşmuyor.`, { [A]: a.protocol, [B]: b.protocol });
  }
  // Polarite: yalnız her iki uçta da belgelendiyse
  if (a.polarity && b.polarity && a.polarity !== b.polarity) {
    add('R-POL', 'block', `${A} (${a.polarity}) ile ${B} (${b.polarity}) polaritesi uyuşmuyor.`, { [A]: a.polarity, [B]: b.polarity });
  }
  // Yön
  if (a.direction === 'out' && b.direction === 'out' && !['ground', 'shield'].includes(a.kind)) {
    add('R-DIR', a.kind === 'comm' ? 'block' : 'review', isRs(a) && isRs(b) ? `${A} ve ${B} ikisi de RS-422 vericisi (TX–TX). Verici karşı uçta alıcıya (RX) çaprazlanmalı.` : `${A} ve ${B} ikisi de çıkış.`, { [A]: 'çıkış', [B]: 'çıkış' });
  }
  // RS-422: doğrudan bağlantıda iki alıcı birbirine bağlanamaz; bağ adı aynı olmalı
  if (isRs(a) && isRs(b)) {
    if (!opts.viaSplice && a.direction === 'in' && b.direction === 'in') add('R-RS422', 'block', `${A} ve ${B} ikisi de RS-422 alıcısı (RX–RX). Bu hatta sürücü yok; TX karşı uçtaki RX'e çaprazlanmalı.`, { [A]: 'RX', [B]: 'RX' });
    if (a.pairGroup && b.pairGroup && a.pairGroup !== b.pairGroup) add('R-RS422', 'review', `${A} (${a.pairGroup}) ve ${B} (${b.pairGroup}) farklı RS-422 link’lerine ait.`, { [A]: a.pairGroup, [B]: b.pairGroup });
  }
  // Durum
  for (const [pin, path] of [[a, A], [b, B]] as [Pin, string][]) {
    if (pin.state === 'nc') add('R-STATE', 'block', `${path} NC olarak işaretli.`, { [path]: 'NC' });
    if (pin.state === 'reserved') add('R-STATE', 'review', `${path} ayrılmış olarak işaretli.`, { [path]: 'Ayrılmış' });
  }
  // Sonlandırma sayısı
  if (!opts.viaSplice) {
    const max = p.rulePack.maxTerminationsPerCavity;
    for (const [id, path] of [[aId, A], [bId, B]] as [Id, string][]) {
      const n = idx.wiresOfPin(id).filter((w) => w.id !== opts.ignoreWireId).length;
      if (n >= max) add('R-TERM', 'block', `${path} zaten ${n} hat ile sonlandırılmış. Kural paketi en çok ${max} sonlandırmaya izin veriyor; ikinci uç için splice kullanın.`, { [path]: `${n} hat`, sınır: String(max) });
    }
  }
  return finalize(p, f, [aId, bId]);
}

function finalize(p: Project, f0: Finding[], scope: Id[]): PairResult {
  const pair = scope.length === 2 && scope[0] !== scope[1] ? [scope[0], scope[1]] as [Id, Id] : undefined;
  if (pair) f0.push(...customPairFindings(p, pair[0], pair[1]));
  const f = applyPack(p, f0, pair);
  for (const x of f) {
    const ex = p.rulePack.exceptions.find((e) => e.ruleId === x.ruleId && (e.scope.length === 0 || scope.some((s) => e.scope.includes(s))));
    if (ex && x.verdict === 'block') { x.verdict = 'review'; x.exception = `İstisna: ${ex.reason}${ex.approvedBy ? ' (' + ex.approvedBy + ')' : ''}`; }
  }
  return { verdict: worst(f.map((x) => x.verdict)), findings: f };
}

function norm(s: string) { return s.toLocaleLowerCase('tr').replace(/[\s\-_]/g, ''); }
export const isRs = (p?: Pin) => !!p && norm(p.protocol ?? '') === 'rs422';

/** Net düzeyi RS-422 denetimi (splice'lı veri yolları ve test uçları dahil): tek sürücü, en az bir alıcı, tek polarite. */
export function checkNet(p: Project, netId: Id): Finding[] {
  const idx = indexOf(p);
  const pins = idx.traceNet(netId).pins.map((id) => p.pins[id]).filter(isRs);
  if (pins.length < 2) return [];
  const out: Finding[] = [];
  const label = p.nets[netId]?.label ?? netId;
  const drv = pins.filter((x) => x.direction === 'out'), rcv = pins.filter((x) => x.direction === 'in');
  const paths = (xs: Pin[]) => xs.map((x) => idx.pinPath(x.id)).join(', ');
  if (drv.length === 0) out.push({ ruleId: 'R-RS422', verdict: 'block', a: label, b: '', message: `${label}: sürücüsüz RS-422 hattı; yalnız alıcılar bağlı (${paths(rcv)}).`, inputs: {} });
  if (drv.length > 1) out.push({ ruleId: 'R-RS422', verdict: 'block', a: label, b: '', message: `${label}: aynı hatta ${drv.length} RS-422 sürücüsü (${paths(drv)}); hat çakışması.`, inputs: {} });
  if (drv.length === 1 && rcv.length === 0) out.push({ ruleId: 'R-RS422', verdict: 'block', a: label, b: '', message: `${label}: sürücü ${paths(drv)} için alıcı yok.`, inputs: {} });
  if (rcv.length > 10) out.push({ ruleId: 'R-RS422', verdict: 'review', a: label, b: '', message: `${label}: ${rcv.length} alıcı; RS-422 tek sürücü için tipik sınır 10 alıcıdır.`, inputs: {} });
  const pols = new Set(pins.map((x) => x.polarity).filter(Boolean));
  if (pols.size > 1) out.push({ ruleId: 'R-POL', verdict: 'block', a: label, b: '', message: `${label}: aynı nette hem + hem − uç var (${paths(pins)}).`, inputs: {} });
  return out;
}

/** Bağ bütünlüğü: her RS-422 link’inde her sürücü unit’inin + ve − bacağı bağlı olmalı. */
export function checkRsLinks(p: Project): Finding[] {
  const idx = indexOf(p);
  const out: Finding[] = [];
  const legs = new Map<string, Set<string>>();
  for (const pin of Object.values(p.pins)) {
    if (!isRs(pin) || pin.direction !== 'out' || !idx.wiresOfPin(pin.id).length) continue;
    const u = p.units[p.connectors[pin.connectorId].unitId]?.tag;
    const k = `${pin.pairGroup ?? '?'}|${u}`;
    (legs.get(k) ?? legs.set(k, new Set()).get(k)!).add(pin.polarity ?? '');
  }
  for (const [k, s] of legs) if (!(s.has('+') && s.has('-'))) {
    const [g, u] = k.split('|');
    out.push({ ruleId: 'R-RS422', verdict: 'block', a: `${g}/${u}`, b: '', message: `${g}: ${u} vericisinin yalnız ${[...s].join('') || '?'} bacağı bağlı; diferansiyel çiftin iki bacağı birlikte bağlanmalı.`, inputs: {} });
  }
  return out;
}

/** Connector çifti için mating part kontrolü. */
export function checkMating(p: Project, harnessEndMatingPartId: Id | undefined, deviceConnectorId: Id): Finding[] {
  const c = p.connectors[deviceConnectorId];
  const idx = indexOf(p);
  if (!c?.catalogPartId || !harnessEndMatingPartId) return [];
  const dev = p.catalog[c.catalogPartId];
  const mate = p.catalog[harnessEndMatingPartId];
  if (!dev || !mate) return [];
  if (dev.matingPartIds && dev.matingPartIds.length && !dev.matingPartIds.includes(mate.id)) {
    return [{ ruleId: 'R-MATE', verdict: 'block', a: idx.connectorPath(c.id), b: mate.partNumber, message: `${idx.connectorPath(c.id)} (${dev.partNumber}) için ${mate.partNumber} katalogda mating part olarak tanımlı değil.`, inputs: { cihaz: dev.partNumber, harness: mate.partNumber } }];
  }
  return [];
}

export interface ProjectFinding extends Finding { refs: Id[] }

/** Proje genelinde kural sonuçları: mevcut wire’lar ve açık üretim maddeleri. */
export function checkProject(p: Project, harnessId?: Id): ProjectFinding[] {
  const idx = indexOf(p);
  const out: ProjectFinding[] = [];
  const wires = harnessId ? idx.wiresOfHarness(harnessId) : Object.values(p.wires);
  const netsSeen = new Set<Id>();
  for (const w of wires) {
    if (w.a.kind === 'pin' && w.b.kind === 'pin') {
      const r = checkPair(p, w.a.pinId, w.b.pinId, { ignoreWireId: w.id });
      for (const f of r.findings) out.push({ ...f, refs: [w.id] });
    } else {
      // Splice üzerinden: aynı netteki tüm pinler ikili denetlenir (sonlandırma ve yön hariç; yön net düzeyinde)
      const pins = idx.traceNet(w.netId).pins;
      const pin = w.a.kind === 'pin' ? w.a.pinId : w.b.kind === 'pin' ? w.b.pinId : undefined;
      if (pin) for (const o of pins) if (o !== pin && o > pin) {
        const r = checkPair(p, pin, o, { viaSplice: true });
        const rs = isRs(p.pins[pin]) && isRs(p.pins[o]);
        for (const f of r.findings) if (f.ruleId !== 'R-TERM' && !(rs && (f.ruleId === 'R-DIR' || f.ruleId === 'R-RS422'))) out.push({ ...f, refs: [w.id] });
      }
    }
    if (!netsSeen.has(w.netId)) { netsSeen.add(w.netId); for (const f of checkNet(p, w.netId)) out.push({ ...f, refs: [w.id] }); }
  }
  if (!harnessId) for (const f of checkRsLinks(p)) out.push({ ...f, refs: [] });
  // Sonlandırma sınırı: pin başına
  const max = p.rulePack.maxTerminationsPerCavity;
  for (const [pinId, ws] of idx.wiresByPin) {
    const scoped = harnessId ? ws.filter((w) => w.harnessId === harnessId) : ws;
    if (scoped.length > max) out.push({ ruleId: 'R-TERM', verdict: 'block', a: idx.pinPath(pinId), b: '', message: `${idx.pinPath(pinId)} ${ws.length} telle sonlandırılmış (sınır ${max}).`, inputs: {}, refs: scoped.map((w) => w.id) });
  }
  // Mating ve AWG: harness ucu başına
  const hsM = harnessId ? [p.harnesses[harnessId]] : idx.harnesses;
  for (const h of hsM) {
    if (!h) continue;
    for (const e of idx.endsOf(h.id)) {
      const c = p.connectors[e.connectorId]; if (!c) continue;
      const mateId = e.matingPartId ?? c.matingPartId;
      const mate = mateId ? p.catalog[mateId] : undefined;
      const r = mateCompat(c.catalogPartId ? p.catalog[c.catalogPartId] : undefined, mate);
      const where = `${h.code}/${e.branchCode} (${idx.connectorPath(c.id)})`;
      if (r.state === 'bad') out.push({ ruleId: 'R-MATE', verdict: 'block', a: where, b: '', message: `${where}: ${r.text}`, inputs: {}, refs: idx.wiresOfHarness(h.id).filter((w) => [w.a, w.b].some((x) => x.kind === 'pin' && x.connectorId === c.id)).map((w) => w.id).slice(0, 1) });
      if (r.state === 'empty') out.push({ ruleId: 'R-MATE', verdict: 'review', a: where, b: '', message: `${where}: mating part seçilmemiş.`, inputs: {}, refs: [] });
      if (mate?.awgMin && mate.awgMax) {
        for (const w of idx.wiresOfHarness(h.id)) {
          if (![w.a, w.b].some((x) => x.kind === 'pin' && x.connectorId === c.id)) continue;
          const g = parseInt(w.gauge ?? '', 10);
          if (Number.isFinite(g) && (g < mate.awgMin || g > mate.awgMax)) out.push({ ruleId: 'R-AWG', verdict: 'block', a: idx.wireCode(w), b: mate.partNumber, message: `${idx.wireCode(w)} ${g} AWG; ${where} mating part ${mate.partNumber} kontağı ${mate.awgMin}–${mate.awgMax} AWG kabul eder.`, inputs: { gauge: String(g), aralık: `${mate.awgMin}–${mate.awgMax}` }, refs: [w.id] });
        }
      }
    }
  }
  // Akım: kaynaklı ampasite verisi yoksa kontrol açık kalır
  const hs = harnessId ? [p.harnesses[harnessId]] : idx.harnesses;
  for (const h of hs) {
    if (!h) continue;
    const powerWires = idx.wiresOfHarness(h.id).filter((w) => p.nets[w.netId]?.kind === 'power');
    if (powerWires.length) {
      const missing = powerWires.filter((w) => !w.gauge || !p.rulePack.ampacity.some((a) => a.gauge === w.gauge));
      if (missing.length) out.push({ ruleId: 'R-CURRENT', verdict: 'review', a: h.code, b: '', message: `${h.code}: ${missing.length} power wire’ında akım yeterliliği değerlendirilemedi. AWG tek başına kanıt değildir; kural paketinde kaynaklı ampasite, yük ve kurulum koşulu gerekir.`, inputs: { wires: missing.map((w) => idx.wireCode(w)).slice(0, 6).join(', ') }, refs: missing.map((w) => w.id) });
      else {
        for (const w of powerWires) {
          const lim = p.rulePack.ampacity.find((a) => a.gauge === w.gauge)!;
          const load = downstreamLoad(p, w);
          if (load === null) out.push({ ruleId: 'R-CURRENT', verdict: 'review', a: idx.wireCode(w), b: '', message: `${idx.wireCode(w)}: yük akımı verisi eksik.`, inputs: {}, refs: [w.id] });
          else if (load > lim.maxA) out.push({ ruleId: 'R-CURRENT', verdict: 'block', a: idx.wireCode(w), b: '', message: `${idx.wireCode(w)}: ${load} A toplam yük, ${w.gauge} için ${lim.maxA} A sınırını aşıyor (${lim.source}).`, inputs: { yük: `${load} A`, sınır: `${lim.maxA} A` }, refs: [w.id] });
          // Uzunluk sınırı: ampasite değeri yalnız verilen en büyük uzunluğa kadar geçerlidir
          if (lim.maxLengthM !== undefined && lim.maxLengthM !== null) {
            const code = idx.wireCode(w);
            if (w.lengthMm === null || w.lengthMm === undefined) out.push({ ruleId: 'R-CURRENT', verdict: 'review', a: code, b: '', message: `${code}: wire uzunluğu girilmemiş. ${w.gauge} AWG için ${lim.maxA} A sınırı en çok ${lim.maxLengthM} m uzunlukta geçerli; uzunluk değerlendirilemedi.`, inputs: { sınır: `${lim.maxLengthM} m` }, refs: [w.id] });
            else if (w.lengthMm > lim.maxLengthM * 1000) out.push({ ruleId: 'R-CURRENT', verdict: 'block', a: code, b: '', message: `${code}: ${(w.lengthMm / 1000).toLocaleString('tr-TR')} m uzunluk, ${w.gauge} AWG ${lim.maxA} A sınırının geçerli olduğu ${lim.maxLengthM} m uzunluğu aşıyor (${lim.source}).`, inputs: { uzunluk: `${w.lengthMm / 1000} m`, sınır: `${lim.maxLengthM} m` }, refs: [w.id] });
          }
        }
      }
    }
  }
  return applyPack(p, out);
}

/** Ortak segmentte aşağı akış yüklerinin toplamı (girişi 'in' olan pinlerin akımları). */
export function downstreamLoad(p: Project, w: { netId: Id }): number | null {
  const pins = indexOf(p).traceNet(w.netId).pins.map((id) => p.pins[id]);
  let sum = 0;
  for (const pin of pins) {
    if (pin.direction === 'in') { if (pin.currentA === null || pin.currentA === undefined) return null; sum += pin.currentA; }
  }
  return sum;
}
