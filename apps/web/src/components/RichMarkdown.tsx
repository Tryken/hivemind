import { useEffect, useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import Markdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { attachmentUrl, parseAttachmentRef } from '@ab/shared';

const TICKET_KEY_RE = /\b([A-Z][A-Z0-9]{1,9})-(\d+)\b/g;

/** Turns bare ticket keys (HIVE-12) into links to the ticket; skips code, existing links and other projects' text. */
export function linkTicketRefs(markdown: string, projectKey: string): string {
  return markdown
    .split(/(```[\s\S]*?```|`[^`\n]*`|\[[^\]]*\]\([^)]*\))/g)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(TICKET_KEY_RE, (m, p: string) => (p === projectKey ? `[${m}](/p/${projectKey}/t/${m})` : m)),
    )
    .join('');
}

function MermaidBlock({ code }: { code: string }) {
  const id = `mmd-${useId().replace(/:/g, '')}`;
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    void import('mermaid')
      .then(async ({ default: mermaid }) => {
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });
        const out = await mermaid.render(id, code);
        if (alive) setSvg(out.svg);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [code, id]);
  if (failed)
    return (
      <pre>
        <code>{code}</code>
      </pre>
    );
  if (svg === null)
    return (
      <div role="status" aria-label="Diagramm lädt" className="small text-ink-muted">
        Diagramm lädt
      </div>
    );
  return <div role="img" aria-label="Diagramm" className="ab-mermaid" dangerouslySetInnerHTML={{ __html: svg }} />;
}

function resolveImage(src: string | undefined): string | undefined {
  if (!src) return undefined;
  const ref = parseAttachmentRef(src);
  if (ref) return attachmentUrl({ id: ref.id });
  if (src.startsWith('/api/attachments/')) return src;
  return undefined; // external images are not loaded
}

interface Props {
  source: string;
  /** Project key: enables ticket cross-links. */
  projectKey?: string;
  /** Extra preprocessing (e.g. design refs). */
  transform?: (s: string) => string;
}

/** Shared markdown renderer: GFM tables, lazy Mermaid, attachment images, internal links. Raw HTML is dropped. */
export function RichMarkdown({ source, projectKey, transform }: Props) {
  let text = transform ? transform(source) : source;
  if (projectKey) text = linkTicketRefs(text, projectKey);
  return (
    <div className="ab-md">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={(url) =>
          url.startsWith('attachment:') || url.startsWith('/api/attachments/') ? url : defaultUrlTransform(url)
        }
        components={{
          a: ({ href, children }) =>
            href?.startsWith('/p/') ? (
              <Link to={href}>{children}</Link>
            ) : (
              <a href={href} target="_blank" rel="noreferrer noopener">
                {children}
              </a>
            ),
          img: ({ src, alt }) => {
            const url = resolveImage(src);
            if (!url) return <span>{alt ? `[Bild: ${alt}]` : '[Bild]'}</span>;
            return (
              <span className="block">
                <img src={url} alt={alt ?? ''} loading="lazy" className="max-w-full rounded-md border border-line" />
                {alt && <span className="small block text-ink-muted">{alt}</span>}
              </span>
            );
          },
          pre: ({ children }) => {
            const child = (Array.isArray(children) ? children[0] : children) as
              | { props?: { className?: string; children?: ReactNode } }
              | undefined;
            if (child?.props?.className?.includes('language-mermaid')) {
              return <MermaidBlock code={String(child.props.children ?? '').trim()} />;
            }
            return <pre>{children}</pre>;
          },
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
