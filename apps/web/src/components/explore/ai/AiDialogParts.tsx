import { Link } from '@tanstack/react-router';
import { Choice } from '@/components/ui/Choice';
import { buttonVariants } from '@/components/ui/button-variants';
import { Cpu } from '@/components/ui/icons';
import { EmptyState } from '@/components/ui/PageState';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { useAuth } from '@/contexts/AuthContext';
import { percent } from '@/lib/format';
import type { AvailableModel } from '@/types/byom';

/** Shown instead of the settings when no registered model can do the job. The text says how to add one, which only admins can. */
export function NoModel({ title, children }: { title: string; children: string }) {
  const isAdmin = useAuth().user?.role === 'admin';
  return (
    <EmptyState
      icon={Cpu}
      title={title}
      className="py-6"
      action={
        isAdmin && (
          <Link to="/dashboard/models" className={buttonVariants()}>
            Go to Models
          </Link>
        )
      }
    >
      {isAdmin ? children : 'Ask an admin to add one.'}
    </EmptyState>
  );
}

interface ModelSelectProps {
  models: AvailableModel[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}

export function ModelSelect({ models, value, onChange, disabled }: ModelSelectProps) {
  return <Choice isField label="Model" value={value} onChange={onChange} disabled={disabled} options={models.map(({ id, name }) => ({ value: id, name }))} />;
}

interface RunProgressProps {
  label: string;
  done: number;
  total: number;
  failed: number;
}

export function RunProgress({ label, done, total, failed }: RunProgressProps) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-3 text-sm text-gray-700">
        <span>{label}</span>
        <span className="type-figure text-gray-900">
          {done.toLocaleString()} of {total.toLocaleString()}
        </span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuenow={percent(done, total)} aria-valuemin={0} aria-valuemax={100}>
        <ProgressBar done={done} total={total} />
      </div>
      {failed > 0 && <p className="mt-1.5 text-sm text-red-700">{failed.toLocaleString()} failed</p>}
    </div>
  );
}

export function RunError({ children }: { children: string }) {
  return (
    <p role="alert" className="text-sm text-red-700">
      {children}
    </p>
  );
}
