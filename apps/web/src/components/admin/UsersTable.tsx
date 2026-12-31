/** The accounts of this install, with their role and whether they may sign in. */

import { legacyCreateColumnHelper as createColumnHelper, type LegacyColumnDef } from '@tanstack/react-table/legacy';
import { DataTable } from '@/components/table/DataTable';
import Toggle from '@/components/Toggle';
import { ActionsMenu } from '@/components/ui/ActionsMenu';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/button';
import { Briefcase, Trash2 } from '@/components/ui/icons';
import type { User } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/format';
import { USER_ROLES } from '@/lib/roles';

const columnHelper = createColumnHelper<User>();

export interface UsersTableProps {
  users: User[];
  /** Nobody has approved the account yet. */
  isWaiting: (user: User) => boolean;
  currentUserId: string;
  onUserClick: (user: User) => void;
  onRoleChange: (user: User, role: string) => void;
  onActiveChange: (user: User, isActive: boolean) => void;
  onDelete: (user: User) => void;
  updatingUserId: string | null;
}

export default function UsersTable({
  users,
  isWaiting,
  currentUserId,
  onUserClick,
  onRoleChange,
  onActiveChange,
  onDelete,
  updatingUserId,
}: UsersTableProps) {
  const nameOf = (user: User) => user.full_name || user.username;
  const name = (user: User) => (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar name={nameOf(user)} className="size-9 text-xs" />
      <div className="min-w-0">
        <button
          type="button"
          onClick={() => onUserClick(user)}
          title={nameOf(user)}
          className="type-name block max-w-full truncate rounded-xs text-gray-900 hover:underline"
        >
          {nameOf(user)}
        </button>
        <p className="truncate text-xs text-gray-600">{user.email}</p>
      </div>
    </div>
  );
  const role = (user: User) => (
    <select
      aria-label={`Role of ${nameOf(user)}`}
      value={user.role}
      onChange={(event) => onRoleChange(user, event.target.value)}
      // Taking away your own admin role would lock you out of this page.
      disabled={updatingUserId === user.id || user.id === currentUserId}
      className="field !w-auto"
    >
      {USER_ROLES.map(({ id, label }) => (
        <option key={id} value={id}>
          {label}
        </option>
      ))}
    </select>
  );
  const signIn = (user: User) =>
    isWaiting(user) ? (
      <Button variant="open" className="min-w-22" onClick={() => onActiveChange(user, true)} isLoading={updatingUserId === user.id} aria-label={`Approve ${nameOf(user)}`}>
        Approve
      </Button>
    ) : (
      <Toggle
        aria-label={`${nameOf(user)} can sign in`}
        checked={user.is_active}
        onChange={(isActive) => onActiveChange(user, isActive)}
        disabled={updatingUserId === user.id || user.id === currentUserId}
        size="sm"
      />
    );
  const menu = (user: User) => (
    <ActionsMenu
      name={nameOf(user)}
      className="shrink-0"
      items={[
        { icon: <Briefcase />, name: 'See work', onClick: () => onUserClick(user) },
        ...(user.id !== currentUserId ? [{ icon: <Trash2 />, name: 'Delete user', isDanger: true, onClick: () => onDelete(user) }] : []),
      ]}
    />
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const columns: LegacyColumnDef<User, any>[] = [
    columnHelper.accessor((user) => user.full_name || user.username, {
      id: 'name',
      header: 'Person',
      size: 480,
      // A long name is cut instead of taking the room of the other columns
      cell: ({ row }) => <div className="w-0 min-w-full">{name(row.original)}</div>,
    }),
    columnHelper.accessor('role', {
      header: 'Role',
      size: 150,
      cell: ({ row }) => role(row.original),
    }),
    columnHelper.accessor('is_active', {
      header: 'Can\u00a0sign\u00a0in',
      size: 130,
      cell: ({ row }) => signIn(row.original),
    }),
    columnHelper.accessor('created_at', {
      header: 'Joined',
      size: 110,
      cell: ({ getValue }) => (
        <span className="type-figure whitespace-nowrap text-gray-600" title={new Date(getValue()).toLocaleString()}>
          {formatRelativeTime(getValue())}
        </span>
      ),
    }),
    columnHelper.display({
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      size: 60,
      cell: ({ row }) => <div className="flex justify-end">{menu(row.original)}</div>,
    }),
  ];

  return (
    <DataTable
      data={users}
      columns={columns}
      hideOnNarrow={['created_at']}
      renderCard={(user) => (
        <>
          <div className="flex items-center justify-between gap-3">
            {name(user)}
            {menu(user)}
          </div>
          <div className="flex items-center justify-between gap-3">
            {role(user)}
            <span className="flex items-center gap-2 text-sm text-gray-700">
              {!isWaiting(user) && 'Can sign in'}
              {signIn(user)}
            </span>
          </div>
        </>
      )}
      getRowId={(user) => user.id}
      isDimmed={(user) => !user.is_active}
      onRowClick={onUserClick}
      label="Users"
    />
  );
}
