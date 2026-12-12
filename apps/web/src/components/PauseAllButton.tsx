import { Pause, Play } from 'lucide-react';
import { usePauseAll } from '../api/runs';
import { Button } from '../ui/components';

/** HIVE-59: stops all agents of a project with a checkpoint / resumes them. Used in the board and the agents view. */
export function PauseAllButton({ projectKey, paused, pausedAt }: { projectKey: string; paused: boolean; pausedAt?: string | null }) {
  const { pause, resume } = usePauseAll(projectKey);
  if (paused)
    return (
      <span className="inline-flex items-center gap-2">
        <span role="status" className="rounded-sm bg-wait-soft px-2 text-[12px] font-medium text-wait">
          Angehalten
          {pausedAt ? ` seit ${new Date(pausedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}` : ''}
        </span>
        <Button size="sm" icon={<Play size={13} />} loading={resume.isPending} onClick={() => resume.mutate()}>
          Fortsetzen
        </Button>
      </span>
    );
  return (
    <Button
      size="sm"
      variant="ghost"
      icon={<Pause size={13} />}
      loading={pause.isPending}
      onClick={() => {
        if (
          window.confirm(
            `Alle Agenten in ${projectKey} anhalten? Laufende Agenten sichern ihren Zwischenstand und stoppen. Du setzt sie später mit Fortsetzen fort.`,
          )
        )
          pause.mutate();
      }}
    >
      Alle anhalten
    </Button>
  );
}
