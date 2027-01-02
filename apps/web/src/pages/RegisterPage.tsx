/** Create an account. The first one of an install becomes its administrator. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useRef, useState, type FormEvent } from 'react';
import { AuthLayout } from '@/components/auth/AuthLayout';
import type { DetectionHandle } from '@/components/auth/Detection';
import { Button } from '@/components/ui/button';
import { PasswordField, TextField } from '@/components/ui/TextField';
import { useAuth } from '@/contexts/AuthContext';
import { usePageTitle } from '@/hooks/usePageTitle';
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
  usePageTitle('Create account');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { register } = useAuth();
  const firstUser = useQuery(firstUserQuery);

  const [values, setValues] = useState(EMPTY);
  const [role, setRole] = useState<(typeof ROLES)[number]['id']>('annotator');
  const [errors, setErrors] = useState<Partial<Values>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isWaiting, setIsWaiting] = useState(false);
  const detection = useRef<DetectionHandle>(null);

  // Registering empties the cache, and the form must not change under the boxes while the page still shows.
  const [wasFirstUser, setWasFirstUser] = useState<boolean>();
  const isFirstUser = isLoading ? wasFirstUser : firstUser.data;
  const isPending = firstUser.isPending && !isLoading;

  const field = (name: Field) => ({
    id: name,
    'data-part': 'Text field',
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
    setWasFirstUser(firstUser.data);
    try {
      const account = {
        ...values,
        email: values.email.trim(),
        username: values.username.trim(),
        full_name: values.full_name.trim(),
        ...(isFirstUser ? {} : { role }),
      };
      const [user] = await Promise.all([register(account), detection.current?.find()]);
      queryClient.setQueryData(firstUserQuery.queryKey, false);
      if (user.is_active) {
        void navigate({ to: '/dashboard' });
      } else {
        // The next page has the same frame, and nothing in it is looked for.
        detection.current?.clear();
        setIsWaiting(true);
      }
    } catch (err) {
      detection.current?.clear();
      setFailure(describeError(err));
      setIsLoading(false);
    }
  };

  const signInLink = (
    <Link to="/login" className="font-medium text-brand-700 underline-offset-2 hover:underline" data-part="Link">
      Sign in
    </Link>
  );

  if (isWaiting) {
    return (
      <AuthLayout title="Your account waits for approval">
        <p className="text-sm text-gray-700">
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
      detection={detection}
      isWide
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <TextField label="Full name" autoComplete="name" autoFocus {...field('full_name')} />
          <TextField label="Username" autoComplete="username" autoCapitalize="none" {...field('username')} />
        </div>
        <TextField label="Email" type="email" autoComplete="email" {...field('email')} />
        {isFirstUser === false && (
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-gray-800">I am here as</legend>
            <div className="grid grid-cols-2 gap-3" data-part="Choice">
              {ROLES.map(({ id, name, detail }) => (
                <label
                  key={id}
                  className={cn(
                    'cursor-pointer rounded-xs border p-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-600',
                    role === id ? 'border-brand-600 bg-brand-50' : 'border-(--control-line) bg-white hover:border-brand-300'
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
                  <span className="type-name block text-gray-900">{name}</span>
                  <span className="block text-xs text-gray-600">{detail}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <PasswordField label="Password" autoComplete="new-password" showRules {...field('password')} />
        <PasswordField label="Password again" autoComplete="new-password" {...field('confirm_password')} />
        {failure && (
          <p role="alert" className="rounded-xs bg-red-50 px-3 py-2 text-sm text-red-700">
            {failure}
          </p>
        )}
        <Button
          type="submit"
          className={cn('mt-2 w-full', isLoading && 'disabled:opacity-100')}
          isLoading={isLoading}
          disabled={isPending}
          data-part="Button"
        >
          {isLoading ? 'Creating account' : 'Create account'}
        </Button>
      </form>
      {!isFirstUser && <p className="mt-8 text-sm text-gray-600">Already have an account? {signInLink}</p>}
    </AuthLayout>
  );
}
