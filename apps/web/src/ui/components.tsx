import {
  cloneElement,
  forwardRef,
  isValidElement,
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { ArrowLeft, Bookmark, Bug, Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { TICKET_TYPE_LABELS, type AgentRole, type AgentState, type TicketType } from '@ab/shared';

/* Component set mirrors the Agenten-Board design system (design/README.md). Tokens only. */

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  icon?: ReactNode;
  loading?: boolean;
};
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, loading, className, children, disabled, ...rest },
  ref,
) {
  const variants = {
    primary: 'bg-accent border-accent text-on-accent hover:brightness-105',
    secondary: 'bg-surface border-line text-ink hover:bg-surface-hover',
    ghost: 'bg-transparent border-transparent text-ink-muted hover:text-ink hover:bg-surface-hover',
    danger: 'bg-error-soft border-error-soft text-error',
  };
  // Disabled: eigene gedämpfte Fläche statt halbtransparentem Orange (kein Braunton).
  const disabledStyle =
    variant === 'ghost'
      ? 'disabled:opacity-50'
      : 'disabled:border-line disabled:bg-surface-sunken disabled:text-ink-muted disabled:opacity-70 disabled:hover:brightness-100';
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center gap-[6px] whitespace-nowrap rounded-md border font-medium transition duration-fast ease-out active:scale-[.97] disabled:cursor-default',
        size === 'md' ? 'h-8 px-3 text-[14px]' : 'h-[26px] px-2 text-[13px]',
        variants[variant],
        disabledStyle,
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 size={14} className="shrink-0 animate-spin" /> : icon}
      {children != null && <span className="inline-flex items-center gap-[6px] whitespace-nowrap">{children}</span>}
    </button>
  );
});

/** Einheitlicher Zurück-Link mit Pfeil links. */
export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1 text-[13px] text-ink-muted no-underline hover:text-ink">
      <ArrowLeft size={14} aria-hidden /> {children}
    </Link>
  );
}

export function IconButton({
  label,
  icon,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        'inline-grid h-[30px] w-[30px] place-items-center rounded-md text-ink-muted transition duration-fast ease-out hover:bg-surface-hover hover:text-ink active:scale-[.92]',
        className,
      )}
      {...rest}
    >
      {icon}
    </button>
  );
}

/** Label above, hint or error below; the control gets id, aria-describedby and aria-invalid wired up. */
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label?: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error ?? hint;
  const control = isValidElement<Record<string, unknown>>(children)
    ? cloneElement(children, {
        id,
        'aria-describedby': note ? noteId : undefined,
        'aria-invalid': error ? true : undefined,
      })
    : children;
  return (
    <div className="flex min-w-0 flex-col gap-[6px]">
      {label && (
        <label htmlFor={id} className="text-[13px] font-medium">
          {label}
        </label>
      )}
      {control}
      {note && (
        <span id={noteId} className={cx('text-[12px]', error ? 'text-error' : 'text-ink-muted')}>
          {note}
        </span>
      )}
    </div>
  );
}

const inputClass =
  'w-full rounded-md border border-control-border bg-surface px-3 py-[6px] text-ink placeholder:text-ink-faint transition duration-fast ease-out hover:border-ink-muted focus:border-focus-ring focus:shadow-[0_0_0_3px_var(--accent-soft)] focus:outline-none';
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} className={cx(inputClass, 'min-h-[34px]', className)} {...rest} />;
});
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...rest },
  ref,
) {
  return <textarea ref={ref} className={cx(inputClass, 'resize-y', className)} {...rest} />;
});

const STATUS: Record<AgentState, [string, string]> = {
  working: ['Arbeitet', 'text-run'],
  waiting: ['Wartet auf Entscheidung', 'text-wait'],
  idle: ['In Warteschlange', 'text-ink-muted'],
  paused: ['Pausiert', 'text-ink-muted'],
  done: ['Fertig', 'text-done'],
  error: ['Fehler', 'text-error'],
};
/** HIVE-51: reported progress ("ca." = the agent estimates); renders nothing without a report */
export function RunProgress({ live }: { live?: { percent: number; doing: string; next: string } | null }) {
  if (!live) return null;
  return (
    <div className="flex flex-col gap-1" data-testid="run-progress">
      <div className="flex items-center gap-2 text-[12px] text-ink-muted">
        <span className="mono text-ink">{`ca. ${live.percent} %`}</span>
        <span className="truncate" title={`Noch offen: ${live.next}`}>
          {live.doing}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Fortschritt (geschätzt)"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={live.percent}
        className="h-1 overflow-hidden rounded-full bg-line"
      >
        <div className="h-full bg-accent" style={{ width: `${live.percent}%` }} />
      </div>
    </div>
  );
}

export function AgentStatus({ state }: { state: AgentState }) {
  const [label, tone] = STATUS[state];
  return (
    <span className={cx('inline-flex items-center gap-[6px] text-[12px] font-medium', tone)}>
      <span className="relative h-2 w-2 rounded-pill bg-current">
        {state === 'working' && <span className="absolute inset-0 animate-ping rounded-pill bg-current opacity-70" />}
      </span>
      {label}
    </span>
  );
}

/** HIVE-30: icon + token colour; the label is read by screen readers, the icon is decorative. */
export function TicketTypeBadge({ type }: { type: TicketType }) {
  const bug = type === 'bug';
  const Icon = bug ? Bug : Bookmark;
  return (
    <span
      title={TICKET_TYPE_LABELS[type]}
      className={`inline-flex h-5 items-center gap-1 rounded-sm px-[5px] text-[11px] font-medium ${
        bug ? 'bg-error-soft text-error' : 'bg-accent-soft text-accent'
      }`}
    >
      <Icon size={12} aria-hidden="true" />
      <span className="sr-only">{TICKET_TYPE_LABELS[type]}</span>
    </span>
  );
}

/** HIVE-22: tag chip; system tags (set by the board) look different and cannot be removed. */
export function TagChip({
  tag,
  system,
  onRemove,
  onClick,
  active,
}: {
  tag: string;
  system?: boolean;
  onRemove?: () => void;
  onClick?: () => void;
  active?: boolean;
}) {
  const tone = system
    ? tag === 'Angehalten: Schleife'
      ? 'bg-error-soft text-error'
      : 'bg-wait-soft text-wait'
    : active
      ? 'bg-accent-soft text-ink border border-control-border'
      : 'border border-line text-ink-muted';
  return (
    <span
      data-system={system ? 'true' : undefined}
      className={`inline-flex items-center gap-1 rounded-sm px-[6px] text-[11px] font-medium ${tone}`}
    >
      {onClick ? (
        <button type="button" aria-pressed={!!active} onClick={onClick} className="cursor-pointer bg-transparent p-0">
          {tag}
        </button>
      ) : (
        tag
      )}
      {onRemove && !system && (
        <button
          type="button"
          aria-label={`Tag ${tag} entfernen`}
          onClick={onRemove}
          className="cursor-pointer bg-transparent p-0 leading-none"
        >
          ×
        </button>
      )}
    </span>
  );
}

export function StoryPoints({ value }: { value: number }) {
  return (
    <span
      title={`${value} Storypoints`}
      className="mono inline-grid h-5 min-w-[22px] place-items-center rounded-sm border border-line px-[5px] text-[11px] text-ink-muted"
    >
      {value}
    </span>
  );
}

const ROLE: Record<AgentRole, [string, string, string]> = {
  orchestrator: ['O', 'Orchestrator', 'bg-accent text-on-accent'],
  consultant: ['C', 'Consultant', 'bg-wait-soft text-wait'],
  developer: ['E', 'Entwickler', 'bg-run-soft text-run'],
  reviewer: ['R', 'Reviewer', 'bg-accent-soft text-accent'],
  designer: ['D', 'Designer', 'bg-accent-soft text-accent'],
  human: ['Du', 'Du', 'bg-ink text-bg'],
};
export function AgentAvatar({ role, initials, small }: { role: AgentRole; initials?: string; small?: boolean }) {
  const [short, name, tone] = ROLE[role];
  return (
    <span
      title={name}
      className={cx(
        'inline-grid flex-none place-items-center rounded-pill font-semibold',
        small ? 'h-[22px] w-[22px] text-[10px]' : 'h-7 w-7 text-[11px]',
        tone,
      )}
    >
      {initials ?? short}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden className={cx('block h-[10px] animate-pulse rounded-sm bg-surface-hover', className)} />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
      <span className="mb-2 grid h-11 w-11 place-items-center rounded-lg border border-line bg-surface text-ink-muted">
        {icon}
      </span>
      <div className="heading">{title}</div>
      {description && <p className="small mb-2 max-w-[340px] text-ink-muted">{description}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-6 py-8 text-center">
      <div className="heading text-error">Das hat nicht geklappt</div>
      <p className="small max-w-[380px] text-ink-muted">{message}</p>
      {onRetry && <Button onClick={onRetry}>Erneut versuchen</Button>}
    </div>
  );
}
