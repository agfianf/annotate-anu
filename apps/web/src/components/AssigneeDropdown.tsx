/** Picks a project member. The list loads when it is first opened and is shared between all pickers. */

import { useQuery } from '@tanstack/react-query';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { Avatar } from '@/components/ui/Avatar';
import { Floating } from '@/components/ui/Floating';
import { ChevronDown, Loader2, UserCircle, UserPlus, X } from '@/components/ui/icons';
import { OptionList } from '@/components/ui/OptionList';
import { triggerClass } from '@/components/ui/dropdown-class';
import type { MemberUserInfo, ProjectMember } from '@/lib/api-client';
import { membersQuery, projectQuery } from '@/lib/queries';
import { hasProjectRole } from '@/lib/roles';
import { cn } from '@/lib/utils';
import { describeError } from '@/lib/api-error';

interface AssigneeDropdownProps {
  projectId: string;
  value: string | null;
  onChange: (userId: string | null) => void;
  placeholder?: string;
  disabled?: boolean;
  showClear?: boolean;
  /** Known details of the current value, shown before the member list has loaded. */
  assignedUser?: MemberUserInfo | null;
  /** What this picker sets, for screen readers. */
  label?: string;
  /** The entry that stands for nobody. */
  noneLabel?: string;
  /** Ends the list with a way to the project's members, for people who may add some. A new tab keeps an unfinished form. */
  addMember?: 'here' | 'new-tab';
  /** Just the name, for a list with a picker in every row. It looks like a button once it is pointed at. */
  isQuiet?: boolean;
}

/** The entry that leads to the members, and the one for nobody. */
const ADD = 'add-member';
const NONE = '';

const memberName = (member: ProjectMember): string =>
  member.user?.full_name || member.user?.username || member.user?.email || `Member ${member.user_id.slice(0, 8)}`;

export default function AssigneeDropdown({
  projectId,
  value,
  onChange,
  placeholder = 'Assign',
  disabled = false,
  showClear = true,
  assignedUser,
  label = 'Assignee',
  noneLabel = 'Nobody',
  addMember,
  isQuiet,
}: AssigneeDropdownProps) {
  const button = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const isOpen = anchor !== null;
  const { data: members, error, isFetching, refetch } = useQuery({
    ...membersQuery(projectId),
    // A filter that starts with a person needs that person's name.
    enabled: isOpen || (!!value && assignedUser?.id !== value),
  });

  const { data: project } = useQuery({ ...projectQuery(projectId), enabled: isOpen && !!addMember });
  const mayAddMembers = !!addMember && hasProjectRole(project?.user_role, 'owner');
  const navigate = useNavigate();
  const router = useRouter();

  const member = members?.find((candidate) => candidate.user_id === value);
  const known = assignedUser?.id === value ? assignedUser : undefined;
  const selectedName = !value ? null : member ? memberName(member) : known?.full_name || known?.username || 'Assigned';

  const openMembers = () => {
    const target = { to: '/dashboard/projects/$projectId', params: { projectId }, search: { tab: 'configuration' }, hash: 'members' } as const;
    if (addMember === 'new-tab') window.open(router.buildLocation(target).href, '_blank', 'noopener');
    else void navigate(target);
  };

  const close = () => setAnchor(null);
  const choose = (id: string) => {
    close();
    if (id === ADD) return openMembers();
    if (id !== (value ?? NONE)) onChange(id === NONE ? null : id);
  };

  return (
    <div className={cn('group/picker relative max-w-full', isQuiet ? '-ml-[11px]' : 'min-w-40 @max-4xl:min-w-28')}>
      <button
        ref={button}
        type="button"
        onClick={() => setAnchor(anchor ? null : button.current)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={`${label}: ${selectedName ?? noneLabel}`}
        className={cn(
          triggerClass({ isOpen }),
          'w-full pl-2.5 disabled:border-transparent disabled:bg-transparent disabled:opacity-100',
          isQuiet && '[&:not(:hover,:focus-visible,[aria-expanded=true])]:border-transparent [&:not(:hover,:focus-visible,[aria-expanded=true])]:bg-transparent'
        )}
      >
        {selectedName ? (
          <>
            {!isQuiet && <Avatar name={selectedName} className="md:@max-4xl:hidden" />}
            <span className="min-w-0 flex-1 truncate text-gray-900" title={selectedName}>
              {selectedName}
            </span>
          </>
        ) : (
          <>
            {!isQuiet && <UserCircle className="h-5 w-5 shrink-0 text-gray-500" />}
            <span className="min-w-0 flex-1 truncate text-gray-600">{disabled && !isQuiet ? noneLabel : placeholder}</span>
          </>
        )}
        {!disabled && !(showClear && value) && <ChevronDown className={cn('size-3.5 shrink-0 text-gray-600', isQuiet && 'opacity-0 group-hover/picker:opacity-100 group-focus-within/picker:opacity-100')} />}
      </button>
      {!disabled && showClear && value && (
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label={`Clear ${label.toLowerCase()}`}
          title="Clear"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-xs bg-white p-1 text-gray-500 transition-colors hover:text-red-700"
        >
          <X className="h-4 w-4" />
        </button>
      )}

      {anchor && (
        <Floating anchor={anchor} onClose={close} wants={320} className="w-70">
          <OptionList
            label={label}
            search="Find a member"
            chosen={value ?? NONE}
            onChoose={choose}
            onClose={close}
            options={[
              { value: NONE, name: noneLabel, mark: <UserCircle className="size-6! text-gray-500" /> },
              // Viewers cannot take work.
              ...(members ?? []).filter(({ role }) => role !== 'viewer').map((candidate) => ({ value: candidate.user_id, name: memberName(candidate), detail: candidate.role, mark: <Avatar name={memberName(candidate)} /> })),
              ...(mayAddMembers ? [{ value: ADD, name: 'Add someone to the project', mark: <UserPlus className="mx-0.5 size-5!" />, isAlways: true, hasLine: true }] : []),
            ]}
            state={
              error && !members ? (
                <div className="px-4 py-5 text-center text-gray-700" role="alert">
                  Could not load the members. {describeError(error)}
                  <button type="button" onClick={() => void refetch()} className="mt-2 block w-full font-medium text-brand-700 hover:underline">
                    Try again
                  </button>
                </div>
              ) : !members && isFetching ? (
                <p role="status" className="flex items-center justify-center gap-2 py-6 text-gray-600">
                  <Loader2 className="size-4 animate-spin text-brand-600" />
                  Loading members
                </p>
              ) : undefined
            }
          />
        </Floating>
      )}
    </div>
  );
}
