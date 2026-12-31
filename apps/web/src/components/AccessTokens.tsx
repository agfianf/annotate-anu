/** The personal access tokens of the signed-in person: create, copy once, list and withdraw. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import toast from 'react-hot-toast';
import ConfirmationModal from '@/components/ConfirmationModal';
import { Button } from '@/components/ui/button';
import { Copy, Plus } from '@/components/ui/icons';
import { Modal } from '@/components/ui/Modal';
import { ErrorState } from '@/components/ui/PageState';
import { StateDot } from '@/components/ui/StateDot';
import { TextField } from '@/components/ui/TextField';
import { accessTokensApi, type AccessToken } from '@/lib/api-client';
import { describeError } from '@/lib/api-error';
import { copyText } from '@/lib/clipboard';
import { formatDate, formatRelativeTime } from '@/lib/format';

const QUERY_KEY = ['access-tokens'];
const LIFETIMES = [
  [7, '7 days'],
  [30, '30 days'],
  [90, '90 days'],
  [365, 'One year'],
] as const;

const hasEnded = (token: AccessToken) => !!token.revoked_at || new Date(token.expires_at).getTime() <= Date.now();

function CreateTokenDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [days, setDays] = useState(90);
  const [isReadOnly, setIsReadOnly] = useState(false);
  const [error, setError] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  /** Kept here only, so it is gone once the dialog closes. */
  const [token, setToken] = useState<string>();

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return setError('Enter a name.');
    setIsSaving(true);
    try {
      const created = await accessTokensApi.create({ name: name.trim(), expires_in_days: days, is_read_only: isReadOnly });
      setToken(created.token);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setIsSaving(false);
    }
  };

  if (token) {
    return (
      <Modal
        isOpen
        // Only Done closes it: a stray click would lose the token
        blocking
        onClose={onClose}
        title="Copy your token now"
        description="It is not shown again. If you lose it, withdraw it and create another."
        maxWidth="lg"
        footer={<Button onClick={onClose}>Done</Button>}
      >
        <TextField label="Token" readOnly value={token} onFocus={(event) => event.target.select()} className="font-figure" />
        <Button
          variant="outline"
          className="mt-4"
          onClick={() => void copyText(token).then(() => toast('Token copied'), () => toast.error('Could not copy. Select the token and copy it yourself.'))}
        >
          <Copy />
          Copy token
        </Button>
      </Modal>
    );
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      blocking={isSaving}
      title="New access token"
      description="Whoever has the token can do what you can do, except change your password or create more tokens. Give it to programs you trust."
      maxWidth="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={isSaving}>
            Cancel
          </Button>
          <Button type="submit" form="create-token" isLoading={isSaving}>
            Create token
          </Button>
        </>
      }
    >
      <form id="create-token" onSubmit={create} className="space-y-4" noValidate>
        <TextField
          label="Name"
          placeholder="Claude on my laptop"
          maxLength={100}
          autoFocus
          autoComplete="off"
          value={name}
          error={error}
          onChange={(event) => {
            setName(event.target.value);
            setError(undefined);
          }}
        />
        <div>
          <label htmlFor="token-lifetime" className="mb-1.5 block text-sm font-medium text-gray-800">
            Works for
          </label>
          <select id="token-lifetime" className="field" value={days} onChange={(event) => setDays(Number(event.target.value))}>
            {LIFETIMES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-start gap-2 text-sm text-gray-800">
          <input type="checkbox" checked={isReadOnly} onChange={(event) => setIsReadOnly(event.target.checked)} className="mt-0.5 h-4 w-4 accent-brand-600" />
          <span>
            Read only
            <span className="block text-gray-600">It can look at everything you can, and run SAM3, but change nothing.</span>
          </span>
        </label>
      </form>
    </Modal>
  );
}

const Figure = ({ children }: { children: string }) => <span className="type-figure">{children}</span>;

function TokenRow({ token, onWithdraw }: { token: AccessToken; onWithdraw?: () => void }) {
  const state = onWithdraw ? 'Active' : token.revoked_at ? 'Withdrawn' : 'Expired';
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 max-sm:basis-full">
        <p className="type-name text-gray-900 [overflow-wrap:anywhere]">{token.name}</p>
        <p className="mt-0.5 text-xs text-gray-600">
          {token.is_read_only && 'Read only. '}
          {onWithdraw ? 'Expires' : 'Worked until'} <Figure>{formatDate(token.revoked_at ?? token.expires_at)}</Figure>,{' '}
          {token.last_used_at ? (
            <>
              last used <Figure>{formatRelativeTime(token.last_used_at)}</Figure>
            </>
          ) : (
            'never used'
          )}
        </p>
      </div>
      <StateDot tone={onWithdraw ? 'good' : 'quiet'} className="w-24">
        {state}
      </StateDot>
      {onWithdraw && (
        <Button variant="outline" className="max-sm:ml-auto" onClick={onWithdraw} aria-label={`Withdraw ${token.name}`}>
          Withdraw
        </Button>
      )}
    </li>
  );
}

export function AccessTokens() {
  const queryClient = useQueryClient();
  const { data: tokens, error, refetch, isFetching } = useQuery({ queryKey: QUERY_KEY, queryFn: accessTokensApi.list });
  const [isCreating, setIsCreating] = useState(false);
  const [toWithdraw, setToWithdraw] = useState<AccessToken>();
  const active = tokens?.filter((token) => !hasEnded(token)) ?? [];
  const ended = tokens?.filter(hasEnded) ?? [];

  const withdraw = async (token: AccessToken) => {
    try {
      await accessTokensApi.withdraw(token.id);
      toast('Token withdrawn');
    } catch (err) {
      toast.error(describeError(err));
    }
    await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  };

  return (
    <>
      <p className="mb-5 text-sm text-gray-600">
        With a token a script or an AI agent can work as you, without your password. A new password does not stop your tokens: withdraw those you no longer trust.
      </p>
      {tokens ? (
        active.length > 0 && (
          <ul className="mb-5 divide-y divide-rule border-y border-rule">
            {active.map((token) => (
              <TokenRow key={token.id} token={token} onWithdraw={() => setToWithdraw(token)} />
            ))}
          </ul>
        )
      ) : error ? (
        <ErrorState title="Could not load your tokens" error={error} onRetry={() => void refetch()} isRetrying={isFetching} className="py-4" />
      ) : (
        <div className="skeleton mb-4 h-16" role="status" aria-label="Loading your tokens" />
      )}
      <Button variant="outline" onClick={() => setIsCreating(true)}>
        <Plus />
        New token
      </Button>
      {ended.length > 0 && (
        <details className="mt-6 text-sm">
          <summary className="w-fit cursor-pointer font-medium text-gray-700">
            Expired and withdrawn <span className="type-figure ml-1 text-gray-600">{ended.length}</span>
          </summary>
          <ul className="mt-3 divide-y divide-rule border-y border-rule">
            {ended.map((token) => (
              <TokenRow key={token.id} token={token} />
            ))}
          </ul>
        </details>
      )}
      {isCreating && <CreateTokenDialog onClose={() => setIsCreating(false)} />}
      <ConfirmationModal
        isOpen={!!toWithdraw}
        onClose={() => setToWithdraw(undefined)}
        onConfirm={() => toWithdraw && withdraw(toWithdraw)}
        title="Withdraw this token?"
        message={`Programs that use "${toWithdraw?.name ?? ''}" lose access at once. This cannot be undone.`}
        confirmText="Withdraw"
        isDangerous
      />
    </>
  );
}
