const P: Record<string, string> = {
  search: 'M7 12.5a5.5 5.5 0 1 1 0-11 5.5 5.5 0 0 1 0 11Zm4-1.5 4 4',
  plus: 'M8 3v10M3 8h10',
  save: 'M3 2h8l2 2v10H3zM5 2v4h6V2M5 14v-4h6v4',
  open: 'M2 4h4l1.5 1.5H14v8H2z',
  side: 'M2 3h12v10H2zM6 3v10',
  fit: 'M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4',
  focus: 'M8 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6ZM8 1v2M8 13v2M1 8h2M13 8h2',
  back: 'M6 4 2 8l4 4M2 8h12',
  zin: 'M8 3v10M3 8h10',
  zout: 'M3 8h10',
  link: 'M6.5 9.5l3-3M5 11l-1 1a2.1 2.1 0 0 1-3-3l2.5-2.5a2.1 2.1 0 0 1 3 0M11 5l1-1a2.1 2.1 0 0 1 3 3l-2.5 2.5a2.1 2.1 0 0 1-3 0',
  doc: 'M4 1h6l3 3v11H4zM10 1v3h3',
  trace: 'M2 8h3l2-4 2 8 2-4h3',
  warn: 'M8 2 15 14H1zM8 6v4M8 12v.5',
  close: 'M3 3l10 10M13 3 3 13',
  down: 'M4 6l4 4 4-4',
  layout: 'M2 2h5v5H2zM9 2h5v3H9zM9 7h5v7H9zM2 9h5v5H2z',
  grid: 'M2 2h12v12H2zM6 2v12M10 2v12M2 6h12M2 10h12',
  undo: 'M5 3 2 6l3 3M2 6h8a4 4 0 0 1 0 8H7',
  redo: 'M11 3l3 3-3 3M14 6H6a4 4 0 0 0 0 8h3',
  map: 'M1 3l4.5-1.5 5 1.5L15 1.5v11.5l-4.5 1.5-5-1.5L1 14.5zM5.5 1.5v11.5M10.5 3v11.5',
};
/** Demet işareti: üç iletkenli kablo demeti bir "D" çizer; sarı şerit kablo bağı. */
export function Logo({ s = 32 }: { s?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 64 64" aria-hidden="true" style="flex:none">
      <defs><linearGradient id="demet-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2E66E6" /><stop offset="1" stop-color="#173A96" /></linearGradient></defs>
      <rect width="64" height="64" rx="15" fill="url(#demet-g)" />
      <path d="M17 12 V52 H28 A20 20 0 0 0 28 12 Z" fill="none" stroke="#FFFFFF" stroke-width="3.4" stroke-linejoin="round" />
      <path d="M22.5 17.5 V46.5 H28 A14.5 14.5 0 0 0 28 17.5 Z" fill="none" stroke="#9EC1FF" stroke-width="3.4" stroke-linejoin="round" />
      <path d="M28 23 V41 A9 9 0 0 0 28 23 Z" fill="none" stroke="#FFFFFF" stroke-width="3.4" stroke-linejoin="round" />
      <rect x="13" y="29" width="16" height="6" rx="2" fill="#FFC53D" />
    </svg>
  );
}

export function Icon({ n, s = 16 }: { n: string; s?: number }) {
  return <svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={P[n] ?? ''} /></svg>;
}
