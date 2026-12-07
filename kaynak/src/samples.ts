import { SEED_CATALOG } from './catalog/seed';
import { addBranch, addConnector, addPins, addUnit, applyGroup, connectPairs, createHarness, GROUP_PROFILES, PinInput } from './model/commands';
import { indexOf } from './model/index';
import { createProject } from './model/project';
import { History, Writer } from './model/tx';
import { HarnessEnd, Id, Project, Wire } from './model/types';

const seedCatalog = (w: Writer, ids: string[]) => { for (const id of ids) { const c = SEED_CATALOG.find((x) => x.id === id); if (c) w.put('catalog', c); } };
const pinId = (p: Project, conId: Id, cav: string) => Object.values(p.pins).find((x) => x.connectorId === conId && x.cavity === cav)!.id;

function fillWires(w: Writer, hId: Id, f: (wire: Wire) => Partial<Wire>) {
  for (const x of Object.values(w.p.wires)) if (x.harnessId === hId) w.put('wires', { ...x, ...f(x) });
}
function endOf(p: Project, hId: Id, conId: Id): HarnessEnd { return Object.values(p.harnessEnds).find((e) => e.harnessId === hId && e.connectorId === conId)!; }

/** İki uçlu W2 (6 tel, doğrulanmış örnek yüz) ve yüzü eksik W3. */
export function sampleTwoEnded(): Project {
  const p = createProject('Örnek iki uçlu kablaj');
  p.number = 'YDA-ÖRN-002';
  const h = new History(p);
  h.run('Örnek', (w) => {
    seedCatalog(w, ['cat_YDX9S', 'cat_YDX9P', 'cat_YDXC', 'cat_D3899926WB35SN', 'cat_D3899920WB35PN', 'cat_M3902956348', 'cat_M3902958360']);
    const A = addUnit(w, { name: 'Görev bilgisayarı', partNumber: 'ÖRN-GB-100', manufacturer: 'Örnek' }, { x: 80, y: 120 });
    const B = addUnit(w, { name: 'Çok işlevli ekran', partNumber: 'ÖRN-ÇİE-20' }, { x: 640, y: 80 });
    const C = addUnit(w, { name: 'Veri yolu dönüştürücü', partNumber: 'ÖRN-VD-7' }, { x: 640, y: 360 });
    const aj1 = addConnector(w, A.id, { label: 'J1', catalogPartId: 'cat_YDX9P', matingPartId: 'cat_YDX9S' });
    const aj2 = addConnector(w, A.id, { label: 'J2', catalogPartId: 'cat_D3899920WB35PN', matingPartId: 'cat_D3899926WB35SN' });
    const bj1 = addConnector(w, B.id, { label: 'J1', catalogPartId: 'cat_YDX9P', matingPartId: 'cat_YDX9S' });
    const cj1 = addConnector(w, C.id, { label: 'J1', catalogPartId: 'cat_D3899920WB35PN' });
    const rows9 = (txFirst: boolean): PinInput[] => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ cavity: String(n) }));
    for (const c of [aj1, bj1]) addPins(w, c.id, rows9(true));
    for (const c of [aj2, cj1]) addPins(w, c.id, Array.from({ length: 13 }, (_, i) => ({ cavity: String(i + 1) })));
    const rs = GROUP_PROFILES[0];
    applyGroup(w, ['1', '2', '3', '4'].map((c) => pinId(p, aj1.id, c)), rs, '1', 'GB');
    // Karşı uçta TX↔RX çaprazı: B'nin RX'i A'nın TX'ine
    applyGroup(w, ['3', '4', '1', '2'].map((c) => pinId(p, bj1.id, c)), rs, '1', 'ÇİE');
    const pw = GROUP_PROFILES[4];
    applyGroup(w, ['5', '6'].map((c) => pinId(p, aj1.id, c)), pw, '', 'GB');
    applyGroup(w, ['5', '6'].map((c) => pinId(p, bj1.id, c)), pw, '', 'ÇİE');
    for (const [c, dir, cur] of [[aj1, 'out', null], [bj1, 'in', 1.8]] as const) {
      w.patch('pins', pinId(p, c.id, '5'), { direction: dir, currentA: cur, voltageMin: 22, voltageMax: 29.5 });
      w.patch('pins', pinId(p, c.id, '7'), { signal: c === aj1 ? 'GB_SHLD' : 'ÇİE_SHLD', kind: 'shield' });
      w.patch('pins', pinId(p, c.id, '9'), { state: 'nc', signal: '' });
    }
    const W2 = createHarness(w, { code: 'W2', name: 'Görev bilgisayarı – ekran', partNumber: 'YDA-W2-001' });
    // B tarafında RX 1–2, TX 3–4 pin yuvalarında: A/TX+ (1) → B/RX+ (1)
    const pairs = ['1', '2', '3', '4', '5', '6'].map((cv) => ({ a: pinId(p, aj1.id, cv), b: pinId(p, bj1.id, cv) }));
    connectPairs(w, W2.id, pairs);
    connectPairs(w, W2.id, [{ a: pinId(p, aj1.id, '7'), b: pinId(p, bj1.id, '7') }]);
    fillWires(w, W2.id, (x) => {
      const kind = p.nets[x.netId].kind;
      return { wireType: kind === 'power' || kind === 'ground' ? 'M22759/16-20 (örnek)' : 'M27500-24SC2S23 (örnek)', gauge: kind === 'power' || kind === 'ground' ? '20' : '24', color: ['BEYAZ', 'MAVİ', 'BEYAZ', 'TURUNCU', 'KIRMIZI', 'SİYAH', 'ÇIPLAK'][x.number - 1] ?? 'BEYAZ', lengthMm: 1250, lengthSource: 'ÖRN-ICD-01 rev A' };
    });
    for (const e of [endOf(p, W2.id, aj1.id), endOf(p, W2.id, bj1.id)]) w.put('harnessEnds', { ...e, branchLengthMm: 1200, lengthSource: 'ÖRN-ICD-01 rev A (örnek)' });
    // W3: yüzü doğrulanmamış 38999 ve eş parçası seçilmemiş uç → taslak
    w.patch('pins', pinId(p, aj2.id, '1'), { signal: 'DISC_IN_1', kind: 'discrete', direction: 'in' });
    w.patch('pins', pinId(p, aj2.id, '2'), { signal: 'DISC_RTN', kind: 'ground' });
    w.patch('pins', pinId(p, cj1.id, '1'), { signal: 'DISC_OUT_1', kind: 'discrete', direction: 'out' });
    w.patch('pins', pinId(p, cj1.id, '2'), { signal: 'DISC_RTN', kind: 'ground' });
    const W3 = createHarness(w, { code: 'W3', name: 'Görev bilgisayarı – dönüştürücü' });
    connectPairs(w, W3.id, [{ a: pinId(p, aj2.id, '1'), b: pinId(p, cj1.id, '1') }, { a: pinId(p, aj2.id, '2'), b: pinId(p, cj1.id, '2') }]);
  });
  return p;
}

/** Dallı W1: dört dal, iki splice; W1-23 D4 dalına gider. */
export function sampleBranched(): Project {
  const p = createProject('Örnek dallı kablaj');
  p.number = 'YDA-ÖRN-001';
  const h = new History(p);
  h.run('Örnek', (w) => {
    seedCatalog(w, ['cat_D3899926WD35SN', 'cat_D3899920WD35PN', 'cat_D3899926WB35SN', 'cat_D3899920WB35PN', 'cat_M3902956348', 'cat_M3902958360']);
    const sub = w.put('subsystems', { id: 'sub_av', name: 'Aviyonik çekirdek' });
    const A = addUnit(w, { name: 'Görev bilgisayarı', subsystemId: sub.id, partNumber: 'ÖRN-GB-100' }, { x: 80, y: 80 });
    const B = addUnit(w, { name: 'Ataletsel ölçüm birimi', subsystemId: sub.id }, { x: 720, y: 40 });
    const C = addUnit(w, { name: 'Hava veri bilgisayarı', subsystemId: sub.id }, { x: 720, y: 300 });
    const D = addUnit(w, { name: 'Güç dağıtım birimi', subsystemId: sub.id }, { x: 80, y: 420 });
    const aj1 = addConnector(w, A.id, { label: 'J1', catalogPartId: 'cat_D3899920WD35PN', matingPartId: 'cat_D3899926WD35SN' });
    const bj1 = addConnector(w, B.id, { label: 'J1', catalogPartId: 'cat_D3899920WB35PN', matingPartId: 'cat_D3899926WB35SN' });
    const cj1 = addConnector(w, C.id, { label: 'J1', catalogPartId: 'cat_D3899920WB35PN', matingPartId: 'cat_D3899926WB35SN' });
    const dj1 = addConnector(w, D.id, { label: 'J1', catalogPartId: 'cat_D3899920WB35PN', matingPartId: 'cat_D3899926WB35SN' });
    addPins(w, aj1.id, Array.from({ length: 37 }, (_, i) => ({ cavity: String(i + 1) })));
    for (const c of [bj1, cj1, dj1]) addPins(w, c.id, Array.from({ length: 13 }, (_, i) => ({ cavity: String(i + 1) })));
    const rs = GROUP_PROFILES[0];
    // A: K1 → B, K2 → C
    applyGroup(w, ['1', '2', '3', '4'].map((c) => pinId(p, aj1.id, c)), rs, '1', 'GB');
    applyGroup(w, ['5', '6', '7', '8'].map((c) => pinId(p, aj1.id, c)), rs, '2', 'GB');
    applyGroup(w, ['3', '4', '1', '2'].map((c) => pinId(p, bj1.id, c)), rs, '1', 'AÖB');
    applyGroup(w, ['3', '4', '1', '2'].map((c) => pinId(p, cj1.id, c)), rs, '2', 'HVB');
    // ARINC 429 A→B, A→C (ortak yayın: splice gerektirir)
    const ar = GROUP_PROFILES[2];
    applyGroup(w, ['9', '10'].map((c) => pinId(p, aj1.id, c)), ar, '3', 'GB');
    applyGroup(w, ['5', '6'].map((c) => pinId(p, bj1.id, c)), ar, '3', 'AÖB');
    applyGroup(w, ['5', '6'].map((c) => pinId(p, cj1.id, c)), ar, '3', 'HVB');
    for (const c of ['9', '10']) w.patch('pins', pinId(p, aj1.id, c), { direction: 'out' });
    for (const cc of [bj1, cj1]) for (const c of ['5', '6']) w.patch('pins', pinId(p, cc.id, c), { direction: 'in' });
    // Güç: D (PDU) → A, B, C (28V ve dönüş)
    const pw = (con: Id, cv: string, sig: string, kind: 'power' | 'ground', dir: 'in' | 'out', cur: number | null) => w.patch('pins', pinId(p, con, cv), { signal: sig, kind, direction: dir, currentA: cur });
    pw(dj1.id, '1', 'PDU_28V_OUT1', 'power', 'out', null); pw(dj1.id, '2', 'PDU_28V_RTN1', 'ground', 'in', null);
    pw(dj1.id, '3', 'PDU_28V_OUT2', 'power', 'out', null); pw(dj1.id, '4', 'PDU_28V_RTN2', 'ground', 'in', null);
    pw(aj1.id, '20', 'GB_28V', 'power', 'in', 3.5); pw(aj1.id, '21', 'GB_28V_RTN', 'ground', 'out', null);
    pw(bj1.id, '10', 'AÖB_28V', 'power', 'in', 0.8); pw(bj1.id, '11', 'AÖB_28V_RTN', 'ground', 'out', null);
    pw(cj1.id, '10', 'HVB_28V', 'power', 'in', 0.6); pw(cj1.id, '11', 'HVB_28V_RTN', 'ground', 'out', null);
    for (const cc of [aj1, bj1, cj1]) w.patch('pins', pinId(p, cc.id, cc === aj1 ? '30' : '12'), { signal: 'SHLD', kind: 'shield' });
    w.patch('pins', pinId(p, dj1.id, '12'), { signal: 'PDU_SHLD', kind: 'shield' });
    const W1 = createHarness(w, { code: 'W1', name: 'Aviyonik çekirdek dağıtım kablajı' });
    const link = (a: Id, ca: string, b: Id, cb: string) => ({ a: pinId(p, a, ca), b: pinId(p, b, cb) });
    connectPairs(w, W1.id, [
      link(aj1.id, '1', bj1.id, '1'), link(aj1.id, '2', bj1.id, '2'), link(aj1.id, '3', bj1.id, '3'), link(aj1.id, '4', bj1.id, '4'),
      link(aj1.id, '5', cj1.id, '1'), link(aj1.id, '6', cj1.id, '2'), link(aj1.id, '7', cj1.id, '3'), link(aj1.id, '8', cj1.id, '4'),
      link(aj1.id, '9', bj1.id, '5'), link(aj1.id, '10', bj1.id, '6'),
      link(dj1.id, '1', aj1.id, '20'), link(dj1.id, '2', aj1.id, '21'),
      link(dj1.id, '3', bj1.id, '10'), link(dj1.id, '4', bj1.id, '11'),
      link(aj1.id, '30', bj1.id, '12'),
    ]);
    // indeks güncel olsun
    p.modelRev++;
    const wires = Object.values(p.wires).filter((x) => x.harnessId === W1.id);
    const byPins = (a: Id, b: Id) => wires.find((x) => x.a.kind === 'pin' && x.b.kind === 'pin' && x.a.pinId === a && x.b.pinId === b)!;
    // ARINC yayını C'ye dal: splice SP1, SP2
    addBranch(w, byPins(pinId(p, aj1.id, '9'), pinId(p, bj1.id, '5')).id, pinId(p, cj1.id, '5')); p.modelRev++;
    addBranch(w, byPins(pinId(p, aj1.id, '10'), pinId(p, bj1.id, '6')).id, pinId(p, cj1.id, '6')); p.modelRev++;
    // Güç OUT2 C'ye de dallanır: SP3 (B ve C beslemesi)
    addBranch(w, byPins(pinId(p, dj1.id, '3'), pinId(p, bj1.id, '10')).id, pinId(p, cj1.id, '10')); p.modelRev++;
    // Ekran drenajı PDU şasi noktasına da dallanır: W1-23 → D4
    addBranch(w, byPins(pinId(p, aj1.id, '30'), pinId(p, bj1.id, '12')).id, pinId(p, dj1.id, '12')); p.modelRev++;
    fillWires(w, W1.id, (x) => {
      const k = p.nets[x.netId].kind;
      return { wireType: k === 'power' || k === 'ground' ? 'M22759/16-20 (örnek)' : k === 'shield' ? 'M22759/16-22 (örnek)' : 'M27500-24SC2S23 (örnek)', gauge: k === 'power' || k === 'ground' ? '22' : '24', color: k === 'power' ? 'KIRMIZI' : k === 'ground' ? 'SİYAH' : 'BEYAZ', lengthMm: null };
    });
  });
  return p;
}

/** Yoğun fan-out: tek birimden sekiz birime, kilitli ve engelli kart yerleşimi. */
export function sampleDense(): Project {
  const p = createProject('Örnek yoğun fan-out');
  const h = new History(p);
  h.run('Örnek', (w) => {
    const hub = addUnit(w, { name: 'Ağ anahtarı' }, { x: 520, y: 360 });
    const cons = [1, 2, 3, 4, 5, 6].map((i) => addConnector(w, hub.id, { label: 'J' + i }));
    for (const c of cons) addPins(w, c.id, Array.from({ length: 8 }, (_, i) => ({ cavity: String(i + 1) })));
    const eth = GROUP_PROFILES[1];
    const H = createHarness(w, { code: 'W10', name: 'Ethernet dağıtım' });
    const pos = [[80, 40], [80, 300], [80, 620], [1000, 40], [1000, 300], [1000, 620], [520, 40], [520, 760]];
    pos.forEach(([x, y], i) => {
      const u = addUnit(w, { name: `Uç birim ${i + 1}` }, { x, y });
      w.layout(u.id, { x, y, pinned: true });
      const c = addConnector(w, u.id, { label: 'J1' });
      addPins(w, c.id, Array.from({ length: 4 }, (_, k) => ({ cavity: String(k + 1) })));
      const hubCon = cons[i % cons.length];
      const base = i < 6 ? 0 : 4;
      const hubPins = ['1', '2', '3', '4'].map((k) => pinId(p, hubCon.id, String(Number(k) + base)));
      applyGroup(w, hubPins, eth, String(i + 1), 'SW');
      applyGroup(w, ['1', '2', '3', '4'].map((k) => pinId(p, c.id, k)), eth, String(i + 1), 'U' + (i + 1));
      connectPairs(w, H.id, hubPins.map((hp, k) => ({ a: hp, b: pinId(p, c.id, String(k + 1)) })));
    });
  });
  return p;
}

/** Eski sürüm (.ulgen.json) örneği — biçimi bu teslimde varsayılmıştır (gerçek eski dosya sağlanmadı). */
export function sampleLegacyJson(): string {
  return JSON.stringify({
    ad: 'Eski Yada projesi (sentetik örnek)', projeNo: 'ULG-2024-17', surum: '0.9', notlar: 'aktarılmayacak alan örneği',
    birimler: [
      { kimlik: 'A', ad: 'Görev bilgisayarı', parcaNo: 'GB-100', x: 80, y: 80, renk: '#fff', konnektorler: [
        { etiket: 'J1', pinler: [{ no: 1, sinyal: 'TX+', tur: 'haberlesme' }, { no: 2, sinyal: 'TX-', tur: 'haberlesme' }, { no: 3, sinyal: '28V', tur: 'guc' }, { no: 4, sinyal: 'GND', tur: 'toprak' }, { no: 5, sinyal: 'YEDEK', tur: 'tanimsiz' }] }] },
      { kimlik: 'B', ad: 'Ekran', x: 600, y: 80, konnektorler: [
        { etiket: 'J1', pinler: [{ no: 1, sinyal: 'RX+', tur: 'haberlesme' }, { no: 2, sinyal: 'RX-', tur: 'haberlesme' }, { no: 3, sinyal: '28V', tur: 'guc' }, { no: 4, sinyal: 'GND', tur: 'toprak' }] }] },
    ],
    baglantilar: [
      { kaynak: 'A/J1/1', hedef: 'B/J1/1', kablaj: 'W1', awg: '24', renk: 'BEYAZ' },
      { kaynak: 'A/J1/2', hedef: 'B/J1/2', kablaj: 'W1', awg: '24', renk: 'MAVİ' },
      { kaynak: 'A/J1/3', hedef: 'B/J1/3', kablaj: 'W1', awg: '20', renk: 'KIRMIZI' },
      { kaynak: 'A/J1/4', hedef: 'B/J1/4', kablaj: 'W1', awg: '20', renk: 'SİYAH' },
      { kaynak: 'A/J1/1', hedef: 'B/J1/3', kablaj: 'W1' },
      { kaynak: 'A/J1/9', hedef: 'B/J1/4', kablaj: 'W1' },
    ],
  }, null, 2);
}

export const SAMPLE_PIN_TABLE = 'Pin\tSinyal\tTür\tYön\tProtokol\tKanal\tPolarite\tAkım (A)\n1\tTX+_1\tHaberleşme\tÇıkış\tRS-422\t1\t+\t\n2\tTX-_1\tHaberleşme\tÇıkış\tRS-422\t1\t-\t\n3\tRX+_1\tHaberleşme\tGiriş\tRS-422\t1\t+\t\n4\tRX-_1\tHaberleşme\tGiriş\tRS-422\t1\t-\t\n5\t28V\tGüç\tGiriş\t\t\t\t2,5\n6\t28V_RTN\tToprak\tÇıkış\t\t\t\t\n';

export function sampleList(): { key: string; name: string; make: () => Project }[] {
  return [
    { key: 'branched', name: 'Dallı kablaj W1 (4 dal, splice)', make: sampleBranched },
    { key: 'two', name: 'İki uçlu kablaj W2 ve yüzü eksik W3', make: sampleTwoEnded },
    { key: 'dense', name: 'Yoğun fan-out (8 uç)', make: sampleDense },
  ];
}

export function wireByCode(p: Project, code: string): Wire | undefined {
  const idx = indexOf(p);
  return Object.values(p.wires).find((w) => idx.wireCode(w) === code);
}
