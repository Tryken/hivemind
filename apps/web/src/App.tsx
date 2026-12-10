import { useHealth } from './api/health';
import { ThemeToggle } from './components/ThemeToggle';

function ServerStatus() {
  const { data, isPending, isError } = useHealth();
  if (isPending) return <span aria-hidden className="block h-[10px] w-24 animate-pulse rounded-sm bg-surface-hover" />;
  const tone = isError ? 'text-error' : 'text-done';
  return (
    <span className={`inline-flex items-center gap-2 text-[12px] font-medium ${tone}`}>
      <span aria-hidden className="h-2 w-2 rounded-pill bg-current" />
      {isError ? 'Server nicht erreichbar' : `Server verbunden · v${data.version}`}
    </span>
  );
}

export function App() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center gap-3 border-b border-line px-4 py-2">
        <span className="heading">Hivemind</span>
        <ServerStatus />
        <span className="flex-1" />
        <ThemeToggle />
      </header>
      <main className="grid flex-1 place-items-center">
        <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
          <div className="heading">Noch keine Projekte</div>
          <p className="small max-w-[340px] text-ink-muted">
            Lege dein erstes Projekt an. Danach kannst du dem Orchestrator schreiben oder selbst Tickets anlegen.
          </p>
        </div>
      </main>
    </div>
  );
}
