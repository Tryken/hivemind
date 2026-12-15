import { useState, type FormEvent } from 'react';
import { Check, HelpCircle, Send } from 'lucide-react';
import type { Answers, Comment, StoredQuestion } from '@ab/shared';
import { Button, Input, Textarea } from '../ui/components';

/** F-08: the agent's structured question, rendered as a form. Choices are tiles; every choice question has "other". */
export function QuestionForm({
  comment,
  onSubmit,
  busy,
}: {
  comment: Comment & { question: StoredQuestion };
  onSubmit: (answers: Answers) => void;
  busy?: boolean;
}) {
  const q = comment.question;
  const answered = !!comment.answers;
  const [answers, setAnswers] = useState<Answers>(comment.answers ?? {});
  const set = (id: string, v: string | string[]) => setAnswers((a) => ({ ...a, [id]: v }));
  const toggle = (id: string, v: string) => {
    const cur = Array.isArray(answers[id]) ? (answers[id] as string[]) : [];
    set(id, cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(answers);
  };

  return (
    <form
      onSubmit={submit}
      aria-label={`Rückfrage: ${q.title}`}
      className={`flex flex-col gap-5 rounded-lg border p-4 transition-colors duration-slow ${answered ? 'border-line bg-surface opacity-80' : 'border-wait bg-surface'}`}
    >
      <div className="flex items-center gap-[10px]">
        <span className="grid h-7 w-7 place-items-center rounded-pill bg-wait-soft text-wait">
          <HelpCircle size={15} />
        </span>
        <div>
          <div className="body-strong">{q.title}</div>
          <div className="small text-ink-muted">{comment.authorName} fragt</div>
        </div>
      </div>
      {q.questions.map((question, i) => (
        <fieldset key={question.id} disabled={answered} className="m-0 flex flex-col gap-2 border-0 p-0">
          <legend className="body-strong mb-2 flex gap-2">
            <span className="mono text-ink-muted">{i + 1}</span>
            {question.label}
          </legend>
          {question.type === 'single' &&
            question.options?.map((o) => (
              <label
                key={o.value}
                className={`flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2 max-md:min-h-11 ${answers[question.id] === o.value ? 'border-accent bg-accent-soft' : 'border-line hover:bg-surface-hover'}`}
              >
                <input
                  type="radio"
                  name={`${comment.id}-${question.id}`}
                  value={o.value}
                  checked={answers[question.id] === o.value}
                  onChange={() => set(question.id, o.value)}
                  className="mt-1 accent-accent"
                />
                <span className="flex-1">
                  <span className="body-strong">{o.label}</span>
                  {question.recommended === o.value && (
                    <span className="caption ml-2 rounded-sm bg-done-soft px-1 text-done">Empfohlen</span>
                  )}
                  {o.description && <span className="small block text-ink-muted">{o.description}</span>}
                </span>
              </label>
            ))}
          {question.type === 'multi' &&
            question.options?.map((o) => (
              <label key={o.value} className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={(answers[question.id] as string[] | undefined)?.includes(o.value) ?? false}
                  onChange={() => toggle(question.id, o.value)}
                  className="h-4 w-4 accent-accent"
                />
                <span>{o.label}</span>
                {question.recommended === o.value && <span className="caption text-done">Empfohlen</span>}
              </label>
            ))}
          {question.type === 'select' && (
            <select
              aria-label={question.label}
              value={(answers[question.id] as string | undefined) ?? ''}
              onChange={(e) => set(question.id, e.target.value)}
              className="h-8 rounded-md border border-control-border bg-surface px-2 text-ink"
            >
              <option value="">Bitte wählen</option>
              {question.options?.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                  {question.recommended === o.value ? ' (empfohlen)' : ''}
                </option>
              ))}
            </select>
          )}
          {question.type === 'text' ? (
            <Textarea
              rows={3}
              aria-label={question.label}
              placeholder={question.placeholder ?? 'Deine Antwort'}
              value={(answers[question.id] as string | undefined) ?? ''}
              onChange={(e) => set(question.id, e.target.value)}
            />
          ) : (
            question.allowOther !== false && (
              <Input
                aria-label={`${question.label}: eigene Antwort`}
                placeholder="Eigene Antwort (optional)"
                value={(answers[`${question.id}_other`] as string | undefined) ?? ''}
                onChange={(e) => set(`${question.id}_other`, e.target.value)}
              />
            )
          )}
        </fieldset>
      ))}
      <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
        <span className="small text-ink-muted">
          {answered
            ? 'Beantwortet. Das Ticket ist zurück beim Agenten.'
            : 'Nach dem Absenden arbeitet der Agent automatisch weiter.'}
        </span>
        {!answered && (
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            icon={<Send size={14} />}
            className="max-md:!h-11 max-md:!px-4"
          >
            Antworten
          </Button>
        )}
        {answered && <Check size={16} className="text-done" aria-label="Beantwortet" />}
      </div>
    </form>
  );
}
