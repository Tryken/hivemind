import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { ChevronRight, Plus, Search } from 'lucide-react';
import { NewTicketDialog } from './components/NewTicketDialog';
import { parseShare, takeSharedFiles } from './share';
import { authApi, useAuthStatus, useMe } from './api/auth';
import { ApiError } from './api/client';
import { useLiveEvents } from './live/useLiveEvents';
import { LoginPage, SetupPage } from './auth/AuthPages';
import { SecurityPage } from './auth/SecurityPage';
import { NotificationSettingsPage, PushPrompt } from './pages/NotificationSettingsPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { InboxPage } from './pages/InboxPage';
import { BoardPage } from './pages/BoardPage';
import { BacklogPage } from './pages/BacklogPage';
import { ProjectSettingsPage } from './pages/ProjectSettingsPage';
import { ArchivePage } from './pages/ArchivePage';
import { EpicsPage } from './pages/EpicsPage';
import { ServerSettingsPage } from './pages/ServerSettingsPage';
import { ReleasesPage } from './pages/ReleasesPage';
import { MachinesPage } from './pages/MachinesPage';
import { ChatPage } from './pages/ChatPage';
import { DocsPage } from './pages/DocsPage';
import { DesignPage } from './pages/DesignPage';
import { ConsentPage } from './auth/ConsentPage';
import { AgentsPage } from './pages/AgentsPage';
import { AgentDetailPage } from './pages/AgentDetailPage';
import { AgentSetupPage } from './pages/AgentSetupPage';
import { AgentLibraryPage } from './pages/AgentLibraryPage';
import { UsagePage } from './pages/UsagePage';
import { NotificationBell } from './components/NotificationBell';
import { CommandPalette } from './components/CommandPalette';
import { useUi } from './stores/ui';
import { ThemeToggle } from './components/ThemeToggle';
import { Sidebar } from './components/Sidebar';
import { Skeleton } from './ui/components';
import { Toaster } from './ui/toast';

function Shell() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { projectKey } = useParams();
  const openPalette = useUi((s) => s.setPalette);
  const openNewTicket = useUi((s) => s.openNewTicket);
  useLiveEvents(true);

  const logout = async () => {
    await authApi.logout();
    qc.clear();
    navigate('/login', { replace: true });
  };

  return (
    <div className="flex h-screen h-dvh flex-col-reverse overflow-hidden md:flex-row">
      <Sidebar onLogout={() => void logout()} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-3 border-b border-line px-4 py-2 pt-[calc(0.5rem+var(--safe-top))] md:pt-2">
        {projectKey && (
          <>
            <span className="text-[12px] text-ink-faint">Projekt</span>
            <ChevronRight size={14} className="text-ink-faint" />
            <Link to={`/p/${projectKey}`} className="mono text-ink-muted no-underline hover:text-ink">
              {projectKey}
            </Link>
          </>
        )}
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => openNewTicket()}
          aria-label="Neues Ticket"
          className="inline-flex h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-2 rounded-md bg-accent px-2 text-[13px] text-on-accent transition duration-fast hover:brightness-105 md:h-[30px] md:min-w-0 md:px-3"
        >
          <Plus size={16} aria-hidden /> <span className="hidden md:inline">Neues Ticket</span>
        </button>
        <button
          type="button"
          onClick={() => openPalette(true)}
          aria-label="Suchen"
          className="inline-flex h-[30px] shrink-0 items-center gap-2 rounded-md border border-line bg-surface-sunken px-2 sm:px-3 text-[13px] text-ink-muted transition duration-fast hover:text-ink"
        >
          <Search size={14} aria-hidden /> <span className="hidden sm:inline">Suchen</span>
          <kbd className="mono hidden whitespace-nowrap rounded-sm border border-line px-1 text-[11px] sm:inline">Strg K</kbd>
        </button>
        <div className="max-[399px]:hidden">
          <ThemeToggle />
        </div>
        <NotificationBell />
      </header>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        <Outlet />
      </main>
      </div>
      <CommandPalette />
      <NewTicketDialog />
      <PushPrompt />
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

/** HIVE-117: on phones the inbox is the start page; desktop keeps the project list. */
const PHONE_QUERY = '(max-width: 767px)';
export function Home() {
  const phone = typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(PHONE_QUERY).matches;
  return phone ? <Navigate to="/posteingang" replace /> : <ProjectsPage />;
}

/** HIVE-126: share target landing page (behind login, so the share survives a login detour via `state.from`). */
export function SharePage() {
  const { search } = useLocation();
  const open = useUi((s) => s.openNewTicket);
  useEffect(() => {
    const shared = parseShare(search);
    let live = true;
    void takeSharedFiles(shared.files)
      .catch(() => [])
      .then((files) => live && open({ title: shared.title, text: shared.text, files, shared: true }));
    return () => {
      live = false;
    };
  }, [search, open]);
  return <Navigate to="/posteingang" replace />;
}

export function App() {
  return (
    <>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/setup" element={<SetupPage />} />
        <Route path="/oauth/consent" element={<ConsentPage />} />
        <Route element={<RequireAuth />}>
          <Route path="/" element={<Home />} />
          <Route path="/projekte" element={<ProjectsPage />} />
          <Route path="/posteingang" element={<InboxPage />} />
          <Route path="/teilen" element={<SharePage />} />
          <Route path="/settings/security" element={<SecurityPage />} />
          <Route path="/settings/notifications" element={<NotificationSettingsPage />} />
          <Route path="/settings/server"element={<ServerSettingsPage />} />
          <Route path="/releases" element={<ReleasesPage />} />
          <Route path="/machines"element={<MachinesPage />} />
          <Route path="/agents" element={<AgentsPage />} />
          <Route path="/agents/:id/einrichtung" element={<AgentSetupPage />} />
          <Route path="/agents/bibliothek" element={<AgentLibraryPage />} />
          <Route path="/agents/:agentId" element={<AgentDetailPage />} />
          <Route path="/p/:projectKey" element={<BoardPage />} />
          <Route path="/p/:projectKey/t/:ticketKey" element={<BoardPage />} />
          <Route path="/p/:projectKey/backlog" element={<BacklogPage />} />
          <Route path="/p/:projectKey/backlog/t/:ticketKey" element={<BoardPage />} />
          <Route path="/p/:projectKey/settings/:section?" element={<ProjectSettingsPage />} />
          <Route path="/p/:projectKey/archive" element={<ArchivePage />} />
          <Route path="/p/:projectKey/epics" element={<EpicsPage />} />
          <Route path="/p/:projectKey/chat" element={<ChatPage />} />
          <Route path="/p/:projectKey/docs" element={<DocsPage />} />
          <Route path="/p/:projectKey/design" element={<DesignPage />} />
          <Route path="/p/:projectKey/usage" element={<UsagePage />} />
          <Route path="/usage" element={<UsagePage />} />
          <Route path="*"element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <Toaster />
    </>
  );
}
