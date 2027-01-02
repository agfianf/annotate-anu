import { Choice } from '@/components/ui/Choice';
import type { Split } from './types';

interface SplitSelectProps {
  value: Split;
  onChange: (split: Split) => void;
  disabled?: boolean;
  label: string;
}

const SPLITS = [
  { value: '', name: 'No split' },
  { value: 'train', name: 'Train' },
  { value: 'val', name: 'Validation' },
  { value: 'test', name: 'Test' },
];

export default function SplitSelect({ value, onChange, disabled, label }: SplitSelectProps) {
  return (
    <Choice label={label} value={value ?? ''} disabled={disabled} onChange={(split) => onChange((split || null) as Split)} options={SPLITS} />
  );
}
