import { Check, ShieldQuestion, X } from 'lucide-react';
import { commandPrefix, isPersistentGrantable, type Answers, type Comment, type StoredQuestion } from '@ab/shared';
import { Button } from '../ui/components';

type PermissionComment = Comment & { question: StoredQuestion & { permission: NonNullable<StoredQuestion['permission']> } };

export const isPermissionComment = (c: Comment): c is PermissionComment => !!c.question?.permission;

/** Freigabe-Karte: der Entwickler bittet um einen gesperrten Befehl. Erlauben nimmt den Befehlsanfang in die Projektliste auf. */
export function PermissionCard({
  comment,
  onSubmit,
  busy,
}: {
  comment: PermissionComment;
  onSubmit: (answers: Answers) => void;
  busy?: boolean;
}) {
  const p = comment.question.permission;
  const prefix = commandPrefix(p.command);
  const always = isPersistentGrantable(p.command);
  const answer = comment.answers?.decision;
  const answered = !!comment.answers;
  return (
    <section
      aria-label={`Freigabe: ${p.prefix}`}
      className={`flex flex-col gap-3 rounded-lg border p-4 ${answered ? 'border-line bg-surface opacity-80' : 'border-wait bg-surface'}`}
    >
      <div className="flex items-center gap-[10px]">
        <span className="grid h-7 w-7 place-items-center rounded-pill bg-wait-soft text-wait">
          <ShieldQuestion size={15} />
        </span>
        <div>
          <div className="body-strong">Freigabe für {p.prefix}</div>
          <div className="small text-ink-muted">{comment.authorName} bittet um einen gesperrten Befehl</div>
        </div>
      </div>
      <code className="mono block overflow-x-auto rounded-md border border-line px-3 py-2">{p.command}</code>
      <p className="small m-0">{p.reason}</p>
      <p className="small m-0 text-ink-muted">
        „Nur dieses Mal“ erlaubt genau diesen Befehl für den nächsten Lauf.
        {always
          ? ` „Immer für dieses Projekt“ gibt „${prefix}“ mit beliebigen weiteren Argumenten frei.`
          : ' Dieser Befehl lässt sich nicht dauerhaft freigeben.'}
      </p>
      {answered ? (
        <div className="small flex items-center gap-2 text-ink-muted">
          <Check size={16} className="text-done" aria-hidden />
          {answer === 'always' ? 'Immer erlaubt.' : answer === 'once' || answer === 'allow' ? 'Nur dieses Mal erlaubt.' : 'Abgelehnt.'}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" loading={busy} icon={<Check size={14} />} onClick={() => onSubmit({ decision: 'once' })}>
            Nur dieses Mal
          </Button>
          {always && (
            <Button loading={busy} icon={<Check size={14} />} onClick={() => onSubmit({ decision: 'always' })}>
              Immer für dieses Projekt
            </Button>
          )}
          <Button loading={busy} icon={<X size={14} />} onClick={() => onSubmit({ decision: 'deny' })}>
            Ablehnen
          </Button>
        </div>
      )}
    </section>
  );
}
