import { useEffect, useState, type FormEvent } from 'react';
import { PageContainer } from '../components/PageContainer';
import { Link, useLocation, useParams } from 'react-router-dom';
import { RichMarkdown } from '../components/RichMarkdown';
import { BookOpen, ChevronRight, Gavel, ListTree, Search, Ticket } from 'lucide-react';
import type { TopicNode } from '@ab/shared';
import { ApiError } from '../api/client';
import { useDecisions, useDocDetail, useDocSearch, useProjectDoc, useTicketDocs, useToc } from '../api/docs';
import { Button, EmptyState, ErrorState, Input, Skeleton } from '../ui/components';

const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Server nicht erreichbar');

function Loading({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-2 p-4">
      <Skeleton className="w-1/3" />
      <Skeleton className="w-full" />
      <Skeleton className="w-2/3" />
    </div>
  );
}

/** Raw HTML in the source is dropped (react-markdown never renders it without rehype-raw; skipHtml makes it explicit). */
function SafeMarkdown({ source, project }: { source: string; project: string }) {
  return <RichMarkdown source={source} projectKey={project} />;
}

function Section({ title, icon, children, id }: { title: string; icon: React.ReactNode; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="scroll-mt-4 rounded-lg border border-line bg-surface">
      <h2 className="heading m-0 flex items-center gap-2 border-b border-line px-4 py-3">
        {icon} {title}
      </h2>
      {children}
    </section>
  );
}

function ProjectDocSection({ project }: { project: string }) {
  const q = useProjectDoc(project);
  return (
    <Section id="docs-inhalt" title="Projektdokument" icon={<BookOpen size={16} />}>
      {q.isPending ? (
        <Loading label="Projektdokument lädt" />
      ) : q.isError ? (
        <ErrorState message={message(q.error)} onRetry={() => void q.refetch()} />
      ) : q.data.projectDoc.trim() === '' ? (
        <EmptyState
          icon={<BookOpen size={18} />}
          title="Noch keine Projektdokumentation"
          description="Sobald der Orchestrator oder du das Projektdokument füllst, erscheint es hier."
        />
      ) : (
        <div className="p-4">
          <SafeMarkdown source={q.data.projectDoc} project={project} />
        </div>
      )}
    </Section>
  );
}

function DecisionsSection({ project }: { project: string }) {
  const q = useDecisions(project);
  return (
    <Section id="docs-entscheidungen" title="Entscheidungen" icon={<Gavel size={16} />}>
      {q.isPending ? (
        <Loading label="Entscheidungen laden" />
      ) : q.isError ? (
        <ErrorState message={message(q.error)} onRetry={() => void q.refetch()} />
      ) : q.data.state === 'unavailable' ? (
        <ErrorState
          message="Der Wissensgraph ist gerade nicht erreichbar. Prüfe die Neo4j-Verbindung."
          onRetry={() => void q.refetch()}
        />
      ) : q.data.items.length === 0 ? (
        <EmptyState
          icon={<Gavel size={18} />}
          title="Noch keine Entscheidungen"
          description="Entscheidungen, die Agenten nach einem Ticket festhalten, werden hier gelistet."
        />
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {q.data.items.map((d) => (
            <li key={d.id} className="flex flex-col gap-1 border-b border-line px-4 py-3 last:border-b-0">
              <div className="flex items-center gap-2">
                <span className="font-medium">{d.title}</span>
                {d.ticketKey && (
                  <Link to={`/p/${project}/t/${d.ticketKey}`} className="mono small">
                    {d.ticketKey}
                  </Link>
                )}
              </div>
              <p className="small m-0 text-ink-muted">{d.summary}</p>
              {d.symbols.length > 0 && (
                <ul aria-label="Code-Symbole" className="m-0 flex list-none flex-wrap gap-2 p-0">
                  {d.symbols.map((s) => (
                    <li key={`${s.path}#${s.symbol ?? ''}`} className="mono caption rounded-sm bg-surface-hover px-2">
                      {s.symbol ? `${s.path} · ${s.symbol}` : s.path}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function TicketDocsSection({ project }: { project: string }) {
  const q = useTicketDocs(project);
  return (
    <Section id="docs-tickets" title="Tickets" icon={<Ticket size={16} />}>
      {q.isPending ? (
        <Loading label="Ticket-Doku lädt" />
      ) : q.isError ? (
        <ErrorState message={message(q.error)} onRetry={() => void q.refetch()} />
      ) : q.data.state === 'unavailable' ? (
        <ErrorState
          message="Der Wissensgraph ist gerade nicht erreichbar. Prüfe die Neo4j-Verbindung."
          onRetry={() => void q.refetch()}
        />
      ) : q.data.items.length === 0 ? (
        <EmptyState
          icon={<Ticket size={18} />}
          title="Noch keine Ticket-Einträge"
          description="Sobald ein Ticket nach „Fertig“ wechselt, erscheint hier sein Eintrag."
        />
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {q.data.items.map((t) => (
            <li key={t.key} className="flex flex-col gap-1 border-b border-line px-4 py-3 last:border-b-0">
              <div className="flex items-center gap-2">
                <Link to={`/p/${project}/t/${t.key}`} className="mono small">
                  {t.key}
                </Link>
                <span className="font-medium">{t.title.replace(`${t.key}: `, '')}</span>
              </div>
              <p className="small m-0 text-ink-muted">{t.summary}</p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Detail({ project, id, onSelect }: { project: string; id: string; onSelect: (id: string) => void }) {
  const q = useDocDetail(project, id);
  if (q.isPending) return <Loading label="Details laden" />;
  if (q.isError) return <ErrorState message={message(q.error)} onRetry={() => void q.refetch()} />;
  const { node, related } = q.data;
  return (
    <article aria-label="Details" className="flex flex-col gap-2 p-4">
      <h3 className="heading m-0">{node.title}</h3>
      <SafeMarkdown source={node.text || node.summary} project={project} />
      {related.length > 0 && (
        <ul aria-label="Verknüpft" className="small m-0 flex list-none flex-col gap-1 p-0">
          {related.map((r) => (
            <li key={`${r.relation}:${r.direction}:${r.id}`}>
              <button
                type="button"
                onClick={() => onSelect(r.id)}
                className="small bg-transparent p-0 text-left text-accent hover:underline"
              >
                {r.direction === 'out' ? '→' : '←'} {r.relation} · {r.title}
              </button>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function TocItem({
  node,
  selected,
  onSelect,
}: {
  node: TopicNode;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (node.children.length === 0) {
    return (
      <li>
        <button
          type="button"
          onClick={() => onSelect(node.id)}
          aria-current={selected === node.id ? 'true' : undefined}
          className="small flex w-full bg-transparent px-2 py-1 text-left hover:bg-surface-hover"
        >
          {node.title}
        </button>
      </li>
    );
  }
  // a section with subsections (e.g. "API" with Login, Board, …): the chevron folds, the title opens its own text
  if (node.type === 'entry') {
    return (
      <li>
        <div className="flex items-center">
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${node.title} ${open ? 'einklappen' : 'aufklappen'}`}
            onClick={() => setOpen(!open)}
            className="flex items-center bg-transparent px-1 py-1 hover:bg-surface-hover"
          >
            <ChevronRight size={14} className={`transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => onSelect(node.id)}
            aria-current={selected === node.id ? 'true' : undefined}
            className="small flex-1 bg-transparent px-1 py-1 text-left hover:bg-surface-hover"
          >
            {node.title}
          </button>
          <span className="caption pr-2 text-ink-muted" aria-label={`${node.count} Einträge`}>
            {node.count}
          </span>
        </div>
        {open && (
          <ul className="m-0 ml-3 list-none border-l border-line p-0">
            {node.children.map((c) => (
              <TocItem key={c.id} node={c} selected={selected} onSelect={onSelect} />
            ))}
          </ul>
        )}
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="small flex w-full items-center gap-1 bg-transparent px-2 py-1 text-left font-medium hover:bg-surface-hover"
      >
        <ChevronRight size={14} className={`transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} />
        <span className="flex-1">{node.title}</span>
        <span className="caption text-ink-muted" aria-label={`${node.count} Einträge`}>
          {node.count}
        </span>
      </button>
      {open && (
        <ul className="m-0 ml-3 list-none border-l border-line p-0">
          {node.children.map((c) => (
            <TocItem key={c.id} node={c} selected={selected} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </li>
  );
}

function TocSection({ project, selected, onSelect }: { project: string; selected: string | null; onSelect: (id: string) => void }) {
  const q = useToc(project);
  return (
    <nav aria-label="Inhaltsverzeichnis" className="rounded-lg border border-line bg-surface">
      <h2 className="heading m-0 flex items-center gap-2 border-b border-line px-4 py-3">
        <ListTree size={16} /> Inhalt
      </h2>
      {q.isPending ? (
        <Loading label="Inhaltsverzeichnis lädt" />
      ) : q.isError ? (
        <ErrorState message={message(q.error)} onRetry={() => void q.refetch()} />
      ) : q.data.topics.length === 0 ? (
        <EmptyState
          icon={<ListTree size={18} />}
          title="Noch kein Inhaltsverzeichnis"
          description="Sobald Dokumentation indexiert ist, erscheinen hier die Themen."
        />
      ) : (
        <ul className="m-0 list-none p-2">
          {q.data.topics.map((t) => (
            <TocItem key={t.id} node={t} selected={selected} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </nav>
  );
}

function SearchSection({ project, selected, setSelected }: { project: string; selected: string | null; setSelected: (id: string | null) => void }) {
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const search = useDocSearch(project, query);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSelected(null);
    setQuery(input.trim());
  };

  return (
    <Section title="Suche" icon={<Search size={16} />}>
      <form onSubmit={submit} role="search" className="flex gap-2 p-4">
        <Input
          aria-label="Dokumentation durchsuchen"
          placeholder="Begriff eingeben"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <Button type="submit" disabled={input.trim() === ''}>
          Suchen
        </Button>
      </form>
      {query !== '' && search.isPending && <Loading label="Suche läuft" />}
      {search.isError && <ErrorState message={message(search.error)} onRetry={() => void search.refetch()} />}
      {search.data && (
        <>
          {search.data.stub && (
            <p role="note" className="small m-0 px-4 pb-3 text-ink-muted">
              Platzhalter: Die Suche ist noch nicht angebunden und liefert vorerst keine Treffer.
            </p>
          )}
          {search.data.hits.length === 0 ? (
            <EmptyState
              icon={<Search size={18} />}
              title="Keine Treffer"
              description="Zu diesem Begriff gibt es keine Einträge. Versuche einen anderen Suchbegriff."
            />
          ) : (
            <ul aria-label="Treffer" className="m-0 flex list-none flex-col p-0">
              {search.data.hits.map((h) => (
                <li key={h.id} className="border-t border-line">
                  <button
                    type="button"
                    onClick={() => setSelected(h.id)}
                    aria-pressed={selected === h.id}
                    className="flex w-full flex-col gap-1 bg-transparent px-4 py-3 text-left hover:bg-surface-hover"
                  >
                    <span className="font-medium">{h.title}</span>
                    {h.path && h.path.length > 0 && (
                      <span className="caption text-ink-muted" aria-label="Themenpfad">
                        {h.path.join(' › ')}
                      </span>
                    )}
                    <span className="small text-ink-muted">{h.summary}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Section>
  );
}

export function DocsPage() {
  const { projectKey = '' } = useParams();
  const [selected, setSelected] = useState<string | null>(null);
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: 'start' });
  }, [hash]);
  return (
    <PageContainer width="wide">
      <h1 className="heading m-0">Docs</h1>
      <SearchSection project={projectKey} selected={selected} setSelected={setSelected} />
      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-[280px_1fr]">
        <TocSection project={projectKey} selected={selected} onSelect={setSelected} />
        <div className="flex min-w-0 flex-col gap-4">
          {selected && (
            <Section title="Eintrag" icon={<BookOpen size={16} />}>
              <Detail project={projectKey} id={selected} onSelect={setSelected} />
            </Section>
          )}
          <ProjectDocSection project={projectKey} />
          <DecisionsSection project={projectKey} />
          <TicketDocsSection project={projectKey} />
        </div>
      </div>
    </PageContainer>
  );
}
