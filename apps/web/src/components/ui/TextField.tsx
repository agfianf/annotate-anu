import { useId, useState, type ComponentProps, type ReactNode } from 'react';
import { Check, Eye, EyeOff } from '@/components/ui/icons';
import { passwordRules } from '@/lib/password';
import { cn } from '@/lib/utils';

interface TextFieldProps extends ComponentProps<'input'> {
  label: string;
  hint?: ReactNode;
  /** What is wrong with the value. Shown under the field and read out with it. */
  error?: string;
  /** A control inside the right edge of the field. */
  trailing?: ReactNode;
}

/** A labelled input with its hint and its error. */
export function TextField({ label, hint, error, trailing, id, className, ...input }: TextFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const noteId = `${inputId}-note`;
  return (
    <div>
      <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium text-gray-800">
        {label}
      </label>
      <div className="relative">
        <input
          {...input}
          id={inputId}
          className={cn('field', trailing && 'pr-11', className)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? noteId : undefined}
        />
        {trailing}
      </div>
      {(error || hint) && (
        <p id={noteId} role={error ? 'alert' : undefined} className={cn('mt-1.5 text-sm', error ? 'text-red-700' : 'text-gray-600')}>
          {error || hint}
        </p>
      )}
    </div>
  );
}

interface PasswordFieldProps extends Omit<TextFieldProps, 'type' | 'trailing'> {
  /** List the rules for a new password and tick them off while typing. */
  showRules?: boolean;
}

export function PasswordField({ showRules, ...props }: PasswordFieldProps) {
  const [isVisible, setIsVisible] = useState(false);
  const password = String(props.value ?? '');
  return (
    <div>
      <TextField
        {...props}
        type={isVisible ? 'text' : 'password'}
        trailing={
          <button
            type="button"
            onClick={() => setIsVisible(!isVisible)}
            aria-label={isVisible ? 'Hide password' : 'Show password'}
            title={isVisible ? 'Hide password' : 'Show password'}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-2 text-gray-500 transition-colors hover:text-gray-900"
          >
            {isVisible ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
          </button>
        }
      />
      {showRules && (
        <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
          {passwordRules.map((rule) => {
            const isMet = rule.check(password);
            return (
              <li key={rule.id} className={cn('flex items-center gap-1.5', isMet ? 'text-success-700' : 'text-gray-600')}>
                {isMet ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <span className="mx-1 h-1 w-1 rounded-full bg-gray-400" aria-hidden="true" />
                )}
                {rule.label}
                {isMet && <span className="sr-only">, done</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
