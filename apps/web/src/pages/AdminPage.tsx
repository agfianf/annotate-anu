/** The accounts: approve new ones, set roles, and see what each person works on. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import toast from 'react-hot-toast';
import { DeleteUserDialog } from '@/components/admin/DeleteUserDialog';
import UserOverviewPanel from '@/components/admin/UserOverviewPanel';
import UsersTable from '@/components/admin/UsersTable';
import { TableSkeleton } from '@/components/table/DataTable';
import { Button } from '@/components/ui/button';
import { Check, Search } from '@/components/ui/icons';
import { PageBody, PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { useAuth } from '@/contexts/AuthContext';
import { adminApi, type User } from '@/lib/api-client';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatRelativeTime, plural } from '@/lib/format';
import { usersQuery } from '@/lib/queries';

const displayName = (user: User) => user.full_name || user.username;

export default function AdminPage() {
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();
  const { data: users, error, isFetching, refetch } = useQuery(usersQuery);
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim().toLowerCase());
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [selected, setSelected] = useState<User | null>(null);
  const [toDelete, setToDelete] = useState<User | null>(null);

  const setUsers = (change: (users: User[]) => User[]) =>
    queryClient.setQueryData(usersQuery.queryKey, (current) => current && change(current));

  const update = async (user: User, request: Promise<User>, done: string, failed: string) => {
    setUpdatingUserId(user.id);
    try {
      const saved = await request;
      setUsers((current) => current.map((other) => (other.id === user.id ? saved : other)));
      toast.success(done);
    } catch (err) {
      toast.error(getApiErrorMessage(err, failed));
    } finally {
      setUpdatingUserId(null);
    }
  };

  const setActive = (user: User, isActive: boolean) =>
    void update(
      user,
      adminApi.toggleUserActive(user.id, isActive),
      isActive ? `${displayName(user)} can sign in now` : `${displayName(user)} can no longer sign in`,
      'The account could not be changed'
    );

  const handleDeleted = (user: User) => {
    setUsers((current) => current.filter((other) => other.id !== user.id));
    void queryClient.invalidateQueries({ queryKey: ['projects'] });
    setToDelete(null);
    setSelected(null);
    toast.success(`${displayName(user)} was deleted`);
  };

  const inactive = users?.filter((user) => !user.is_active) ?? [];
  const shown = users?.filter((user) =>
    [user.full_name, user.username, user.email].some((text) => text?.toLowerCase().includes(query))
  );

  return (
    <div>
      <PageHeader title="Users" small={users && plural(users.length, 'account')} />
      <PageBody className="space-y-4">

      {inactive.length > 0 && (
        <section className="surface overflow-hidden" aria-labelledby="inactive-heading">
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-3">
            <h2 id="inactive-heading" className="text-sm font-semibold text-gray-900">
              {plural(inactive.length, 'account')} cannot sign in
            </h2>
            <p className="text-sm text-gray-700">New accounts wait here until you approve them.</p>
          </div>
          <ul className="divide-y divide-gray-100">
            {inactive.map((user) => (
              <li key={user.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-900">{displayName(user)}</p>
                  <p className="text-sm text-gray-600">
                    {user.email}, {user.role}, joined {formatRelativeTime(user.created_at)}
                  </p>
                </div>
                <Button size="sm" onClick={() => setActive(user, true)} isLoading={updatingUserId === user.id}>
                  <Check />
                  Approve
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
        <input
          type="search"
          aria-label="Find a user"
          placeholder="Find a user"
          className="field h-9 !py-0 !pl-9 text-sm"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      <div className="surface overflow-hidden">
        {shown ? (
          shown.length > 0 ? (
            <UsersTable
              users={shown}
              currentUserId={currentUser?.id ?? ''}
              onUserClick={setSelected}
              onRoleChange={(user, role) =>
                void update(user, adminApi.updateUserRole(user.id, role), 'Role changed', 'The role could not be changed')
              }
              onActiveChange={setActive}
              onDelete={setToDelete}
              updatingUserId={updatingUserId}
            />
          ) : (
            <EmptyState
              icon={Search}
              title={`Nobody matches “${search.trim()}”`}
              action={
                <Button variant="outline" onClick={() => setSearch('')}>
                  Show everyone
                </Button>
              }
            />
          )
        ) : error ? (
          <ErrorState title="Could not load the users" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
        ) : (
          <TableSkeleton />
        )}
      </div>

      {selected && (
        <UserOverviewPanel
          user={selected}
          isSelf={selected.id === currentUser?.id}
          onClose={() => setSelected(null)}
          onDelete={setToDelete}
        />
      )}
      {toDelete && (
        <DeleteUserDialog
          user={toDelete}
          onClose={() => setToDelete(null)}
          onDeleted={() => handleDeleted(toDelete)}
          onDeactivate={() => {
            setToDelete(null);
            setActive(toDelete, false);
          }}
        />
      )}
      </PageBody>
    </div>
  );
}
