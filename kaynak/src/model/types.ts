// Demet proje veri modeli. Tüm varlıklar kararlı kimliklerle (id) saklanır.
// Kullanıcıya görünen adlar (tag, label, code) değiştirilebilir; bağlantılar daima id ile kurulur.

export const FORMAT = 'demet.project';
export const FORMAT_VERSION = 1;

export type Id = string;

/** Eksik sayısal değer `null`, sıfır `0` olarak saklanır. */
export type Num = number | null;

export interface Quantity { value: Num; unit: string }

export type SignalKind = 'comm' | 'power' | 'ground' | 'discrete' | 'shield' | 'analog' | 'unknown';
export type PinState = 'open' | 'reserved' | 'nc';
export type Direction = 'in' | 'out' | 'bidir' | 'unknown';

export interface Pin {
  id: Id;
  connectorId: Id;
  cavity: string;
  signal: string;
  kind: SignalKind;
  state: PinState;
  direction?: Direction;
  protocol?: string;
  channel?: string;
  pairGroup?: string;
  polarity?: '+' | '-' | '';
  voltageMin?: Num;
  voltageMax?: Num;
  currentA?: Num;
  func?: string;
  /** 'operational' (işletim) veya 'test' bağlantısı */
  scope?: 'operational' | 'test';
  source?: string;
}

export interface Connector {
  id: Id;
  unitId: Id;
  label: string;
  /** Ekli dosyalar (datasheet, çizim) — Project.files kimlikleri */
  attachments?: Id[];
  /** Device side katalog parçası */
  catalogPartId?: Id;
  /** Harness mating part’ı (harness tarafı) */
  matingPartId?: Id;
  note?: string;
  sourceRef?: string;
}

export interface Unit {
  id: Id;
  tag: string;
  name: string;
  /** Ekli dosyalar (datasheet, ICD, çizim) — Project.files kimlikleri */
  attachments?: Id[];
  /** avionics: aviyonik unit · umbilical: umbilical (harici sistem arayüzü) · test: test connector */
  role?: 'avionics' | 'umbilical' | 'test';
  subsystemId?: Id;
  model?: string;
  partNumber?: string;
  manufacturer?: string;
  revision?: string;
  datasheet?: string;
  requirementIds?: Id[];
  templateRef?: { templateId: Id; rev: number };
  sourceRef?: string;
}

export interface Subsystem { id: Id; name: string }

export interface Harness {
  id: Id;
  code: string;
  name: string;
  partNumber?: string;
  drawingNo?: string;
  revision?: string;
  status: 'draft' | 'released';
  approval?: { by: string; date: string; revision: string; modelHash: string };
  notes?: string[];
}

/** Harness’ın bir ucu (branch). Cihaz connector’ıne harness mating part’ıyla bağlanır. */
export interface HarnessEnd {
  id: Id;
  harnessId: Id;
  connectorId: Id;
  branchCode: string;
  harnessLabel?: string;
  matingPartId?: Id;
  branchLengthMm?: Num;
  lengthSource?: string;
}

export interface Splice { id: Id; harnessId: Id; code: string; partId?: Id }

export interface Net { id: Id; label: string; kind: SignalKind }

export type End =
  | { kind: 'pin'; unitId: Id; connectorId: Id; pinId: Id }
  | { kind: 'splice'; harnessId: Id; spliceId: Id };

/** Fiziksel wire segmenti. Elektriksel net kimliği segmentlerden bağımsız taşınır. */
export interface Wire {
  id: Id;
  harnessId: Id;
  number: number;
  netId: Id;
  a: End;
  b: End;
  wireType?: string;
  gauge?: string;
  color?: string;
  lengthMm?: Num;
  lengthSource?: string;
  bundleId?: Id;
}

export interface FaceCavity { cavity: string; x: number; y: number }

/** Katalog parçasına gömülü dosya (datasheet, görünüm). Parçayla birlikte kütüphanede ve proje anlık görüntüsünde taşınır. */
export interface CatalogFile {
  name: string;
  mime: string;
  size: number;
  /** base64 */
  data: string;
  addedAt: string;
  /** Görsel ya da PDF ilk sayfa boyutu (yalnız en-boy oranı için) */
  w?: number;
  h?: number;
}
/** Connector görünüm dosyası: ön yüz (eşleşme yüzü) ya da arka yüz (kablo girişi). PDF, PNG veya JPEG. */
export interface CatalogView extends CatalogFile { side: 'front' | 'rear' }

export interface CatalogPart {
  id: Id;
  partNumber: string;
  revision: string;
  name: string;
  family?: string;
  series?: string;
  shell?: string;
  insert?: string;
  contactSize?: string;
  pinCount?: Num;
  keying?: string;
  termination?: string;
  gender?: 'pin' | 'socket' | '';
  /** plug (fiş) | receptacle (priz) — gövde tipi */
  shellType?: 'plug' | 'receptacle';
  /** Mount: wall, jam-nut, free (in-line), box, cable */
  mount?: string;
  /** Kontağın kabul ettiği wire aralığı (AWG) */
  awgMin?: number;
  awgMax?: number;
  manufacturer?: string;
  datasheetId?: Id;
  /** Gömülü datasheet (PDF ya da görsel) */
  datasheet?: CatalogFile;
  /** Ön / arka görünüm dosyaları. Teknik resimde connector önden görünümünde kullanılır. */
  views?: CatalogView[];
  kind: 'connector' | 'contact' | 'wire' | 'splice' | 'backshell' | 'device';
  contactsIncluded?: boolean;
  contactPartId?: Id;
  /** Eş parçalar (birden çok alternatif). Ters yön de geçerlidir: B, A'yı listeliyorsa A–B eştir. */
  matingPartIds?: Id[];
  face?: { view: 'mating' | 'rear'; cavities: FaceCavity[] };
  verification: {
    partNumber: 'verified' | 'unverified';
    mating: 'verified' | 'unverified' | 'none';
    contactLimit: 'verified' | 'unverified';
    face: 'verified' | 'unverified' | 'none';
  };
  source: { document: string; revision?: string; section?: string; page?: string; approval?: string };
  catalogPackage?: string;
}

export interface RuleException { id: Id; ruleId: string; scope: Id[]; reason: string; approvedBy?: string }
export interface RulePack {
  id: string;
  version: number;
  name: string;
  references: { standard: string; scope: string; approval?: string; /** Ekli belge (PDF vb.), Project.files kimliği */ fileId?: Id }[];
  maxTerminationsPerCavity: number;
  ampacity: { gauge: string; maxA: number; source: string; /** Bu sınırın geçerli olduğu en büyük wire uzunluğu (m); yoksa uzunluk sınırı yok */ maxLengthM?: number }[];
  exceptions: RuleException[];
  /** Kurum wire varsayılanları: hat türüne göre tip/gauge/renk. Kullanıcı wire başına girmek zorunda kalmaz. */
  wireDefaults?: Partial<Record<SignalKind, WireDefault>>;
  /**
   * Kural listesi (2.x, kaan kararı: tamamen düzenlenebilir). Yoksa yerleşik kuralların tümü varsayılan kod/ad/açıklama ile geçerlidir.
   * Listede olmayan yerleşik kural silinmiş sayılır ve denetlenmez. `id` kararlıdır; görünen `code` değiştirilebilir.
   */
  rules?: RuleDef[];
}
/** Kural koşulu: iki uç hat türü ve isteğe bağlı protokol (uç sırası önemsiz). */
export interface RuleWhen { aKind: SignalKind | 'any'; bKind: SignalKind | 'any'; protocol?: string }
/**
 * Kural tanımı. Yerleşik kuralda `id` = iç kural kimliği (R-KIND…), diğerleri kullanıcı kuralıdır.
 * `when`: yerleşik kuralda kapsam (yalnız koşula uyan iki pin arası bulgu kalır); kullanıcı kuralında tetikleyici.
 * `verdict`: düzey; yoksa yerleşik kuralda kuralın kendi düzeyi, kullanıcı kuralında İncele.
 */
export interface RuleDef {
  id: string;
  code: string;
  name: string;
  description: string;
  when?: RuleWhen;
  verdict?: 'block' | 'review';
}
export interface WireDefault { wireType: string; gauge: string; color: string; colorMinus?: string }

export interface Requirement { id: Id; code: string; text: string; source?: string; links: Id[] }

export interface UnitTemplate {
  id: Id;
  rev: number;
  name: string;
  savedAt: string;
  unit: Omit<Unit, 'id' | 'templateRef'>;
  connectors: { key: string; label: string; catalogPartId?: Id; matingPartId?: Id; pins: Omit<Pin, 'id' | 'connectorId'>[] }[];
  catalogSnapshot: CatalogPart[];
  documents: string[];
}

/** Kart konumu; w/h = kullanıcının kenardan tutarak verdiği kart genişliği / en az yüksekliği (px, yalnız çizim katmanı) */
export interface UnitLayout { x: number; y: number; pinned?: boolean; w?: number; h?: number }
/** Elle verilen hat güzergâhı (görünüm:kenar anahtarı → dik açılı nokta listesi, port uçları dahil) */
export type ManualRoute = { x: number; y: number }[];
/** Yalnız çizim katmanı: elle güzergâh, etiket kayması, connector tarafı. Model anlamını değiştirmez. */
export interface ViewLayout {
  routes?: Record<string, ManualRoute>;
  labels?: Record<string, { dx: number; dy: number }>;
  /** Connector port tarafı: -1 sol, 1 sağ; yoksa otomatik (karşı uca göre) */
  sides?: Record<Id, 1 | -1>;
  /**
   * Connector satırı üstündeki ek boşluk (px), anahtar `görünüm:connectorId`. “Dönüşleri azalt” bununla kartı uzatır ve
   * connector'ı karşı connector'la aynı yüksekliğe getirir. Yalnız çizim katmanı.
   */
  rowGap?: Record<string, number>;
  /**
   * Port konumu: connector satırının üstünden uzaklık (px), anahtar `görünüm:kenar|connectorId`. Bir taraftaki tüm portların
   * kaydı varsa portlar bu konumlarda durur (satır gerektiği kadar uzar); yoksa satır ortasına dizilir. Yalnız çizim katmanı.
   */
  portOff?: Record<string, number>;
  /** Denetim panelinde “çözüldü” işaretlenen bulgular: anahtar `findingKey` → tarih. Sayılara girmez. */
  resolved?: Record<string, string>;
  /**
   * Çizim bayrakları: snap = 16 px ızgaraya yapıştırma (ekran, dışa aktarım ve PDF aynı ızgarayı kullanır);
   * hideConnectors = kartlar yalnız ad gösterir; hideBranches = kablaj haritasında branch adları gizli;
   * alignSplices = splice/hub portları karşı connector portuyla aynı yükseklikte (“Dönüşleri azalt” açar).
   */
  flags?: { snap?: boolean; hideConnectors?: boolean; hideBranches?: boolean; alignSplices?: boolean };
}
export type ViewLayoutKind = keyof ViewLayout;

export interface Project {
  format: typeof FORMAT;
  version: number;
  id: Id;
  name: string;
  number: string;
  revision: string;
  createdAt: string;
  modelRev: number;
  subsystems: Record<Id, Subsystem>;
  units: Record<Id, Unit>;
  connectors: Record<Id, Connector>;
  pins: Record<Id, Pin>;
  harnesses: Record<Id, Harness>;
  harnessEnds: Record<Id, HarnessEnd>;
  splices: Record<Id, Splice>;
  nets: Record<Id, Net>;
  wires: Record<Id, Wire>;
  catalog: Record<Id, CatalogPart>;
  templates: Record<Id, UnitTemplate>;
  requirements: Record<Id, Requirement>;
  /** Gömülü dosyalar (datasheet vb.). Proje dosyasıyla taşınır. */
  files: Record<Id, Attachment>;
  rulePack: RulePack;
  layout: { units: Record<Id, UnitLayout>; nodes?: Record<Id, { x: number; y: number }> } & ViewLayout;
  settings: { importMappings: Record<string, Record<string, string>>; logoDataUrl?: string; sheetTemplate?: string };
  importLog?: { from: string; at: string; warnings: string[] }[];
}

export interface Attachment { id: Id; name: string; mime: string; size: number; data: string; addedAt: string }

export type Collection =
  | 'files'
  | 'subsystems' | 'units' | 'connectors' | 'pins' | 'harnesses' | 'harnessEnds'
  | 'splices' | 'nets' | 'wires' | 'catalog' | 'templates' | 'requirements';

export const COLLECTIONS: Collection[] = [
  'files',
  'subsystems', 'units', 'connectors', 'pins', 'harnesses', 'harnessEnds',
  'splices', 'nets', 'wires', 'catalog', 'templates', 'requirements',
];

export const KIND_LABEL: Record<SignalKind, string> = {
  comm: 'Comm', power: 'Power', ground: 'Ground/Return', discrete: 'Discrete',
  shield: 'Shield/Drain', analog: 'Analog', unknown: 'Unknown',
};
export const STATE_LABEL: Record<PinState | 'connected', string> = {
  open: 'Open', reserved: 'Reserved', nc: 'NC', connected: 'Connected',
};
