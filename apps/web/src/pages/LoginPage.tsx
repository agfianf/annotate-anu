/** Sign in. On a brand-new install there is nobody to sign in as, so it leads to the first account. */

import { useQuery } from '@tanstack/react-query';
import { Link, Navigate, useRouter, useSearch } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { Button } from '@/components/ui/button';
import { PasswordField, TextField } from '@/components/ui/TextField';
import { useAuth } from '@/contexts/AuthContext';
import { describeError } from '@/lib/api-error';
import { unsavedEdits } from '@/lib/job-savers';
import { safeRedirect } from '@/lib/navigation';
import { plural } from '@/lib/plural';
import { firstUserQuery } from '@/lib/queries';

export default function LoginPage() {
  const router = useRouter();
  const search = useSearch({ strict: false }) as { redirect?: string };
  const { login, hasExpired } = useAuth();
  const [unsaved] = useState(() => unsavedEdits());
  // When this check fails, signing in goes on as usual.
  const { data: isFirstUser } = useQuery(firstUserQuery);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  if (isFirstUser) return <Navigate to="/register" replace />;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!email.trim() || !password) {
      setError('Enter your email and your password.');
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      await login(email.trim(), password);
      router.history.push(safeRedirect(search.redirect));
    } catch (err) {
      const reason = describeError(err);
      // The server uses these words for new accounts that wait for approval, too.
      setError(
        reason === 'Account is deactivated'
          ? 'This account is not active. If it is new, an administrator has to approve it first.'
          : reason
      );
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout title="Sign in" description="Continue to your projects and jobs.">
      {hasExpired && (
        <div role="status" className="mb-5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <p>Your session ended. Sign in again to continue.</p>
          {unsaved > 0 && (
            <p className="mt-1 font-medium">
              {plural(unsaved, 'change')} {unsaved === 1 ? 'is' : 'are'} waiting to be saved. Keep this tab open.
            </p>
          )}
        </div>
      )}
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <TextField
          id="email"
          label="Email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="email"
          autoFocus
        />
        <PasswordField
          id="password"
          label="Password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
        />
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" isLoading={isLoading}>
          Sign In
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-gray-700">
        No account yet?{' '}
        <Link to="/register" className="font-semibold text-emerald-700 underline-offset-2 hover:underline">
          Create one
        </Link>
      </p>
    </AuthLayout>
  );
}
