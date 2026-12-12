import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Bot, ChevronRight, LogOut, Monitor, Search, Server, ShieldCheck } from 'lucide-react';
import { authApi, useAuthStatus, useMe } from './api/auth';
import { ApiError } from './api/client';
import { useHealth } from './api/health';
import { useLiveEvents } from './live/useLiveEvents';
import { LoginPage, SetupPage } from './auth/AuthPages';
import { SecurityPage } from './auth/SecurityPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { BoardPage } from './pages/BoardPage';
import { ProjectSettingsPage } from './pages/ProjectSettingsPage';
import { ArchivePage } from './pages/ArchivePage';
import { ServerSettingsPage } from './pages/ServerSettingsPage';
import { AdminOnly } from './auth/AdminOnly';
import { MachinesPage } from './pages/MachinesPage';
import { ChatPage } from './pages/ChatPage';
import { DocsPage } from './pages/DocsPage';
import { DesignPage } from './pages/DesignPage';
import { ConsentPage } from './auth/ConsentPage';
import { AgentsPage } from './pages/AgentsPage';
import { NotificationBell } from './components/NotificationBell';
import { CommandPalette } from './components/CommandPalette';
import { useUi } from './stores/ui';
import { ThemeToggle } from './components/ThemeToggle';
import { IconButton, Skeleton } from './ui/components';
import { Toaster } from './ui/toast';

function ServerStatus() {
  const { data, isPending, isError } = useHealth();
  if (isPending) return <Skeleton className="w-24" />;
  return (
    <span className={`inline-flex items-center gap-2 text-[12px] font-medium ${isError ? 'text-error' : 'text-done'}`}>
      <span aria-hidden className="h-2 w-2 rounded-pill bg-current" />
      {isError ? 'Server nicht erreichbar' : `Server verbunden · v${data.version}`}
    </span>
  );
}

function Shell() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { projectKey } = useParams();
  const openPalette = useUi((s) => s.setPalette);
  useLiveEvents(true);

  const logout = async () => {
    await authApi.logout();
    qc.clear();
    navigate('/login', { replace: true });
  };

  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center gap-3 border-b border-line px-4 py-2">
        <Link to="/" className="flex items-center gap-2 text-ink no-underline">
          <img src="/icon.svg" alt="" width={22} height={22} />
          <span className="heading">Hivemind</span>
        </Link>
        {projectKey && (
          <>
            <ChevronRight size={14} className="text-ink-faint" />
            <Link to={`/p/${projectKey}`} className="mono text-ink-muted no-underline hover:text-ink">
              {projectKey}
            </Link>
          </>
        )}
        <ServerStatus />
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => openPalette(true)}
          className="inline-flex h-[30px] items-center gap-2 rounded-md border border-line bg-surface-sunken px-3 text-[13px] text-ink-muted transition duration-fast hover:text-ink"
        >
          <Search size={14} /> Suchen
          <kbd className="mono rounded-sm border border-line px-1 text-[11px]">Strg K</kbd>
        </button>
        <ThemeToggle />
        <NotificationBell />
        <IconButton label="Agenten" icon={<Bot size={16} />} onClick={() => navigate('/agents')} />
        <IconButton label="Rechner" icon={<Monitor size={16} />} onClick={() => navigate('/machines')} />
        <AdminOnly>
          <IconButton label="Server" icon={<Server size={16} />} onClick={() => navigate('/settings/server')} />
        </AdminOnly>
        <IconButton
          label="Sicherheit"
          icon={<ShieldCheck size={16} />}
          onClick={() => navigate('/settings/security')}
        />
        <IconButton label="Abmelden" icon={<LogOut size={16} />} onClick={() => void logout()} />
      </header>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
        <Outlet />
      </main>
      <CommandPalette />
    </div>
  );
}

/** Everything behind login. 401 → setup (no account yet) or login. */
function RequireAuth() {
  const me = useMe();
  const unauth = me.isError && me.error instanceof ApiError && me.error.status === 401;
  const status = useAuthStatus(unauth);
  const location = useLocation();
  if (me.isPending || (unauth && status.isPending)) {
    return (
      <div className="grid h-screen place-items-center" aria-label="Lädt">
        <Skeleton className="w-40" />
      </div>
    );
  }
  if (unauth)
    return (
      <Navigate to={status.data?.setupRequired ? '/setup' : '/login'} replace state={{ from: location.pathname + location.search }} />
    );
  return <Shell />;
}

export function App() {
  return (
    <>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/setup" element={<SetupPage />} />
        <Route path="/oauth/consent" element={<ConsentPage />} />
        <Route element={<RequireAuth />}>
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/settings/security" element={<SecurityPage />} />
          <Route path="/settings/server" element={<ServerSettingsPage />} />
          <Route path="/machines" element={<MachinesPage />} />
          <Route path="/agents" element={<AgentsPage />} />
          <Route path="/p/:projectKey" element={<BoardPage />} />
          <Route path="/p/:projectKey/t/:ticketKey" element={<BoardPage />} />
          <Route path="/p/:projectKey/settings" element={<ProjectSettingsPage />} />
          <Route path="/p/:projectKey/archive" element={<ArchivePage />} />
          <Route path="/p/:projectKey/chat" element={<ChatPage />} />
          <Route path="/p/:projectKey/docs" element={<DocsPage />} />
          <Route path="/p/:projectKey/design" element={<DesignPage />} />
          <Route path="*"element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <Toaster />
    </>
  );
}
