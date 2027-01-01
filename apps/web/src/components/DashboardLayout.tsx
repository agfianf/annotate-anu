/**
 * The frame of every page behind the sign-in: the main pages on the left of a wide window, with their names or as a narrow strip of icons, and a menu on a phone.
 * Pale blue marks where you are. Users is in the menu of the account, because only admins need it, and rarely.
 */

import { Link, Outlet, useLocation, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import { Avatar } from '@/components/ui/Avatar';
import { Boxes, ClipboardCheck, Cpu, Folder, Home, LogOut, Menu, PanelLeftClose, PanelLeftOpen, User, Users, X } from '@/components/ui/icons';
import { ThemeSwitch } from '@/components/ui/ThemeSwitch';
import { VersionBadge } from '@/components/ui/VersionBadge';
import { useAuth } from '@/contexts/AuthContext';
import { useExploreView } from '@/contexts/ExploreViewContext';
import { useMainNav } from '@/hooks/useMainNav';
import { useNavMotion } from '@/hooks/useNavMotion';
import { onMenuKeyDown, usePopover } from '@/hooks/usePopover';
import { useWarmUp } from '@/hooks/useWarmUp';
import type { User as Account } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { CrystalLogo } from './crystal/CrystalLogo';

interface NavItem {
  path: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** Another page that belongs to this one, as a tab of it. */
  also?: string;
}

const navItems: NavItem[] = [
  { path: '/dashboard', label: 'Home', icon: Home },
  { path: '/dashboard/projects', label: 'Projects', icon: Boxes },
  { path: '/dashboard/files', label: 'Files', icon: Folder, also: '/dashboard/storage' },
  { path: '/dashboard/qc', label: 'Quality', icon: ClipboardCheck },
  { path: '/dashboard/models', label: 'Models', icon: Cpu },
];

const nameOf = (user: Account | null) => user?.full_name || user?.username || 'You';

const menuItemClass =
  'flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600 [&_svg]:size-4 [&_svg]:shrink-0';

function AccountMenu({ user, anchor, onClose, onProfile, onUsers, onLogout }: { user: Account | null; anchor: HTMLElement; onClose: () => void; onProfile: () => void; /** Only for admins. */ onUsers?: () => void; onLogout: () => void }) {
  const element = usePopover(onClose, anchor);
  const [position] = useState(() => {
    const { left, right, top, bottom } = anchor.getBoundingClientRect();
    const isWide = right - left > 100;
    return isWide ? { left, bottom: innerHeight - top + 8 } : { left: right + 26, bottom: innerHeight - bottom };
  });
  return createPortal(
    <div ref={element} role="menu" aria-label="Your account" onKeyDown={onMenuKeyDown} style={position} className="fixed z-50 w-60 rounded-xs border border-rule bg-white pb-1 shadow-xl">
      <div className="mb-1 border-b border-rule px-3 py-2.5">
        <p className="truncate text-sm font-semibold text-gray-900">{nameOf(user)}</p>
        <p className="truncate text-xs text-gray-600">
          {user?.email} <span className="capitalize">({user?.role})</span>
        </p>
      </div>
      <button type="button" role="menuitem" data-start className={cn(menuItemClass, 'text-gray-800 hover:bg-band')} onClick={onProfile}>
        <User />
        Profile
      </button>
      {onUsers && (
        <button type="button" role="menuitem" className={cn(menuItemClass, 'text-gray-800 hover:bg-band')} onClick={onUsers}>
          <Users />
          Users
        </button>
      )}
      <button type="button" role="menuitem" className={cn(menuItemClass, 'text-gray-800 hover:bg-red-50 hover:text-red-700')} onClick={onLogout}>
        <LogOut />
        Sign out
      </button>
      <div className="mt-1 border-t border-rule px-3 py-2.5">
        <p aria-hidden="true" className="mb-1.5 text-xs text-gray-600">
          Theme
        </p>
        <ThemeSwitch isInMenu />
      </div>
      <div className="border-t border-rule px-3 pb-1 pt-2">
        <VersionBadge />
      </div>
    </div>,
    document.body
  );
}

function NavToggle({ isOpen, onToggle, className }: { isOpen: boolean; /** `isByPointer` is false for a key. */ onToggle: (isByPointer: boolean) => void; className?: string }) {
  const Icon = isOpen ? PanelLeftClose : PanelLeftOpen;
  const name = isOpen ? 'Collapse the menu' : 'Expand the menu';
  return (
    <button
      type="button"
      data-nav="toggle"
      onClick={(event) => onToggle(event.detail > 0)}
      aria-label={name}
      aria-expanded={isOpen}
      title={name}
      className={cn('grid size-10 shrink-0 place-items-center rounded-xs text-gray-600 transition-colors hover:bg-band hover:text-gray-900 focus-visible:-outline-offset-2', className)}
    >
      <Icon className="size-[18px]" />
    </button>
  );
}

export default function DashboardLayout() {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const accountButton = useRef<HTMLButtonElement>(null);
  const [accountAnchor, setAccountAnchor] = useState<HTMLElement | null>(null);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const handleLogout = async () => {
    setAccountAnchor(null);
    try {
      if (await logout()) navigate({ to: '/' });
    } catch {
      toast.error('Signing out failed');
    }
  };

  const isAdmin = user?.role === 'admin';
  // The annotation page is the largest, and without a job only its code is loaded
  useWarmUp([...navItems.map(({ path }) => ({ to: path })), { to: '/annotation' }]);
  const isActive = (path: string, also?: string) => (path === '/dashboard' ? pathname.replace(/\/$/, '') === path : pathname.startsWith(path) || (!!also && pathname.startsWith(also)));

  // The menu covers the page, so Escape has to close it.
  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsMobileMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isMobileMenuOpen]);

  const isAccount = isActive('/dashboard/profile', '/dashboard/admin');
  const mainNav = useMainNav();
  // The full view of Explore is there to give the images all the room.
  const { isFullView } = useExploreView();
  const isNavOpen = mainNav.isOpen && !isFullView;
  const { aside, prepare } = useNavMotion(isNavOpen);
  const toggleNav = (isByPointer: boolean) => {
    if (isByPointer) prepare();
    mainNav.toggle();
  };

  return (
    <div className="min-h-dvh max-w-full overflow-x-clip bg-canvas">
      <a
        href="#main"
        className="sr-only z-[60] rounded-xs bg-white px-4 py-2 font-medium text-brand-700 shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to the page
      </a>

      <header className="sticky top-0 z-40 border-b border-rule bg-white lg:hidden">
        <div className="flex h-16 items-center justify-between px-4">
          <Link to="/" className="flex items-center gap-2">
            <CrystalLogo size={40} live />
            <span className="text-base font-semibold text-foreground">AnnotateANU</span>
          </Link>
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="p-2 text-gray-600 hover:text-foreground"
            aria-label={isMobileMenuOpen ? 'Close the menu' : 'Open the menu'}
            aria-expanded={isMobileMenuOpen}
          >
            {isMobileMenuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </div>
        {isMobileMenuOpen && (
          <nav aria-label="Main" className="max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-rule bg-white p-4">
            {[...navItems, ...(isAdmin ? [{ path: '/dashboard/admin', label: 'Users', icon: Users }] : []), { path: '/dashboard/profile', label: 'Profile', icon: User }].map(({ path, label, icon: Icon, also }: NavItem) => (
              <Link
                key={path}
                to={path}
                onClick={() => setIsMobileMenuOpen(false)}
                aria-current={isActive(path, also) ? 'page' : undefined}
                className={cn(
                  'mb-1 flex items-center gap-3 rounded-xs px-4 py-3 text-sm transition-colors',
                  isActive(path, also) ? 'bg-brand-50 font-semibold text-gray-900' : 'text-gray-700 hover:bg-band hover:text-foreground'
                )}
              >
                <Icon className="h-4 w-4" />
                {label}
              </Link>
            ))}
            <button
              type="button"
              onClick={handleLogout}
              className="mt-4 flex w-full items-center gap-3 rounded-xs px-4 py-3 text-left text-sm text-gray-700 transition-colors hover:bg-red-50 hover:text-red-700"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </button>
            <ThemeSwitch className="mx-4 mt-3" />
            <VersionBadge className="ml-4 mt-3" />
          </nav>
        )}
      </header>

      <div className="flex">
        {/* The icons keep their distance to the edge, open or not, so that nothing jumps sideways. */}
        <aside ref={aside} className={cn('sticky top-0 z-40 hidden h-dvh shrink-0 lg:block', isNavOpen ? 'w-56' : 'w-[72px]')}>
          {/* The white and the line at its edge: always as wide as the open menu, and half out of the window when it is folded, so that it can slide */}
          <div aria-hidden="true" data-nav="ground" className={cn('absolute inset-y-0 left-0 -z-10 w-56 border-r border-rule bg-white', !isNavOpen && '-translate-x-[152px]')} />
          <div data-nav="content" className="flex h-full flex-col border-r border-transparent">
            {/* In the narrow strip the crystal turns into the button that opens the menu, as soon as the mouse or the focus is on it. It stays one button, so that it keeps the focus. */}
            <div className={cn('relative flex shrink-0 items-center', isNavOpen ? 'pl-[15px] pr-2' : 'justify-center', !isNavOpen && !isFullView && '[&>a]:transition-opacity [&>a]:duration-150 has-[>button:hover]:[&>a]:opacity-0 has-[>button:focus-visible]:[&>a]:opacity-0 [@media(hover:none)]:[&>a]:opacity-0')}>
              <Link
                to="/"
                data-nav="logo"
                aria-label="AnnotateANU, to the front page"
                title="AnnotateANU"
                {...(!isNavOpen && !isFullView && { tabIndex: -1, 'aria-hidden': true })}
                className="flex h-[69px] min-w-0 shrink-0 items-center gap-2 rounded-xs"
              >
                <CrystalLogo size={40} live />
                {isNavOpen && <span data-nav="label" className="truncate pb-[18px] text-[15px] font-semibold text-gray-900">AnnotateANU</span>}
              </Link>
              {/* Under the name, and beside its link because it is one of its own */}
              {isNavOpen && (
                <span data-nav="label" className="absolute left-[63px] top-[37px] flex">
                  <VersionBadge isSmall />
                </span>
              )}
              {!isFullView && <NavToggle isOpen={isNavOpen} onToggle={toggleNav} className={isNavOpen ? 'ml-auto' : 'absolute inset-0 m-auto bg-band text-gray-900 opacity-0 transition-opacity duration-150 hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100'} />}
            </div>
            <nav aria-label="Main" className={cn('flex w-full min-h-0 flex-1 flex-col overflow-y-auto pb-2 pt-2', isNavOpen ? 'gap-1 px-2' : 'items-center gap-2.5')}>
              {navItems.map(({ path, label, icon: Icon, also }) => {
                const active = isActive(path, also);
                return (
                  <Link
                    key={path}
                    to={path}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'group flex shrink-0 items-center rounded-xs focus-visible:-outline-offset-2',
                      isNavOpen ? 'h-10 gap-3 pl-[19px] pr-3 text-sm transition-colors' : 'w-16 flex-col gap-0.5 text-[11px] leading-4',
                      active ? 'font-semibold text-gray-900' : 'font-medium text-gray-600 hover:text-gray-900',
                      isNavOpen && (active ? 'bg-brand-50' : 'hover:bg-band')
                    )}
                  >
                    {isNavOpen ? (
                      <Icon className={cn('size-[18px] shrink-0', active && 'text-brand-700')} />
                    ) : (
                      <span className={cn('grid size-10 place-items-center rounded-xs transition-colors', active ? 'bg-brand-50 text-brand-700' : 'group-hover:bg-band')}>
                        <Icon className="size-[18px]" />
                      </span>
                    )}
                    <span data-nav="label">{label}</span>
                  </Link>
                );
              })}
            </nav>
            <button
              ref={accountButton}
              type="button"
              onClick={() => setAccountAnchor(accountAnchor ? null : accountButton.current)}
              aria-label={`${nameOf(user)}, your account`}
              aria-haspopup="menu"
              aria-expanded={accountAnchor !== null}
              title={nameOf(user)}
              className={cn('shrink-0', isNavOpen ? 'm-2 flex items-center gap-2.5 rounded-xs p-2 pl-2.5 text-left transition-colors hover:bg-band' : 'my-4 self-center rounded-full')}
            >
              <Avatar name={nameOf(user)} className={cn('size-9 shrink-0 text-xs', isAccount && 'ring-2 ring-brand-500')} />
              {isNavOpen && (
                <span data-nav="label" className="min-w-0">
                  <span className="block truncate text-sm font-medium leading-5 text-gray-900">{nameOf(user)}</span>
                  <span className="block truncate text-xs capitalize leading-4 text-gray-600">{user?.role}</span>
                </span>
              )}
            </button>
          </div>
        </aside>

        <main id="main" tabIndex={-1} className="min-h-dvh min-w-0 flex-1 overflow-x-clip outline-none">
          <Outlet />
        </main>
      </div>

      {accountAnchor && (
        <AccountMenu
          user={user}
          anchor={accountAnchor}
          onClose={() => setAccountAnchor(null)}
          onProfile={() => {
            setAccountAnchor(null);
            void navigate({ to: '/dashboard/profile' });
          }}
          onUsers={
            isAdmin
              ? () => {
                  setAccountAnchor(null);
                  void navigate({ to: '/dashboard/admin' });
                }
              : undefined
          }
          onLogout={() => void handleLogout()}
        />
      )}
    </div>
  );
}
