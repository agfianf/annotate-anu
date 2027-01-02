/** The accounts: approve new ones, set roles, and see what each person works on. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import toast from 'react-hot-toast';
import { DeleteUserDialog } from '@/components/admin/DeleteUserDialog';
import UserOverviewPanel from '@/components/admin/UserOverviewPanel';
import UsersTable from '@/components/admin/UsersTable';
import { TableSkeleton } from '@/components/table/DataTable';
import { Button } from '@/components/ui/button';
import { Search } from '@/components/ui/icons';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, ErrorState } from '@/components/ui/PageState';
import { SearchField } from '@/components/ui/SearchField';
import { Toolbar } from '@/components/ui/Toolbar';
import { useAuth } from '@/contexts/AuthContext';
import { usePageTitle } from '@/hooks/usePageTitle';
import { adminApi, type User } from '@/lib/api-client';
import { getApiErrorMessage } from '@/lib/api-error';
import { plural } from '@/lib/format';
import { usersQuery } from '@/lib/queries';

const displayName = (user: User) => user.full_name || user.username;

export default function AdminPage() {
  usePageTitle('Users');
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();
  const { data: users, error, isFetching, refetch } = useQuery(usersQuery);
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim().toLowerCase());
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [selected, setSelected] = useState<User | null>(null);
  const [toDelete, setToDelete] = useState<User | null>(null);
  // Who could not sign in when their account first came with the list stands first. Nobody moves when that changes afterwards.
  const [first, setFirst] = useState<ReadonlyMap<string, boolean>>(new Map());
  const unknown = users?.filter((user) => !first.has(user.id));
  if (unknown?.length) setFirst(new Map([...first, ...unknown.map((user) => [user.id, !user.is_active] as const)]));

  /** They get the switch from then on, also when somebody turns it off again. */
  const [approved, setApproved] = useState<string[]>([]);

  const setUsers = (change: (users: User[]) => User[]) =>
    queryClient.setQueryData(usersQuery.queryKey, (current) => current && change(current));

  const update = async (user: User, request: Promise<User>, done: string, failed: string) => {
    setUpdatingUserId(user.id);
    try {
      const saved = await request;
      setUsers((current) => current.map((other) => (other.id === user.id ? saved : other)));
      if (saved.is_active) setApproved((current) => [...current, user.id]);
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

  const inactive = users?.filter((user) => !user.is_active).length ?? 0;
  const shown = users
    ?.filter((user) => [user.full_name, user.username, user.email].some((text) => text?.toLowerCase().includes(query)))
    .sort((a, b) => Number(!!first.get(b.id)) - Number(!!first.get(a.id)));

  return (
    <div>
      <PageHeader title="Users" />
      <div className="page-sheet lg:min-h-[calc(100dvh-69px)]">
        <Toolbar>
          <SearchField label="Find a user" value={search} onChange={setSearch} className="w-full sm:w-80" />
          <p role="status" className="type-figure ml-auto text-gray-600">
            {users && shown && (query ? `${shown.length.toLocaleString()} of ${plural(users.length, 'account')}` : plural(users.length, 'account'))}
          </p>
        </Toolbar>

        {inactive > 0 && !query && (
          <section className="border-b border-rule px-4 py-5 sm:px-6" aria-labelledby="inactive-heading">
            <h2 id="inactive-heading" className="type-finding text-gray-900">
              {plural(inactive, 'account')} cannot sign in
            </h2>
            <p className="mt-1 text-sm text-gray-600">New accounts wait until you approve them.</p>
          </section>
        )}

        {shown ? (
          shown.length > 0 ? (
            <UsersTable
              users={shown}
              isWaiting={(user) => !user.is_active && !!first.get(user.id) && !approved.includes(user.id)}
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
    </div>
  );
}
