/** The signed-in person's account: name, password and access tokens. */

import { useState, type FormEvent, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import { AccessTokens } from '@/components/AccessTokens';
import { Button } from '@/components/ui/button';
import { PageBody, PageHeader } from '@/components/ui/PageHeader';
import { PasswordField, TextField } from '@/components/ui/TextField';
import { useAuth } from '@/contexts/AuthContext';
import { authApi } from '@/lib/api-client';
import { describeError } from '@/lib/api-error';
import { formatDate } from '@/lib/format';
import { isPasswordValid } from '@/lib/password';
import { USER_ROLES } from '@/lib/roles';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="surface p-5 sm:p-6">
      <h2 className="mb-4 text-base font-semibold text-gray-900">{title}</h2>
      {children}
    </section>
  );
}

function NameForm() {
  const { user, refreshUser } = useAuth();
  const [name, setName] = useState(user?.full_name ?? '');
  const [error, setError] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return setError('Enter your name.');
    setIsSaving(true);
    try {
      await authApi.updateProfile({ full_name: name.trim() });
      await refreshUser();
      toast.success('Name saved');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-4" noValidate>
      <TextField
        label="Full name"
        autoComplete="name"
        value={name}
        error={error}
        onChange={(event) => {
          setName(event.target.value);
          setError(undefined);
        }}
      />
      <Button type="submit" isLoading={isSaving} disabled={name.trim() === user?.full_name}>
        Save name
      </Button>
    </form>
  );
}

function PasswordForm() {
  const { user } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [errors, setErrors] = useState<{ current?: string; next?: string; again?: string }>({});
  const [isSaving, setIsSaving] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const found = {
      current: current ? undefined : 'Enter your current password.',
      next: isPasswordValid(next) ? undefined : 'The password does not meet all the rules below.',
      again: again === next ? undefined : 'The passwords are not the same.',
    };
    setErrors(found);
    if (found.current || found.next || found.again) return;

    setIsSaving(true);
    try {
      await authApi.updateProfile({ current_password: current, new_password: next, confirm_new_password: again });
      toast.success('Password changed. Your other devices will be signed out soon.');
      setCurrent('');
      setNext('');
      setAgain('');
    } catch (err) {
      const reason = describeError(err);
      const status = (err as { response?: { status?: number } }).response?.status;
      // The server also refuses what the rules here let through, such as a password like the username
      const isAboutNew = (status === 400 || status === 422) && !reason.startsWith('Current password');
      setErrors(isAboutNew ? { next: reason } : { current: reason });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-4" noValidate>
      {/* Tells password managers which account this is for. */}
      <input type="text" autoComplete="username" value={user?.email ?? ''} readOnly hidden />
      <PasswordField
        label="Current password"
        autoComplete="current-password"
        value={current}
        error={errors.current}
        onChange={(event) => setCurrent(event.target.value)}
      />
      <PasswordField
        label="New password"
        autoComplete="new-password"
        value={next}
        error={errors.next}
        showRules
        onChange={(event) => setNext(event.target.value)}
      />
      <PasswordField
        label="New password again"
        autoComplete="new-password"
        value={again}
        error={errors.again}
        onChange={(event) => setAgain(event.target.value)}
      />
      <Button type="submit" isLoading={isSaving}>
        Change password
      </Button>
    </form>
  );
}

export default function ProfilePage() {
  const { user } = useAuth();
  if (!user) return null;
  const facts = [
    ['Email', user.email],
    ['Username', user.username],
    ['Role', USER_ROLES.find(({ id }) => id === user.role)?.label ?? user.role],
    ['Member since', formatDate(user.created_at)],
  ];

  return (
    <div>
      <PageHeader title="Profile" small="Your account" />
      <PageBody className="max-w-2xl space-y-5">
      <Section title={user.full_name || user.username}>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          {facts.map(([term, value]) => (
            <div key={term}>
              <dt className="text-gray-600">{term}</dt>
              <dd className="font-medium text-gray-900 [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title="Your name">
        <NameForm />
      </Section>
      <Section title="Change password">
        <PasswordForm />
      </Section>
      <Section title="Access tokens">
        <AccessTokens />
      </Section>
      </PageBody>
    </div>
  );
}
