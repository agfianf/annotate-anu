/** Create an account. The first one of an install becomes its administrator. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { Button } from '@/components/ui/button';
import { PasswordField, TextField } from '@/components/ui/TextField';
import { useAuth } from '@/contexts/AuthContext';
import { describeError } from '@/lib/api-error';
import { isPasswordValid } from '@/lib/password';
import { firstUserQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';

const ROLES = [
  { id: 'annotator', name: 'Annotator', detail: 'Marks images in jobs' },
  { id: 'member', name: 'Member', detail: 'Creates and runs projects' },
] as const;

type Field = 'email' | 'username' | 'full_name' | 'password' | 'confirm_password';
type Values = Record<Field, string>;

const EMPTY: Values = { email: '', username: '', full_name: '', password: '', confirm_password: '' };

function validate(values: Values): Partial<Values> {
  const errors: Partial<Values> = {};
  if (!values.full_name.trim()) errors.full_name = 'Enter your name.';
  if (!/^\S+@\S+\.\S+$/.test(values.email.trim())) errors.email = 'Enter an email address, like name@example.com.';
  if (!/^[a-zA-Z0-9_]{3,}$/.test(values.username.trim())) {
    errors.username = 'Use 3 or more letters, digits or underscores.';
  }
  if (!isPasswordValid(values.password)) errors.password = 'The password does not meet all the rules below.';
  if (values.confirm_password !== values.password) errors.confirm_password = 'The passwords are not the same.';
  return errors;
}

export default function RegisterPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { register } = useAuth();
  const { data: isFirstUser, isPending } = useQuery(firstUserQuery);

  const [values, setValues] = useState(EMPTY);
  const [role, setRole] = useState<(typeof ROLES)[number]['id']>('annotator');
  const [errors, setErrors] = useState<Partial<Values>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isWaiting, setIsWaiting] = useState(false);

  const field = (name: Field) => ({
    id: name,
    value: values[name],
    error: errors[name],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      setValues({ ...values, [name]: event.target.value });
      if (errors[name]) setErrors({ ...errors, [name]: undefined });
    },
  });

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const found = validate(values);
    setErrors(found);
    setFailure(null);
    const firstWrong = (Object.keys(EMPTY) as Field[]).find((name) => found[name]);
    if (firstWrong) {
      document.getElementById(firstWrong)?.focus();
      return;
    }

    setIsLoading(true);
    try {
      const user = await register({
        ...values,
        email: values.email.trim(),
        username: values.username.trim(),
        full_name: values.full_name.trim(),
        ...(isFirstUser ? {} : { role }),
      });
      queryClient.setQueryData(firstUserQuery.queryKey, false);
      if (user.is_active) void navigate({ to: '/dashboard' });
      else setIsWaiting(true);
    } catch (err) {
      setFailure(describeError(err));
    } finally {
      setIsLoading(false);
    }
  };

  const signInLink = (
    <Link to="/login" className="font-semibold text-emerald-700 underline-offset-2 hover:underline">
      Sign in
    </Link>
  );

  if (isWaiting) {
    return (
      <AuthLayout title="Your account waits for approval">
        <p className="text-gray-700">
          An administrator has to approve <strong className="font-semibold">{values.email.trim()}</strong> first. Ask
          them to open Users in AnnotateANU. After that you can sign in with your new password.
        </p>
        <p className="mt-6 text-sm">{signInLink}</p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={isFirstUser ? 'Set up AnnotateANU' : 'Create an account'}
      description={
        isPending ? (
          <span className="skeleton block h-5 w-64" />
        ) : isFirstUser ? (
          'Nobody has an account here yet. Yours becomes the administrator, who approves everyone after you.'
        ) : (
          'An administrator approves new accounts before their first sign-in.'
        )
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <TextField label="Full name" autoComplete="name" autoFocus {...field('full_name')} />
        <TextField label="Email" type="email" autoComplete="email" {...field('email')} />
        <TextField label="Username" autoComplete="username" autoCapitalize="none" {...field('username')} />
        {isFirstUser === false && (
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-gray-800">I am here as</legend>
            <div className="grid grid-cols-2 gap-3">
              {ROLES.map(({ id, name, detail }) => (
                <label
                  key={id}
                  className={cn(
                    'cursor-pointer rounded-lg border p-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-emerald-600',
                    role === id ? 'border-emerald-600 bg-emerald-50' : 'border-gray-300 bg-white hover:border-emerald-400'
                  )}
                >
                  <input
                    type="radio"
                    name="role"
                    value={id}
                    checked={role === id}
                    onChange={() => setRole(id)}
                    className="sr-only"
                  />
                  <span className="block text-sm font-semibold text-gray-900">{name}</span>
                  <span className="block text-xs text-gray-600">{detail}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <PasswordField label="Password" autoComplete="new-password" showRules {...field('password')} />
        <PasswordField label="Password again" autoComplete="new-password" {...field('confirm_password')} />
        {failure && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {failure}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" isLoading={isLoading} disabled={isPending}>
          Create account
        </Button>
      </form>
      {!isFirstUser && <p className="mt-6 text-center text-sm text-gray-700">Already have an account? {signInLink}</p>}
    </AuthLayout>
  );
}
