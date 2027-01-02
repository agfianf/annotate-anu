/** The signed-in person's account: name, password and access tokens. */

import { useId, useState, type FormEvent, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import { AccessTokens } from '@/components/AccessTokens';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/PageHeader';
import { PasswordField, TextField } from '@/components/ui/TextField';
import { useAuth } from '@/contexts/AuthContext';
import { usePageTitle } from '@/hooks/usePageTitle';
import { authApi } from '@/lib/api-client';
import { describeError } from '@/lib/api-error';
import { formatDate } from '@/lib/format';
import { isPasswordValid } from '@/lib/password';
import { USER_ROLES } from '@/lib/roles';
import { cn } from '@/lib/utils';

/** A part of the page: its name on the left, its content on the right, and on a phone below it. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="grid gap-x-8 gap-y-4 border-b border-rule px-4 py-6 sm:px-6 lg:grid-cols-[320px_minmax(0,560px)] lg:py-8">
      <h2 id={id} className="type-finding text-gray-900">
        {title}
      </h2>
      <div className="min-w-0 max-lg:max-w-[560px]">{children}</div>
    </section>
  );
}

function NameForm() {
  const { user, refreshUser } = useAuth();
  const [name, setName] = useState(user?.full_name ?? '');
  const [error, setError] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const isChanged = name.trim() !== (user?.full_name ?? '');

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
    <form onSubmit={save} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2" noValidate>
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
      {/* Beside the field, below the height of its label */}
      <Button type="submit" variant={isChanged ? 'default' : 'outline'} className="mt-[26px]" isLoading={isSaving} disabled={!isChanged}>
        Save name
      </Button>
    </form>
  );
}

function PasswordForm({ onClose }: { onClose: () => void }) {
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
      toast.success('Password changed. Your other devices are signed out.');
      onClose();
    } catch (err) {
      const reason = describeError(err);
      const status = (err as { response?: { status?: number } }).response?.status;
      // The server also refuses what the rules here let through, such as a password like the username
      const isAboutNew = (status === 400 || status === 422) && !reason.startsWith('Current password');
      setErrors(isAboutNew ? { next: reason } : { current: reason });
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
        autoFocus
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
      <div className="flex gap-2">
        <Button type="submit" isLoading={isSaving}>
          Change password
        </Button>
        <Button type="button" variant="ghost" onClick={onClose} disabled={isSaving}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** The form stays folded away until somebody asks for it. The focus follows: to its first field, and back to the button. */
function Password() {
  const [isOpen, setIsOpen] = useState(false);
  const [wasOpen, setWasOpen] = useState(false);
  if (isOpen) {
    return (
      <PasswordForm
        onClose={() => {
          setIsOpen(false);
          setWasOpen(true);
        }}
      />
    );
  }
  return (
    <Button variant="outline" autoFocus={wasOpen} onClick={() => setIsOpen(true)}>
      Change password
    </Button>
  );
}

export default function ProfilePage() {
  usePageTitle('Profile');
  const { user } = useAuth();
  if (!user) return null;
  const facts = [
    { term: 'Email', value: user.email },
    { term: 'Username', value: user.username },
    { term: 'Role', value: USER_ROLES.find(({ id }) => id === user.role)?.label ?? user.role },
    { term: 'Member since', value: formatDate(user.created_at), isFigure: true },
  ];

  return (
    <div>
      <PageHeader title="Profile" />
      <div className="page-sheet lg:min-h-[calc(100dvh-69px)]">
        <Section title="You">
          <NameForm />
          <dl className="mt-6 divide-y divide-rule border-y border-rule text-sm">
            {facts.map(({ term, value, isFigure }) => (
              <div key={term} className="grid grid-cols-[120px_minmax(0,1fr)] items-baseline gap-4 py-2.5">
                <dt className="text-gray-600">{term}</dt>
                <dd className={cn('text-gray-900 [overflow-wrap:anywhere]', isFigure && 'type-figure')}>{value}</dd>
              </div>
            ))}
          </dl>
        </Section>
        <Section title="Password">
          <Password />
        </Section>
        <Section title="Access tokens">
          <AccessTokens />
        </Section>
      </div>
    </div>
  );
}
