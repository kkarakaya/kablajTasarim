import { JSX } from 'preact';
import { forwardRef } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';

type Props = Omit<JSX.HTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { value: string; onCommit: (v: string) => void };

/** Odaktayken yerel taslak tutan metin alanı. Değer Enter veya odak kaybında tek işlem olarak yazılır. */
export const Txt = forwardRef<HTMLInputElement, Props>(function Txt({ value, onCommit, onKeyDown, onFocus, onBlur, ...rest }, ref) {
  const [v, setV] = useState(value);
  const focused = useRef(false);
  const committed = useRef<string | null>(null);
  useEffect(() => { if (!focused.current) setV(value); }, [value]);
  const commit = () => {
    if (v !== value && v !== committed.current) { committed.current = v; onCommit(v); }
  };
  return (
    <input {...rest} ref={ref} value={v}
      onInput={(e) => setV((e.target as HTMLInputElement).value)}
      onFocus={(e) => { focused.current = true; committed.current = null; onFocus?.(e as any); }}
      onBlur={(e) => { focused.current = false; commit(); onBlur?.(e as any); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') { setV(value); committed.current = value; }
        onKeyDown?.(e as any);
      }} />
  );
});
