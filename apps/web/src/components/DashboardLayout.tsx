/**
 * The frame of every page behind the sign-in: a narrow rail with the main pages on a wide window, a menu on a phone.
 * Near-black marks where you are, as the tool in use does on the annotation page.
 */

import { Link, Outlet, useLocation, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import { Avatar } from '@/components/ui/Avatar';
import { Boxes, ClipboardCheck, Database, HardDrive, Home, LogOut, Menu, Sparkles, User, Users, X } from '@/components/ui/icons';
import { ThemeSwitch } from '@/components/ui/ThemeSwitch';
import { VersionBadge } from '@/components/ui/VersionBadge';
import { useAuth } from '@/contexts/AuthContext';
import { onMenuKeyDown, usePopover } from '@/hooks/usePopover';
import type { User as Account } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { CrystalLogo } from './crystal/CrystalLogo';

interface NavItem {
  path: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const navItems: NavItem[] = [
  { path: '/dashboard', label: 'Home', icon: Home },
  { path: '/dashboard/projects', label: 'Projects', icon: Boxes },
  { path: '/dashboard/files', label: 'Files', icon: HardDrive },
  { path: '/dashboard/qc', label: 'Quality', icon: ClipboardCheck },
  { path: '/dashboard/storage', label: 'Storage', icon: Database },
  { path: '/dashboard/models', label: 'Models', icon: Sparkles },
  { path: '/dashboard/admin', label: 'Users', icon: Users, adminOnly: true },
];

const nameOf = (user: Account | null) => user?.full_name || user?.username || 'You';

const menuItemClass =
  'flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600 [&_svg]:size-4 [&_svg]:shrink-0';

function AccountMenu({ user, anchor, onClose, onProfile, onLogout }: { user: Account | null; anchor: HTMLElement; onClose: () => void; onProfile: () => void; onLogout: () => void }) {
  const element = usePopover(onClose, anchor);
  const [position] = useState(() => {
    const { right, bottom } = anchor.getBoundingClientRect();
    return { left: right + 26, bottom: innerHeight - bottom };
  });
  return createPortal(
    <div ref={element} role="menu" aria-label="Your account" onKeyDown={onMenuKeyDown} style={position} className="fixed z-50 w-60 rounded-lg border border-gray-200 bg-white pb-1 shadow-xl">
      <div className="mb-1 border-b border-gray-200 px-3 py-2.5">
        <p className="truncate text-sm font-semibold text-gray-900">{nameOf(user)}</p>
        <p className="truncate text-xs text-gray-600">
          {user?.email} <span className="capitalize">({user?.role})</span>
        </p>
      </div>
      <button type="button" role="menuitem" data-start className={cn(menuItemClass, 'text-gray-800 hover:bg-gray-100')} onClick={onProfile}>
        <User />
        Profile
      </button>
      <button type="button" role="menuitem" className={cn(menuItemClass, 'text-gray-800 hover:bg-red-50 hover:text-red-700')} onClick={onLogout}>
        <LogOut />
        Sign out
      </button>
      <div className="mt-1 border-t border-gray-200 px-3 py-2.5">
        <p aria-hidden="true" className="mb-1.5 text-xs text-gray-600">
          Theme
        </p>
        <ThemeSwitch isInMenu />
      </div>
      <div className="border-t border-gray-200 px-3 pb-1 pt-2">
        <VersionBadge />
      </div>
    </div>,
    document.body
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

  const items = navItems.filter((item) => !item.adminOnly || user?.role === 'admin');
  const isActive = (path: string) => (path === '/dashboard' ? pathname.replace(/\/$/, '') === path : pathname.startsWith(path));

  // The menu covers the page, so Escape has to close it.
  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsMobileMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isMobileMenuOpen]);

  const isProfile = isActive('/dashboard/profile');

  return (
    <div className="min-h-dvh max-w-full overflow-x-clip bg-canvas">
      <a
        href="#main"
        className="sr-only z-[60] rounded-lg bg-white px-4 py-2 font-medium text-brand-700 shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to the page
      </a>

      <header className="sticky top-0 z-40 border-b border-gray-200 glass-strong lg:hidden">
        <div className="flex h-16 items-center justify-between px-4">
          <Link to="/" className="flex items-center gap-2">
            <CrystalLogo size={40} live />
            <span className="text-xl font-bold text-foreground">AnnotateANU</span>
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
          <nav aria-label="Main" className="max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-gray-200 bg-white p-4 shadow-lg">
            {[...items, { path: '/dashboard/profile', label: 'Profile', icon: User }].map(({ path, label, icon: Icon }) => (
              <Link
                key={path}
                to={path}
                onClick={() => setIsMobileMenuOpen(false)}
                aria-current={isActive(path) ? 'page' : undefined}
                className={cn(
                  'mb-1 flex items-center gap-3 rounded-lg px-4 py-3 transition-colors',
                  isActive(path) ? 'bg-primary text-primary-foreground' : 'text-gray-700 hover:bg-gray-100 hover:text-foreground'
                )}
              >
                <Icon className="h-4 w-4" />
                {label}
              </Link>
            ))}
            <button
              type="button"
              onClick={handleLogout}
              className="mt-4 flex w-full items-center gap-3 rounded-lg px-4 py-3 text-left text-gray-700 transition-colors hover:bg-red-50 hover:text-red-700"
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
        <aside className="sticky top-0 z-40 hidden h-dvh w-[72px] shrink-0 flex-col items-center border-r border-gray-200 bg-white lg:flex">
          <Link to="/" aria-label="AnnotateANU, to the front page" title="AnnotateANU" className="flex h-[69px] shrink-0 items-center rounded-lg">
            <CrystalLogo size={40} live />
          </Link>
          <nav aria-label="Main" className="flex w-full min-h-0 flex-1 flex-col items-center gap-2.5 overflow-y-auto pb-2 pt-2">
            {items.map(({ path, label, icon: Icon }) => {
              const active = isActive(path);
              return (
                <Link
                  key={path}
                  to={path}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'group flex w-16 shrink-0 flex-col items-center gap-0.5 rounded-lg text-[11px] leading-4 focus-visible:-outline-offset-2',
                    active ? 'font-semibold text-gray-900' : 'font-medium text-gray-600 hover:text-gray-900'
                  )}
                >
                  <span className={cn('grid size-10 place-items-center rounded-lg transition-colors', active ? 'bg-primary text-primary-foreground' : 'group-hover:bg-gray-100')}>
                    <Icon className="size-[18px]" />
                  </span>
                  {label}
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
            className="my-4 shrink-0 rounded-full"
          >
            <Avatar name={nameOf(user)} className={cn('size-9 bg-gray-200 text-xs text-gray-900 transition-colors hover:bg-gray-300', isProfile && 'bg-primary text-primary-foreground hover:bg-primary-hover')} />
          </button>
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
          onLogout={() => void handleLogout()}
        />
      )}
    </div>
  );
}
