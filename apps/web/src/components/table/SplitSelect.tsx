import type { Split } from './types';

interface SplitSelectProps {
  value: Split;
  onChange: (split: Split) => void;
  disabled?: boolean;
  label: string;
}

export default function SplitSelect({ value, onChange, disabled, label }: SplitSelectProps) {
  return (
    <select
      aria-label={label}
      className="field !w-auto !py-1.5 text-sm"
      value={value ?? ''}
      disabled={disabled}
      onChange={(event) => onChange((event.target.value || null) as Split)}
    >
      <option value="">No split</option>
      <option value="train">Train</option>
      <option value="val">Validation</option>
      <option value="test">Test</option>
    </select>
  );
}
