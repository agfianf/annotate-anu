import { useEffect, useRef, useState } from 'react';
import { SearchField as Field } from '@/components/ui/SearchField';

interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  className?: string;
}

/** Keeps what is being typed to itself and hands it on after 300 ms of rest, so that a keystroke draws this field again and not the gallery. */
export function SearchField({ value, onChange, ...field }: SearchFieldProps) {
  const [draft, setDraft] = useState(value);
  const [lastValue, setLastValue] = useState(value);
  const timer = useRef<number | undefined>(undefined);

  // The search can also change from outside: a removed chip, "Clear filters", a link with a view.
  if (value !== lastValue) {
    setLastValue(value);
    setDraft(value);
  }
  useEffect(() => () => window.clearTimeout(timer.current), [value]);

  const commit = (next: string) => {
    setDraft(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onChange(next), next ? 300 : 0);
  };
  return <Field value={draft} onChange={commit} {...field} />;
}
