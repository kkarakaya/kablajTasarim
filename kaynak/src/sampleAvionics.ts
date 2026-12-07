import { SEED_CATALOG } from './catalog/seed';
import { standardParts } from './catalog/families';
import { applyAutoConnect, planAutoConnect } from './model/autowire';
import { addConnector, addPins, addUnit, PinInput } from './model/commands';
import { createProject, newId } from './model/project';
import { History, Writer } from './model/tx';
import { Direction, Project, SignalKind, Unit } from './model/types';

/**
 * Kapsamlı örnek: genel bir insansız hava aracı aviyonik sistemi (gerçek bir programı temsil etmez).
 *
 * Haberleşme RS-422. Her birim pinlerini kendi bakış açısıyla adlandırır: TX+/TX− (verici, çıkış), RX+/RX− (alıcı, giriş).
 * İki uç aynı "bağ" adını (pairGroup, ör. FC-IMU) taşır. TX'in karşı uçtaki RX'e çaprazlanması kullanıcıya bırakılmaz:
 * Otomatik bağla bunu yön ve polariteden kendisi yapar; TX–TX, RX–RX ve ters polarite kural motorunca engellenir.
 * Üçten fazla uçlu bağlarda (PPS dağıtımı, test konnektöründeki izleme uçları) alıcının dinlediği verici "Kanal" alanında yazılıdır.
 *
 * Güç ve ayrık hatlar net adıyla eşleşir (aynı ad = aynı net). Göbek bağı harici sistem (GSE) arayüzüdür ve
 * dış ekipmanın bakış açısıyla tanımlanır; test konnektörü bakım bağlarını ve izleme uçlarını toplar.
 */

type Row = [signal: string, kind: SignalKind, dir?: Direction, extra?: Partial<PinInput>];
const TEST = { scope: 'test' as const };

/** Tam çift yönlü RS-422 bağı (bu birimin bakış açısıyla): TX± çıkış, RX± giriş. */
const rs = (link: string, prefix = '', extra: Partial<PinInput> = {}): Row[] => [
  [`${prefix}TX+`, 'comm', 'out', { protocol: 'RS-422', pairGroup: link, polarity: '+', ...extra }],
  [`${prefix}TX-`, 'comm', 'out', { protocol: 'RS-422', pairGroup: link, polarity: '-', ...extra }],
  [`${prefix}RX+`, 'comm', 'in', { protocol: 'RS-422', pairGroup: link, polarity: '+', ...extra }],
  [`${prefix}RX-`, 'comm', 'in', { protocol: 'RS-422', pairGroup: link, polarity: '-', ...extra }],
  [`${link}_SHLD`, 'shield', undefined, extra.scope ? TEST : {}],
];
/** Tek yönlü RS-422 verici (ör. PPS). */
const rsTx = (link: string, prefix: string): Row[] => [
  [`${prefix}+`, 'comm', 'out', { protocol: 'RS-422', pairGroup: link, polarity: '+' }],
  [`${prefix}-`, 'comm', 'out', { protocol: 'RS-422', pairGroup: link, polarity: '-' }],
];
/** RS-422 alıcı; `from` dinlenen verici birim (izleme ucu / çoklu alıcı). */
const rsRx = (link: string, prefix: string, from?: string, extra: Partial<PinInput> = {}): Row[] => [
  [`${prefix}+`, 'comm', 'in', { protocol: 'RS-422', pairGroup: link, polarity: '+', channel: from, ...extra }],
  [`${prefix}-`, 'comm', 'in', { protocol: 'RS-422', pairGroup: link, polarity: '-', channel: from, ...extra }],
];
const pwrIn = (net: string, rtn: string, a: number): Row[] => [[net, 'power', 'in', { currentA: a }], [rtn, 'ground']];
const pwrOut = (net: string, rtn: string): Row[] => [[net, 'power', 'out'], [rtn, 'ground']];

const P13 = { dev: 'cat_D3899920WB35PN', mate: 'cat_D3899926WB35SN', n: 13 };
const P37 = { dev: 'cat_D3899920WD35PN', mate: 'cat_D3899926WD35SN', n: 37 };
/** Güç connector'ları: #20 / #16 kontaklı 38999 III ekleme düzenleri (20 AWG güç wire'ı #22D kontağa girmez) */
const std = (dev: string, mate: string, n: number) => ({ dev: 'std_' + dev.replace(/[^A-Za-z0-9]/g, '_'), mate: 'std_' + mate.replace(/[^A-Za-z0-9]/g, '_'), n });
const PW3 = std('D38999/20WA98PN', 'D38999/26WA98SN', 3);   // shell 9, 3× #20
const PW6 = std('D38999/20WB98PN', 'D38999/26WB98SN', 6);   // shell 11, 6× #20
const PW10 = std('D38999/20WC98PN', 'D38999/26WC98SN', 10); // shell 13, 10× #20
const PW2H = std('D38999/20WB2PN', 'D38999/26WB2SN', 2);    // shell 11, 2× #16 (yüksek akım)
type Con = { label: string; part: { dev: string; mate: string; n: number }; note: string; rows: Row[] };

function unit(w: Writer, f: Partial<Unit> & { tag: string; name: string }, pos: { x: number; y: number }, cons: Con[]) {
  const u = addUnit(w, { manufacturer: 'Örnek', revision: 'A', role: 'avionics', ...f }, pos);
  for (const c of cons) {
    if (c.rows.length > c.part.n) throw new Error(`${f.tag}/${c.label}: ${c.rows.length} sinyal ${c.part.n} pin yuvasına sığmıyor`);
    const con = addConnector(w, u.id, { label: c.label, catalogPartId: c.part.dev, matingPartId: c.part.mate, note: c.note });
    const pins: PinInput[] = [];
    for (let k = 1; k <= c.part.n; k++) {
      const r = c.rows[k - 1];
      pins.push(r ? { cavity: String(k), signal: r[0], kind: r[1], direction: r[2], ...r[3] } : { cavity: String(k), signal: '', kind: 'unknown', state: 'open' });
    }
    addPins(w, con.id, pins);
  }
  return u;
}

export function sampleAvionics(): Project {
  const p = createProject('Örnek İHA aviyonik sistemi');
  p.number = 'ORG-2026-014';
  const h = new History(p);
  h.run('Örnek proje', (w) => {
    for (const c of SEED_CATALOG) if (c.id.startsWith('cat_D38999') || c.id.startsWith('cat_M39029')) w.put('catalog', c);
    const used = new Set([PW3, PW6, PW10, PW2H].flatMap((x) => [x.dev, x.mate]));
    for (const c of standardParts()) if (used.has(c.id)) w.put('catalog', c);
    const S: Record<string, string> = {};
    for (const [k, v] of Object.entries({ fm: 'Uçuş yönetimi', nav: 'Navigasyon', pwr: 'Güç', act: 'Tahrik', com: 'Haberleşme', gse: 'Yer destek ve test' })) { S[k] = newId('sub'); w.put('subsystems', { id: S[k], name: v }); }

    // --- Göbek bağı: harici sistem (GSE) arayüzü; pinler dış ekipmanın bakış açısıyla
    unit(w, { tag: 'UMB', name: 'Umbilical', role: 'umbilical', subsystemId: S.gse, partNumber: 'ORN-UMB-01' }, { x: 60, y: 60 }, [
      { label: 'J1', part: PW6, note: 'GSE harici 28 V besleme', rows: [...pwrOut('GSE_28V_A', 'GSE_RTN_A'), ...pwrOut('GSE_28V_B', 'GSE_RTN_B'), ['UMB_CHASSIS', 'shield']] },
      { label: 'J2', part: P37, note: 'GSE veri: uçuş bilgisayarı ve telemetri yer bağları (RS-422)', rows: [
        ...rs('FC-GSE', 'FC_'), ...rs('TLM-GSE', 'TLM_'),
        ['UMB_LOOP_OUT', 'discrete', 'in'], ['UMB_LOOP_RTN', 'discrete', 'out'], ['GSE_ARM_INHIBIT', 'discrete', 'out'], ['GSE_FC_RESET', 'discrete', 'out']] },
      { label: 'J3', part: P13, note: 'Yedek harici arayüz', rows: [] },
    ]);

    // --- Güç ünitesi
    unit(w, { tag: 'PSU', name: 'Güç Ünitesi', subsystemId: S.pwr, partNumber: 'ORN-PSU-280' }, { x: 60, y: 460 }, [
      { label: 'J1', part: PW6, note: 'Harici 28 V giriş (umbilical üzerinden)', rows: [...pwrIn('GSE_28V_A', 'GSE_RTN_A', 12), ...pwrIn('GSE_28V_B', 'GSE_RTN_B', 12)] },
      { label: 'J2', part: PW10, note: 'Çıkış A: FC-A, IMU, GNSS, ADC', rows: [...pwrOut('PSU_FC_28V_A', 'PSU_FC_RTN_A'), ...pwrOut('PSU_IMU_28V', 'PSU_IMU_RTN'), ...pwrOut('PSU_GNSS_28V', 'PSU_GNSS_RTN'), ...pwrOut('PSU_ADC_28V', 'PSU_ADC_RTN'), ['PSU_PWR_GOOD', 'discrete', 'out'], ['FC_PSU_INHIBIT', 'discrete', 'in']] },
      { label: 'J3', part: PW10, note: 'Çıkış B: FC-B, tahrik, telemetri; FC sağlık link’i (RS-422)', rows: [...pwrOut('PSU_FC_28V_B', 'PSU_FC_RTN_B'), ...pwrOut('PSU_CAS_28V', 'PSU_CAS_RTN'), ...pwrOut('PSU_TLM_28V', 'PSU_TLM_RTN'), ...rs('FC-PSU', '').slice(0, 4)] },
    ]);

    // --- Uçuş bilgisayarı
    unit(w, { tag: 'FC', name: 'Uçuş Bilgisayarı', subsystemId: S.fm, partNumber: 'ORN-FC-100' }, { x: 560, y: 300 }, [
      { label: 'J1', part: PW6, note: 'Çift beslemeli güç ve güç denetimi', rows: [...pwrIn('PSU_FC_28V_A', 'PSU_FC_RTN_A', 2.5), ...pwrIn('PSU_FC_28V_B', 'PSU_FC_RTN_B', 2.5), ['PSU_PWR_GOOD', 'discrete', 'in'], ['FC_PSU_INHIBIT', 'discrete', 'out']] },
      { label: 'J2', part: P37, note: 'Navigasyon RS-422: IMU, GNSS, ADC; GNSS PPS', rows: [...rs('FC-IMU', 'IMU_'), ...rs('FC-GNSS', 'GNSS_'), ...rs('FC-ADC', 'ADC_'), ...rsRx('PPS', 'PPS_RX')] },
      { label: 'J3', part: P37, note: 'Tahrik, telemetri ve güç sağlığı RS-422; ayrık denetim', rows: [...rs('FC-CAS', 'CAS_'), ...rs('FC-TLM', 'TLM_'), ...rs('FC-PSU', 'PSU_').slice(0, 4), ['FC_CAS_ENABLE', 'discrete', 'out'], ['CAS_FC_FAULT', 'discrete', 'in']] },
      { label: 'J4', part: P13, note: 'Göbek bağı: GSE bakım bağı ve güvenlik ayrıkları', rows: [...rs('FC-GSE', 'GSE_'), ['UMB_LOOP_OUT', 'discrete', 'out'], ['UMB_LOOP_RTN', 'discrete', 'in'], ['GSE_ARM_INHIBIT', 'discrete', 'in'], ['GSE_FC_RESET', 'discrete', 'in']] },
    ]);

    // --- Navigasyon
    unit(w, { tag: 'IMU', name: 'Ataletsel Ölçüm Birimi', subsystemId: S.nav, partNumber: 'ORN-IMU-30' }, { x: 1060, y: 40 }, [
      { label: 'J1', part: PW3, note: 'Güç', rows: pwrIn('PSU_IMU_28V', 'PSU_IMU_RTN', 0.8) },
      { label: 'J2', part: P13, note: 'FC veri link’i ve PPS senkron (RS-422)', rows: [...rs('FC-IMU'), ...rsRx('PPS', 'PPS_RX')] },
      { label: 'J3', part: P13, note: 'Bakım link’i (RS-422, test connector’a)', rows: rs('IMU-BKM', 'BKM_', TEST) },
    ]);
    unit(w, { tag: 'GNSS', name: 'Küresel Konumlandırma Sistemi', subsystemId: S.nav, partNumber: 'ORN-GNSS-12' }, { x: 1060, y: 360 }, [
      { label: 'J1', part: PW3, note: 'Güç', rows: pwrIn('PSU_GNSS_28V', 'PSU_GNSS_RTN', 0.5) },
      { label: 'J2', part: P13, note: 'FC veri link’i ve PPS çıkışı (RS-422)', rows: [...rs('FC-GNSS'), ...rsTx('PPS', 'PPS_TX')] },
      { label: 'J3', part: P13, note: 'Bakım link’i (RS-422, test connector’a)', rows: rs('GNSS-BKM', 'BKM_', TEST) },
    ]);
    unit(w, { tag: 'ADC', name: 'Hava Veri Bilgisayarı', subsystemId: S.nav, partNumber: 'ORN-ADC-7' }, { x: 1060, y: 680 }, [
      { label: 'J1', part: PW3, note: 'Güç', rows: pwrIn('PSU_ADC_28V', 'PSU_ADC_RTN', 0.6) },
      { label: 'J2', part: P13, note: 'FC veri link’i ve PPS senkron (RS-422)', rows: [...rs('FC-ADC'), ...rsRx('PPS', 'PPS_RX')] },
      { label: 'J3', part: P13, note: 'Bakım link’i (RS-422, test connector’a)', rows: rs('ADC-BKM', 'BKM_', TEST) },
    ]);

    // --- Telemetri
    unit(w, { tag: 'TLM', name: 'Telemetri', subsystemId: S.com, partNumber: 'ORN-TLM-8' }, { x: 1540, y: 160 }, [
      { label: 'J1', part: PW3, note: 'Güç', rows: pwrIn('PSU_TLM_28V', 'PSU_TLM_RTN', 1.5) },
      { label: 'J2', part: P13, note: 'FC veri link’i (RS-422)', rows: rs('FC-TLM') },
      { label: 'J3', part: P13, note: 'Yer telemetri link’i (RS-422, umbilical’a)', rows: rs('TLM-GSE', 'GSE_') },
    ]);

    // --- Kontrol tahrik sistemi ve servolar
    const srvRows: Row[] = [];
    for (let i = 1; i <= 4; i++) srvRows.push(...rs(`CAS-SRV${i}`, `SRV${i}_`));
    unit(w, { tag: 'CAS', name: 'Kontrol Tahrik Sistemi', subsystemId: S.act, partNumber: 'ORN-CAS-4' }, { x: 560, y: 860 }, [
      { label: 'J1', part: PW2H, note: 'Güç girişi (servo yükü dahil)', rows: pwrIn('PSU_CAS_28V', 'PSU_CAS_RTN', 9) },
      { label: 'J2', part: P13, note: 'FC link’i (RS-422) ve ayrık denetim', rows: [...rs('FC-CAS'), ['FC_CAS_ENABLE', 'discrete', 'in'], ['CAS_FC_FAULT', 'discrete', 'out'], ['GSE_ARM_INHIBIT', 'discrete', 'in']] },
      { label: 'J3', part: P37, note: 'Servo link’leri SRV1–SRV4 (RS-422)', rows: srvRows },
      { label: 'J4', part: PW10, note: 'Servo güç dağıtımı', rows: [1, 2, 3, 4].flatMap((i) => pwrOut(`CAS_SRV${i}_28V`, `CAS_SRV${i}_RTN`)) },
    ]);
    for (let i = 1; i <= 4; i++) {
      unit(w, { tag: `SRV${i}`, name: `Servo Eyleyici ${i}`, subsystemId: S.act, partNumber: 'ORN-SRV-2' }, { x: 60 + (i - 1) * 500, y: 1340 }, [
        { label: 'J1', part: PW3, note: 'Güç', rows: pwrIn(`CAS_SRV${i}_28V`, `CAS_SRV${i}_RTN`, 1.8) },
        { label: 'J2', part: P13, note: 'CAS link’i (RS-422)', rows: rs(`CAS-SRV${i}`) },
        { label: 'J3', part: PW3, note: 'Konum geri beslemesi (test connector’a)', rows: [[`SRV${i}_POS`, 'analog', 'out', TEST], [`SRV${i}_POS_RTN`, 'ground', undefined, TEST]] },
      ]);
    }

    // --- Test konnektörü: bakım bağları + izleme uçları (izlenen verici Kanal alanında)
    unit(w, { tag: 'TST', name: 'Test Connector', role: 'test', subsystemId: S.gse, partNumber: 'ORN-TST-37' }, { x: 60, y: 900 }, [
      { label: 'J1', part: P37, note: 'Bakım bağları (RS-422)', rows: [...rs('IMU-BKM', 'IMU_', TEST), ...rs('GNSS-BKM', 'GNSS_', TEST), ...rs('ADC-BKM', 'ADC_', TEST)] },
      { label: 'J2', part: P37, note: 'İzleme uçları: FC→IMU, FC→CAS, PPS (RS-422 alıcı); güç ve ayrık test noktaları', rows: [
        ...rsRx('FC-IMU', 'MON_FC_IMU', 'FC', TEST), ...rsRx('FC-CAS', 'MON_FC_CAS', 'FC', TEST), ...rsRx('PPS', 'MON_PPS', 'GNSS', TEST),
        ['GSE_ARM_INHIBIT', 'discrete', 'in', TEST], ['FC_CAS_ENABLE', 'discrete', 'in', TEST]] },
      { label: 'J3', part: PW10, note: 'Servo konum geri beslemeleri ve bara izleme', rows: [...[1, 2, 3, 4].flatMap((i) => [[`SRV${i}_POS`, 'analog', 'in', TEST], [`SRV${i}_POS_RTN`, 'ground', undefined, TEST]] as Row[]), ['GSE_28V_A', 'power', 'in', { ...TEST, func: 'Bara izleme' }]] },
    ]);
  });
  // Kablolama: RS-422 çaprazlaması ve aynı adlı netler tek tıkla
  const plan = planAutoConnect(p);
  h.run('Otomatik bağla', (w) => applyAutoConnect(w, plan));
  h.undoStack = []; h.redoStack = [];
  return p;
}
