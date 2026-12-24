/** Sign in. On a brand-new install there is nobody to sign in as, so it leads to the first account. */

import { useQuery } from '@tanstack/react-query';
import { Link, Navigate, useRouter, useSearch } from '@tanstack/react-router';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AuthLayout } from '@/components/auth/AuthLayout';
import type { DetectionHandle } from '@/components/auth/Detection';
import { Button } from '@/components/ui/button';
import { PasswordField, TextField } from '@/components/ui/TextField';
import { useAuth } from '@/contexts/AuthContext';
import { describeError } from '@/lib/api-error';
import { unsavedEdits } from '@/lib/job-savers';
import { safeRedirect } from '@/lib/navigation';
import { plural } from '@/lib/plural';
import { firstUserQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { unsavedVerdicts } from '@/lib/verdict-savers';

export default function LoginPage() {
  const router = useRouter();
  const search = useSearch({ strict: false }) as { redirect?: string };
  const auth = useAuth();
  // Signing in resets this at once, while the page still shows for a moment.
  const [hadExpired] = useState(auth.hasExpired);
  const hasExpired = auth.hasExpired || hadExpired;
  const [unsaved] = useState(() => ({ edits: unsavedEdits(), verdicts: unsavedVerdicts() }));
  // When this check fails, signing in goes on as usual.
  const { data: isFirstUser } = useQuery(firstUserQuery);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const detection = useRef<DetectionHandle>(null);

  // Known only a moment after the page opens, when the server confirms a session from before.
  const isSignedIn = auth.user !== null && !isLoading;
  useEffect(() => {
    if (isSignedIn) router.history.replace(safeRedirect(search.redirect));
  }, [isSignedIn, router, search.redirect]);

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
      // Side by side, so that a slow answer does not take longer because of the boxes.
      await Promise.all([auth.login(email.trim(), password), detection.current?.find()]);
      // In place of this page, so that Back does not lead here.
      router.history.replace(safeRedirect(search.redirect));
    } catch (err) {
      detection.current?.clear();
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
    <AuthLayout title="Sign in to AnnotateANU" description="Continue to your projects and jobs." detection={detection}>
      {hasExpired && (
        <div role="status" className="mb-5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <p>Your session ended. Sign in again to continue.</p>
          {unsaved.edits + unsaved.verdicts > 0 && (
            <p className="mt-1 font-medium">
              {[unsaved.edits > 0 && plural(unsaved.edits, 'change'), unsaved.verdicts > 0 && plural(unsaved.verdicts, 'verdict')].filter(Boolean).join(' and ')} {unsaved.edits + unsaved.verdicts === 1 ? 'is' : 'are'} waiting to be saved. Keep this tab open.
            </p>
          )}
        </div>
      )}
      <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
        <TextField
          id="email"
          label="Email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="email"
          autoFocus
          className="h-[42px] sm:text-sm"
          data-part="Text field"
        />
        <PasswordField
          id="password"
          label="Password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          className="h-[42px] sm:text-sm"
          data-part="Text field"
        />
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <Button type="submit" className={cn('mt-3 h-[42px] w-full', isLoading && 'disabled:opacity-100')} isLoading={isLoading} data-part="Button">
          {isLoading ? 'Signing in' : 'Sign in'}
        </Button>
      </form>
      <p className="mt-[34px] text-sm text-gray-600">
        No account yet?{' '}
        <Link to="/register" className="font-medium text-brand-700 underline-offset-2 hover:underline" data-part="Link">
          Create one
        </Link>
      </p>
    </AuthLayout>
  );
}
