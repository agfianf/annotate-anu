import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import toast from 'react-hot-toast';
import ConfirmationModal from '@/components/ConfirmationModal';
import { Button } from '@/components/ui/button';
import { Trash2, UserPlus, Users } from '@/components/ui/icons';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { membersApi, type ProjectMember } from '@/lib/api-client';
import { describeError, getApiErrorMessage } from '@/lib/api-error';
import { membersQuery, projectQuery } from '@/lib/queries';
import { ConfigSection } from './ConfigSection';

const ROLES = [
  { id: 'viewer', label: 'Viewer', detail: 'can look' },
  { id: 'annotator', label: 'Annotator', detail: 'can annotate' },
  { id: 'maintainer', label: 'Maintainer', detail: 'can change the project' },
];

const memberName = ({ user, user_id }: ProjectMember) =>
  user ? user.full_name || user.username || user.email : `User ${user_id.slice(0, 8)}`;

export function MembersSection({ projectId, canEdit }: { projectId: number; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const { data: members, error, isFetching, refetch } = useQuery(membersQuery(projectId));
  const [isAdding, setIsAdding] = useState(false);
  const [toRemove, setToRemove] = useState<ProjectMember | null>(null);
  const reload = () => {
    void queryClient.invalidateQueries({ queryKey: membersQuery(projectId).queryKey });
    void queryClient.invalidateQueries({ queryKey: ['available-users', projectId] });
    // The header of the project counts its members.
    void queryClient.invalidateQueries({ queryKey: projectQuery(projectId).queryKey });
  };

  const remove = async (member: ProjectMember) => {
    try {
      await membersApi.remove(projectId, member.id);
      toast.success(`${memberName(member)} was removed from the project`);
      reload();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'The member could not be removed'));
    }
  };

  return (
    <ConfigSection
      id="members"
      title="Members"
      description="Who can open this project and get jobs in it."
      action={
        canEdit &&
        !isAdding && (
          <Button variant="outline" size="sm" onClick={() => setIsAdding(true)}>
            <UserPlus />
            Add member
          </Button>
        )
      }
    >
      {isAdding && <AddMemberForm projectId={projectId} onAdded={reload} onClose={() => setIsAdding(false)} />}
      {!members ? (
        error ? (
          <ErrorState title="Could not load the members" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
        ) : (
          <div role="status" aria-label="Loading the members" className="space-y-3 p-5">
            <div className="skeleton h-9" />
            <div className="skeleton h-9" />
          </div>
        )
      ) : members.length === 0 ? (
        <EmptyState icon={Users} title="No members yet">
          Add people so that you can give them jobs.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-gray-100">
          {members.map((member) => (
            <li key={member.id} className="flex items-center gap-3 px-5 py-2.5">
              <span
                aria-hidden="true"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 font-semibold text-emerald-700"
              >
                {memberName(member).charAt(0).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-gray-900">{memberName(member)}</p>
                {member.user?.email && <p className="truncate text-xs text-gray-600">{member.user.email}</p>}
              </div>
              <span className="text-sm capitalize text-gray-700">{member.role}</span>
              {canEdit && (
                <span className="w-9">
                  {member.role !== 'owner' && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="hover:bg-red-50 hover:text-red-700"
                      onClick={() => setToRemove(member)}
                      aria-label={`Remove ${memberName(member)}`}
                      title="Remove"
                    >
                      <Trash2 />
                    </Button>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmationModal
        isOpen={toRemove !== null}
        onClose={() => setToRemove(null)}
        onConfirm={() => (toRemove ? remove(toRemove) : undefined)}
        title={`Remove ${toRemove ? memberName(toRemove) : ''}?`}
        message="This person can no longer open the project. Their annotations stay."
        confirmText="Remove"
        isDangerous
      />
    </ConfigSection>
  );
}

interface AddMemberFormProps {
  projectId: number;
  onAdded: () => void;
  onClose: () => void;
}

function AddMemberForm({ projectId, onAdded, onClose }: AddMemberFormProps) {
  const { data: users, error: loadError } = useQuery({
    queryKey: ['available-users', projectId],
    queryFn: () => membersApi.listAvailable(projectId),
    staleTime: 10_000,
  });
  const [chosen, setChosen] = useState('');
  const [role, setRole] = useState('annotator');
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const message = error ?? (loadError ? describeError(loadError) : null);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (!chosen) return setError('Choose a person.');
    setIsSaving(true);
    setError(null);
    try {
      await membersApi.add(projectId, { user_id: chosen, role });
      toast.success('Member added');
      setChosen('');
      onAdded();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={add} className="border-b border-gray-100 bg-gray-50 px-5 py-4" noValidate>
      {users?.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-gray-700">
          Everybody with an account is a member already.
          <Button type="button" variant="ghost" onClick={onClose}>
            Done
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="field !w-auto min-w-56 flex-1"
            aria-label="Person"
            value={chosen}
            onChange={(event) => {
              setChosen(event.target.value);
              setError(null);
            }}
            autoFocus
          >
            <option value="">{users || loadError ? 'Choose a person' : 'Loading'}</option>
            {users?.map((user) => (
              <option key={user.id} value={user.id}>
                {user.full_name || user.username}, {user.email}
              </option>
            ))}
          </select>
          <select className="field !w-auto" aria-label="Role" value={role} onChange={(event) => setRole(event.target.value)}>
            {ROLES.map(({ id, label, detail }) => (
              <option key={id} value={id}>
                {label}, {detail}
              </option>
            ))}
          </select>
          <Button type="submit" isLoading={isSaving}>
            Add
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Done
          </Button>
        </div>
      )}
      {message && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {message}
        </p>
      )}
    </form>
  );
}
