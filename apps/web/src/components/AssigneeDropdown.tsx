/** Picks a project member. The list loads when it is first opened and is shared between all pickers. */

import { useQuery } from '@tanstack/react-query';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Loader2, Search, UserCircle, UserPlus, X } from '@/components/ui/icons';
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
  size?: 'sm' | 'md' | 'lg';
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

/** The id of the entry that leads to the members. */
const ADD = 'add-member';

const MENU_WIDTH = 280;
const MENU_HEIGHT = 340;

const memberName = (member: ProjectMember): string =>
  member.user?.full_name || member.user?.username || member.user?.email || `Member ${member.user_id.slice(0, 8)}`;

const initials = (name: string): string =>
  name
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-100 text-[0.6875rem] font-semibold text-brand-700',
        className
      )}
    >
      {initials(name)}
    </span>
  );
}

const SIZES = { sm: 'h-9 px-2.5 text-sm', md: 'h-10 px-3 text-sm', lg: 'h-11 px-4 text-base' };

export default function AssigneeDropdown({
  projectId,
  value,
  onChange,
  placeholder = 'Assign',
  disabled = false,
  size = 'md',
  showClear = true,
  assignedUser,
  label = 'Assignee',
  noneLabel = 'Nobody',
  addMember,
  isQuiet,
}: AssigneeDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number }>({ left: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listId = useId();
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

  const query = search.trim().toLowerCase();
  // Viewers cannot take work.
  const candidates = (members ?? []).filter(
    (candidate) => candidate.role !== 'viewer' && (!query || memberName(candidate).toLowerCase().includes(query))
  );
  const options: { id: string | null; name: string; detail?: string }[] = [
    ...(query ? [] : [{ id: null, name: noneLabel }]),
    ...candidates.map((candidate) => ({
      id: candidate.user_id,
      name: memberName(candidate),
      detail: candidate.role,
    })),
    ...(members && mayAddMembers ? [{ id: ADD, name: 'Add someone to the project' }] : []),
  ];

  const close = (returnFocus = true) => {
    setIsOpen(false);
    setSearch('');
    if (returnFocus) buttonRef.current?.focus();
  };

  const open = () => {
    const rect = buttonRef.current!.getBoundingClientRect();
    const fitsBelow = rect.bottom + MENU_HEIGHT < window.innerHeight || rect.top < MENU_HEIGHT;
    setPosition({
      ...(fitsBelow ? { top: rect.bottom + 4 } : { bottom: window.innerHeight - rect.top + 4 }),
      left: Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8)),
    });
    setActive(0);
    setIsOpen(true);
  };

  const openMembers = () => {
    const target = { to: '/dashboard/projects/$projectId', params: { projectId }, search: { tab: 'configuration' }, hash: 'members' } as const;
    if (addMember === 'new-tab') window.open(router.buildLocation(target).href, '_blank', 'noopener');
    else void navigate(target);
  };

  const select = (id: string | null) => {
    if (id === ADD) {
      close(addMember === 'new-tab');
      return openMembers();
    }
    if (id !== value) onChange(id);
    close();
  };

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) close(false);
    };
    // The menu does not move with the page, so scrolling behind it closes it.
    const onScroll = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) close(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [isOpen]);

  useLayoutEffect(() => {
    if (isOpen) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, isOpen, listId]);

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (current + step + options.length) % Math.max(options.length, 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (options[active]) select(options[active].id);
    } else if (event.key === 'Escape') {
      // Only the menu closes, not a dialog around it.
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Tab') {
      close();
    }
  };

  return (
    <div className={cn('group/picker relative max-w-full', isQuiet ? '-ml-2.5' : 'min-w-40 @max-4xl:min-w-28')}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => (isOpen ? close() : open())}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={`${label}: ${selectedName ?? noneLabel}`}
        className={cn(
          'flex w-full items-center gap-2 rounded-lg border border-gray-300 bg-white text-left transition-colors',
          'enabled:hover:border-brand-400 disabled:cursor-default disabled:border-transparent disabled:bg-transparent',
          SIZES[size],
          isQuiet && 'text-[13px] [&:not(:hover,:focus-visible,[aria-expanded=true])]:border-transparent [&:not(:hover,:focus-visible,[aria-expanded=true])]:bg-transparent'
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
        {!disabled && !(showClear && value) && <ChevronDown className={cn('h-4 w-4 shrink-0 text-gray-500', isQuiet && 'opacity-0 group-hover/picker:opacity-100 group-focus-within/picker:opacity-100')} />}
      </button>
      {!disabled && showClear && value && (
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label={`Clear ${label.toLowerCase()}`}
          title="Clear"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded bg-white p-1 text-gray-500 transition-colors hover:text-red-700"
        >
          <X className="h-4 w-4" />
        </button>
      )}

      {isOpen &&
        createPortal(
          <div
            ref={menuRef}
            style={{ ...position, width: MENU_WIDTH, maxHeight: MENU_HEIGHT }}
            className="fixed z-[9999] flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white text-sm shadow-xl"
          >
            <div className="relative border-b border-gray-100 p-2">
              <Search className="pointer-events-none absolute left-4.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
              <input
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-activedescendant={options[active] ? `${listId}-${active}` : undefined}
                aria-label="Find a member"
                placeholder="Find a member"
                className="field !pl-9 text-sm"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setActive(0);
                }}
                onKeyDown={handleKeyDown}
                autoFocus
              />
            </div>
            <ul id={listId} role="listbox" aria-label={label} className="flex-1 overflow-y-auto py-1">
              {error && !members ? (
                <li className="px-4 py-5 text-center text-gray-700" role="alert">
                  Could not load the members. {describeError(error)}
                  <button
                    type="button"
                    onClick={() => void refetch()}
                    className="mt-2 block w-full font-medium text-brand-600 hover:underline"
                  >
                    Try again
                  </button>
                </li>
              ) : !members && isFetching ? (
                <li className="flex items-center justify-center gap-2 py-6 text-gray-600">
                  <Loader2 className="h-4 w-4 animate-spin text-brand-600" />
                  Loading members
                </li>
              ) : (
                <>
                  {candidates.length === 0 && (
                    <li className="px-4 py-4 text-center text-gray-600">
                      {query ? `No member matches “${search.trim()}”` : 'No other members can take work yet'}
                    </li>
                  )}
                  {options.map((option, index) => (
                    <li
                      key={option.id ?? 'none'}
                      id={`${listId}-${index}`}
                      role="option"
                      aria-selected={option.id === value}
                      onClick={() => select(option.id)}
                      onPointerMove={() => setActive(index)}
                      className={cn(
                        'flex cursor-pointer items-center gap-2.5 px-3 py-2 text-gray-900',
                        option.id === ADD && 'mt-1 border-t border-gray-100 pt-3 font-medium text-brand-700',
                        index === active && 'bg-brand-50'
                      )}
                    >
                      {option.id === ADD ? (
                        <UserPlus className="mx-0.5 h-5 w-5 shrink-0" />
                      ) : option.id ? (
                        <Avatar name={option.name} />
                      ) : (
                        <UserCircle className="h-6 w-6 shrink-0 text-gray-500" />
                      )}
                      <span className="min-w-0 flex-1 truncate">{option.name}</span>
                      {option.detail && <span className="text-xs text-gray-600">{option.detail}</span>}
                      {option.id === value && <Check className="h-4 w-4 shrink-0 text-brand-600" />}
                    </li>
                  ))}
                </>
              )}
            </ul>
          </div>,
          document.body
        )}
    </div>
  );
}
