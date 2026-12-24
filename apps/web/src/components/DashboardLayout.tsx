/**
 * Dashboard Layout
 * White sidebar on a pale page. Near-black marks where you are, blue what you can follow
 */

import {
    Boxes,
    ChevronLeft,
    ChevronRight,
    ClipboardCheck,
    Database,
    HardDrive,
    Home,
    LogOut,
    Menu,
    Sparkles,
    User,
    Users,
    X,
} from '@/components/ui/icons';
import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Link, Outlet, useLocation, useNavigate } from '@tanstack/react-router';
import { useAuth } from '../contexts/AuthContext';
import { CrystalLogo } from './crystal/CrystalLogo';
import { VersionBadge } from './ui/VersionBadge';
import { useExploreView } from '../contexts/ExploreViewContext';

interface NavItem {
  path: string;
  label: string;
  icon: React.ReactNode;
  adminOnly?: boolean;
}

const navItems: NavItem[] = [
  { path: '/dashboard', label: 'Overview', icon: <Home className="w-4 h-4" /> },
  { path: '/dashboard/profile', label: 'Profile', icon: <User className="w-4 h-4" /> },
  { path: '/dashboard/admin', label: 'Users', icon: <Users className="w-4 h-4" />, adminOnly: true },
  { path: '/dashboard/projects', label: 'Projects', icon: <Boxes className="w-4 h-4" /> },
  { path: '/dashboard/files', label: 'File Share', icon: <HardDrive className="w-4 h-4" /> },
  { path: '/dashboard/qc', label: 'Quality Control', icon: <ClipboardCheck className="w-4 h-4" /> },
  { path: '/dashboard/storage', label: 'Storage', icon: <Database className="w-4 h-4" /> },
  { path: '/dashboard/models', label: 'Models', icon: <Sparkles className="w-4 h-4" /> },
];

export default function DashboardLayout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const { isFullView } = useExploreView();

  // Combine manual collapse state with full-view mode
  const effectiveCollapsed = isSidebarCollapsed || isFullView;

  const handleLogout = async () => {
    try {
      if (await logout()) navigate({ to: '/' });
    } catch {
      toast.error('Signing out failed');
    }
  };

  const filteredNavItems = navItems.filter(
    (item) => !item.adminOnly || user?.role === 'admin'
  );

  // The menu covers the page, so Escape has to close it.
  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsMobileMenuOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isMobileMenuOpen]);

  const isActive = (path: string) => {
    if (path === '/dashboard') {
      return location.pathname === '/dashboard';
    }
    return location.pathname.startsWith(path);
  };

  return (
    <div className="min-h-screen max-w-full overflow-x-clip bg-canvas">
      <a
        href="#main"
        className="sr-only z-[60] rounded-lg bg-white px-4 py-2 font-medium text-brand-700 shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to the page
      </a>
      {/* Mobile Header */}
      <header className="lg:hidden sticky top-0 z-40 glass-strong border-b border-gray-200">
        <div className="flex items-center justify-between px-4 py-3">
          <Link to="/" className="flex items-center gap-2">
            <CrystalLogo size={40} />
            <span className="font-bold text-foreground text-xl">AnnotateANU</span>
          </Link>
          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="p-2 text-gray-600 hover:text-foreground"
            aria-label={isMobileMenuOpen ? 'Close the menu' : 'Open the menu'}
            aria-expanded={isMobileMenuOpen}
          >
            {isMobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
        </div>

        {/* Mobile Menu */}
        {isMobileMenuOpen && (
          <nav aria-label="Main" className="max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-gray-200 bg-white px-4 py-4 shadow-lg">
            {filteredNavItems.map((item) => (
              <Link
                key={item.path}
                to={item.path}
                onClick={() => setIsMobileMenuOpen(false)}
                className={`flex items-center gap-3 px-4 py-3 rounded-xl mb-1 transition-all ${
                  isActive(item.path)
                    ? 'bg-gray-200/70 text-foreground'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-foreground'
                }`}
              >
                {item.icon}
                {item.label}
              </Link>
            ))}
            <button
              onClick={handleLogout}
              className="flex items-center gap-3 px-4 py-3 rounded-xl w-full text-left text-gray-600 hover:bg-red-50 hover:text-red-600 transition-all mt-4"
            >
              <LogOut className="w-4 h-4" />
              Sign out
            </button>
            <VersionBadge className="ml-4 mt-3" />
          </nav>
        )}
      </header>

      <div className="flex">
        {/* Desktop Sidebar */}
        <aside className={`hidden lg:flex flex-col shrink-0 bg-white border-r border-gray-200 sticky top-0 h-screen overflow-y-auto transition-[width] duration-200 ease-out motion-reduce:transition-none ${effectiveCollapsed ? 'w-20' : 'w-72'}`}>
          {/* Logo */}
          <div className={`border-b border-gray-200 transition-all ${effectiveCollapsed ? 'p-4' : 'p-6'}`}>
            <button
              onClick={() => !isFullView && setIsSidebarCollapsed(!isSidebarCollapsed)}
              className="flex items-center gap-3 group w-full relative"
              title={effectiveCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={effectiveCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!effectiveCollapsed}
            >
              {!effectiveCollapsed && (
                <>
                  <CrystalLogo size={28} className="transition-opacity group-hover:opacity-0" />
                  <span className="font-bold text-foreground text-xl transition-opacity">AnnotateANU</span>
                  <ChevronLeft
                    className="absolute left-0 w-7 h-7 text-foreground opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center"
                  />
                </>
              )}
              {effectiveCollapsed && (
                <>
                  <CrystalLogo size={28} className="transition-opacity group-hover:opacity-0" />
                  <ChevronRight
                    className="absolute left-1/2 -translate-x-1/2 w-7 h-7 text-foreground opacity-0 group-hover:opacity-100 transition-opacity"
                  />
                </>
              )}
            </button>
          </div>

          {/* User Info */}
          <div className={`border-b border-gray-200 transition-all ${effectiveCollapsed ? 'p-2' : 'p-4'}`}>
            <div
              className={`flex items-center rounded-lg transition-all ${
                effectiveCollapsed ? 'w-12 h-12 justify-center bg-gray-100' : 'gap-3 px-3 py-2 bg-gray-100'
              }`}
              title={effectiveCollapsed ? `${user?.full_name || user?.username} (${user?.role})` : ''}
            >
              {effectiveCollapsed ? (
                <div className="w-8 h-8 rounded-full bg-gray-300/70 flex items-center justify-center text-foreground font-semibold text-sm">
                  {user?.full_name?.charAt(0).toUpperCase() || user?.username?.charAt(0).toUpperCase()}
                </div>
              ) : (
                <>
                  <div className="w-10 h-10 rounded-full bg-gray-300/70 flex items-center justify-center text-foreground font-semibold flex-shrink-0">
                    {user?.full_name?.charAt(0).toUpperCase() || user?.username?.charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-gray-900 truncate">{user?.full_name || user?.username}</p>
                    <p className="text-xs text-gray-500 capitalize">{user?.role}</p>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Navigation */}
          <nav aria-label="Main" className={`flex-1 transition-all ${effectiveCollapsed ? 'p-2' : 'p-4'}`}>
            {filteredNavItems.map((item) => (
              <Link
                key={item.path}
                to={item.path}
                title={effectiveCollapsed ? item.label : undefined}
                aria-label={item.label}
                aria-current={isActive(item.path) ? 'page' : undefined}
                className={`flex items-center rounded-lg mb-1 transition-colors group ${
                  effectiveCollapsed ? 'w-12 h-12 justify-center' : 'gap-3 px-4 py-2.5'
                } ${
                  isActive(item.path)
                    ? 'bg-gray-200/70 text-foreground'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-foreground'
                }`}
              >
                <span className="flex-shrink-0">{item.icon}</span>
                {!effectiveCollapsed && (
                  <>
                    <span className="flex-1">{item.label}</span>
                    <ChevronRight
                      className={`w-4 h-4 opacity-0 -translate-x-2 transition-all ${
                        isActive(item.path) ? 'opacity-100 translate-x-0' : 'group-hover:opacity-50 group-hover:translate-x-0'
                      }`}
                    />
                  </>
                )}
              </Link>
            ))}
          </nav>

          {/* Logout */}
          <div className={`border-t border-gray-200 transition-all ${effectiveCollapsed ? 'p-2' : 'p-4'}`}>
            <button
              onClick={handleLogout}
              title={effectiveCollapsed ? "Sign out" : undefined}
              aria-label="Sign out"
              className={`flex items-center rounded-lg text-left text-gray-600 hover:bg-red-50 hover:text-red-600 transition-all ${
                effectiveCollapsed ? 'w-12 h-12 justify-center' : 'w-full gap-3 px-4 py-3'
              }`}
            >
              <LogOut className="w-4 h-4 flex-shrink-0" />
              {!effectiveCollapsed && <span>Sign out</span>}
            </button>
            <div className={`mt-2 flex ${effectiveCollapsed ? 'justify-center' : 'px-4'}`}>
              <VersionBadge />
            </div>
          </div>
        </aside>

        {/* Main Content */}
        <main id="main" tabIndex={-1} className="flex-1 min-w-0 min-h-screen overflow-x-clip outline-none">
          <div className="p-4 sm:p-6 lg:p-8 max-w-full">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
