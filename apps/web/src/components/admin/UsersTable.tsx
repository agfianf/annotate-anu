/** The accounts of this install, with their role and whether they may sign in. */

import { legacyCreateColumnHelper as createColumnHelper, type LegacyColumnDef } from '@tanstack/react-table/legacy';
import { DataTable } from '@/components/table/DataTable';
import Toggle from '@/components/Toggle';
import { Button } from '@/components/ui/button';
import { Trash2 } from '@/components/ui/icons';
import type { User } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/format';
import { USER_ROLES } from '@/lib/roles';

const columnHelper = createColumnHelper<User>();

export interface UsersTableProps {
  users: User[];
  currentUserId: string;
  onUserClick: (user: User) => void;
  onRoleChange: (user: User, role: string) => void;
  onActiveChange: (user: User, isActive: boolean) => void;
  onDelete: (user: User) => void;
  updatingUserId: string | null;
}

export default function UsersTable({
  users,
  currentUserId,
  onUserClick,
  onRoleChange,
  onActiveChange,
  onDelete,
  updatingUserId,
}: UsersTableProps) {
  const nameOf = (user: User) => user.full_name || user.username;
  const name = (user: User) => (
    <div className="flex items-center gap-3">
      <span
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 font-semibold text-emerald-700"
      >
        {nameOf(user).charAt(0).toUpperCase()}
      </span>
      <div className="min-w-0">
        <button
          type="button"
          onClick={() => onUserClick(user)}
          className="block max-w-full truncate rounded font-medium text-gray-900 hover:underline"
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
      className="field !w-auto !py-1.5 text-sm"
    >
      {USER_ROLES.map(({ id, label }) => (
        <option key={id} value={id}>
          {label}
        </option>
      ))}
    </select>
  );
  const active = (user: User) => (
    <Toggle
      aria-label={`${nameOf(user)} can sign in`}
      checked={user.is_active}
      onChange={(isActive) => onActiveChange(user, isActive)}
      disabled={updatingUserId === user.id || user.id === currentUserId}
      size="sm"
    />
  );
  const remove = (user: User) =>
    user.id !== currentUserId && (
      <Button
        variant="ghost"
        size="icon"
        className="hover:bg-red-50 hover:text-red-700"
        onClick={() => onDelete(user)}
        disabled={updatingUserId === user.id}
        aria-label={`Delete ${nameOf(user)}`}
        title="Delete"
      >
        <Trash2 />
      </Button>
    );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const columns: LegacyColumnDef<User, any>[] = [
    columnHelper.accessor((user) => user.full_name || user.username, {
      id: 'name',
      header: 'Person',
      size: 280,
      cell: ({ row }) => name(row.original),
    }),
    columnHelper.accessor('role', {
      header: 'Role',
      size: 150,
      cell: ({ row }) => role(row.original),
    }),
    columnHelper.accessor('is_active', {
      header: 'Can sign in',
      size: 110,
      cell: ({ row }) => active(row.original),
    }),
    columnHelper.accessor('created_at', {
      header: 'Joined',
      size: 110,
      cell: ({ getValue }) => (
        <span className="whitespace-nowrap text-gray-600" title={new Date(getValue()).toLocaleString()}>
          {formatRelativeTime(getValue())}
        </span>
      ),
    }),
    columnHelper.display({
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      size: 60,
      cell: ({ row }) => remove(row.original),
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
            {remove(user)}
          </div>
          <div className="flex items-center justify-between gap-3">
            {role(user)}
            <span className="flex items-center gap-2 text-sm text-gray-700">
              Can sign in
              {active(user)}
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
