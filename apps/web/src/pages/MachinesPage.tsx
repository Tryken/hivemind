import { useState, type FormEvent } from 'react';
import { Check, Download, HardDrive, Monitor, Plus, Radio, Ban, Pencil, TriangleAlert } from 'lucide-react';
import { LOW_DISK_BYTES, RegisterMachineInputSchema, type Machine } from '@ab/shared';
import { MachineHealth } from './MachineHealth';
import { machinesApi, sortMachines, useMachineMutation, useMachines } from '../api/machines';
import { ApiError } from '../api/client';
import { useServerToken } from '../api/server-token';
import { Button, EmptyState, ErrorState, Field, Input, Skeleton } from '../ui/components';
import { PageContainer } from '../components/PageContainer';
import { RowMenu } from '../components/RowMenu';
import { toast } from '../ui/toast';
import { ago } from '../ui/time';

const OFFLINE_HINT = 'Geht ein Rechner offline, warten seine Tickets. Sie laufen weiter, sobald die App wieder verbunden ist.';
const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Server nicht erreichbar');

function StatusBadge({ m }: { m: Machine }) {
  const [label, cls] = m.revokedAt
    ? ['Gesperrt', 'bg-error-soft text-error']
    : m.online
      ? ['Online', 'bg-done-soft text-done']
      : ['Offline', 'bg-surface-hover text-ink-muted'];
  return (
    <span className={`caption inline-flex items-center gap-1 rounded-pill px-2 py-[2px] ${cls}`}>
      <span aria-hidden className="h-[6px] w-[6px] rounded-pill bg-current" />
      {label}
    </span>
  );
}

function AddMachine({ onDone }: { onDone: () => void }) {
  const register = useMachineMutation(machinesApi.register);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const parsed = RegisterMachineInputSchema.safeParse({ name: f.get('name'), token: f.get('token') });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
      return setErrors(next);
    }
    setErrors({});
    register.mutate([parsed.data.name, parsed.data.token], {
      onSuccess: (m) => {
        toast.success(`${m.name} hinzugefügt`, 'Sobald die App verbunden ist, steht der Rechner auf Online.');
        onDone();
      },
      onError: (err) => setErrors({ token: message(err) }),
    });
  };

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label="Rechner hinzufügen"
      className="flex flex-col gap-4 rounded-lg border border-accent bg-accent-soft p-5"
    >
      <p className="small m-0 text-ink">
        Öffne die Hivemind-App im Tray des Rechners, kopiere dort das Rechner-Token und füge es hier ein. Der Server
        speichert nur einen Hash davon.
      </p>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-4 max-sm:grid-cols-1">
        <Field label="Name" error={errors.name}>
          <Input name="name" placeholder="Werkstatt-PC" autoFocus />
        </Field>
        <Field label="Rechner-Token" error={errors.token}>
          <Input name="token" placeholder="hm_mt_…" className="mono" autoComplete="off" spellCheck={false} />
        </Field>
      </div>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={register.isPending} icon={<Check size={14} />}>
          Rechner hinzufügen
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Abbrechen
        </Button>
      </div>
    </form>
  );
}

/** HIVE-264: unter 768 px wird jede Tabellenzeile zur Karte, die Spaltenköpfe stehen als Beschriftung vor dem Wert. */
const CARD_TR = 'max-md:mb-3 max-md:flex max-md:flex-col max-md:rounded-lg max-md:border max-md:border-line max-md:bg-surface max-md:p-3';
const CARD_CELL = 'max-md:block max-md:min-w-0 max-md:border-b-0 max-md:px-0 max-md:py-1';
const CARD_LABEL = 'max-md:before:mr-2 max-md:before:text-ink-muted max-md:before:content-[attr(data-label)]';

function MachineRow({ m, tokenPresent }: { m: Machine; tokenPresent: boolean | undefined }) {
  const toggle = useMachineMutation(machinesApi.setClaudeToken);
  const tokenHint =
    tokenPresent === false
      ? 'Auf dem Server ist kein Claude-Token hinterlegt. Der Rechner bleibt bei seiner eigenen Anmeldung.'
      : 'Der Server gibt seinen Claude-Token an diesen Rechner weiter. Er bleibt nur im Arbeitsspeicher.';
  const [editing, setEditing] = useState(false);
  const [health, setHealth] = useState(false);
  const [pinging, setPinging] = useState(false);
  const [updating, setUpdating] = useState(false);
  const rename = useMachineMutation(machinesApi.rename);
  const revoke = useMachineMutation(machinesApi.revoke);

  const ping = async () => {
    setPinging(true);
    try {
      const r = await machinesApi.ping(m.id);
      toast.success(`${m.name} antwortet`, `Antwortzeit ${r.roundTripMs} ms`);
    } catch (e) {
      toast.error(`${m.name} antwortet nicht`, message(e));
    } finally {
      setPinging(false);
    }
  };

  // HIVE-49: silent update of the tray app; it refuses while agents run there
  const updateApp = async () => {
    setUpdating(true);
    try {
      const r = await machinesApi.updateApp(m.id);
      if (r.result === 'installing') toast.success(`${m.name} aktualisiert auf v${r.version}`, 'Die App startet gleich neu.');
      else if (r.result === 'current') toast.success(`${m.name} ist aktuell`, r.version ? `v${r.version}` : undefined);
      else if (r.result === 'building') toast.success(`${m.name}: Update wird noch gebaut`, 'Versuche es in ein paar Minuten erneut.');
      else if (r.result === 'busy') toast.error(`${m.name} arbeitet gerade`, 
          r.activeTickets?.length
            ? `Aktiv laut App: ${r.activeTickets.join(', ')}. Versuche es später erneut.`
            : 'Es laufen Agenten. Versuche es später erneut.',
        );
      else toast.error(`${m.name} kann sich nicht aktualisieren`, 'Updates gibt es nur in der installierten App.');
    } catch (e) {
      toast.error(`${m.name} antwortet nicht`, message(e));
    } finally {
      setUpdating(false);
    }
  };

  const submitName = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name')).trim();
    if (!name || name === m.name) return setEditing(false);
    rename.mutate([m.id, name], { onSuccess: () => setEditing(false), onError: (err) => toast.error(message(err)) });
  };

  const doRevoke = () => {
    if (!window.confirm(`${m.name} sperren? Laufende Agenten auf diesem Rechner werden getrennt.`)) return;
    revoke.mutate([m.id], { onError: (err) => toast.error(message(err)) });
  };

  const revoked = !!m.revokedAt;
  const lowDisk = !!m.health && m.health.disk.freeBytes < LOW_DISK_BYTES;
  return (
    <>
    <tr className={`${CARD_TR}${revoked ? ' opacity-60' : ''}`}>
      <th scope="row" className={`border-b border-line px-4 py-3 text-left font-medium ${CARD_CELL}`}>
        {editing ? (
          <form onSubmit={submitName} className="flex items-center gap-2">
            <Input name="name" defaultValue={m.name} aria-label="Neuer Name" autoFocus className="h-8" />
            <Button type="submit" size="sm" loading={rename.isPending}>
              Speichern
            </Button>
          </form>
        ) : (
          <span className="inline-flex items-center gap-2">
            <Monitor size={16} className="text-ink-muted" />
            {m.name}
          </span>
        )}
      </th>
      <td data-label="Status" className={`border-b border-line px-4 py-3 ${CARD_CELL} ${CARD_LABEL}`}>
        <StatusBadge m={m} />
      </td>
      <td data-label="App" className={`mono border-b border-line px-4 py-3 ${CARD_CELL} ${CARD_LABEL}`}>{m.appVersion ?? '–'}</td>
      <td data-label="Zuletzt gesehen" className={`small border-b border-line px-4 py-3 text-ink-muted ${CARD_CELL} ${CARD_LABEL}`}>
        {m.online ? 'jetzt' : m.lastSeenAt ? ago(m.lastSeenAt) : 'noch nie'}
      </td>
      <td data-label="Claude-Token" className={`small border-b border-line px-4 py-3 ${CARD_CELL} ${CARD_LABEL}`}>
        {revoked ? (
          '–'
        ) : (
          <label className="inline-flex items-center gap-2" title={tokenHint}>
            <input
              type="checkbox"
              checked={m.claudeTokenEnabled}
              disabled={toggle.isPending}
              aria-label={`Claude-Token für ${m.name} verteilen`}
              onChange={(e) =>
                toggle.mutate([m.id, e.target.checked], { onError: (err) => toast.error(message(err)) })
              }
            />
            {m.claudeTokenEnabled ? 'An' : 'Aus'}
          </label>
        )}
      </td>
      <td className={`border-b border-line px-4 py-3 ${CARD_CELL}`}>
        {!revoked && (
          <div className="flex justify-end max-md:justify-start">
            <RowMenu
              label={`Aktionen für ${m.name}`}
              items={[
                { label: pinging ? 'Verbindung wird getestet …' : 'Verbindung testen', icon: <Radio size={14} />, disabled: !m.online || pinging, onSelect: () => void ping() },
                { label: updating ? 'App wird aktualisiert …' : 'App aktualisieren', icon: <Download size={14} />, disabled: !m.online || updating, onSelect: () => void updateApp() },
                {
                  label: health ? 'Zustand ausblenden' : 'Zustand anzeigen',
                  icon: lowDisk ? <TriangleAlert size={14} className="text-error" /> : <HardDrive size={14} />,
                  onSelect: () => setHealth((v) => !v),
                },
                { label: 'Umbenennen', icon: <Pencil size={14} />, onSelect: () => setEditing(true) },
                { label: 'Sperren', icon: <Ban size={14} />, danger: true, onSelect: doRevoke },
              ]}
            />
          </div>
        )}
      </td>
    </tr>
    {health && !revoked && (
      <tr className="max-md:block">
        <td colSpan={6} className="border-b border-line bg-surface-sunken px-4 py-3 max-md:block">
          <MachineHealth m={m} />
        </td>
      </tr>
    )}
    </>
  );
}

/** P-10 (F-31, F-33): machines connected through the tray app. */
export function MachinesPage() {
  const machines = useMachines();
  const serverToken = useServerToken();
  const [adding, setAdding] = useState(false);

  return (
    <PageContainer width="wide" className="gap-6">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <h1 className="display m-0">Rechner</h1>
          <p className="small m-0 mt-1 text-ink-muted">
            Die Hivemind-App baut von deinem Rechner aus eine verschlüsselte Verbindung zum Server auf. Dort arbeiten
            später die Entwickler-Agenten.
          </p>
        </div>
        {!adding && (
          <Button variant="primary" icon={<Plus size={14} />} onClick={() => setAdding(true)}>
            Rechner hinzufügen
          </Button>
        )}
      </div>

      {adding && <AddMachine onDone={() => setAdding(false)} />}

      {machines.isPending ? (
        <div className="flex flex-col gap-3" aria-label="Lädt">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : machines.isError ? (
        <ErrorState message={message(machines.error)} onRetry={() => void machines.refetch()} />
      ) : machines.data.length === 0 ? (
        !adding && (
          <EmptyState
            icon={<Monitor size={20} />}
            title="Noch kein Rechner verbunden"
            description="Installiere die Hivemind-App auf dem Rechner mit deinen Projekten und füge sein Token hier ein."
            action={
              <div className="flex flex-col items-center gap-3">
                <Button variant="primary" icon={<Plus size={14} />} onClick={() => setAdding(true)}>
                  Rechner hinzufügen
                </Button>
                <p className="small m-0 max-w-[420px] text-center text-ink-muted">{OFFLINE_HINT}</p>
              </div>
            }
          />
        )
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface max-md:border-0 max-md:bg-transparent">
          <table className="w-full border-separate border-spacing-0 text-[14px] max-md:block">
            <thead className="max-md:hidden">
              <tr className="caption whitespace-nowrap text-left text-ink-muted">
                <th scope="col" className="w-[32%] border-b border-line bg-surface-sunken px-4 py-2 font-medium">
                  Rechner
                </th>
                <th scope="col" className="w-[14%] border-b border-line bg-surface-sunken px-4 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="w-[12%] border-b border-line bg-surface-sunken px-4 py-2 font-medium">
                  App
                </th>
                <th scope="col" className="w-[14%] border-b border-line bg-surface-sunken px-4 py-2 font-medium">
                  Zuletzt gesehen
                </th>
                <th scope="col" className="w-[12%] border-b border-line bg-surface-sunken px-4 py-2 font-medium">
                  Claude-Token
                </th>
                <th scope="col" className="border-b border-line bg-surface-sunken px-4 py-2">
                  <span className="sr-only">Aktionen</span>
                </th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {sortMachines(machines.data).map((m) => (
                <MachineRow key={m.id} m={m} tokenPresent={serverToken.data?.present} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {machines.data && machines.data.length > 0 && <p className="small m-0 text-ink-muted">{OFFLINE_HINT}</p>}
    </PageContainer>
  );
}
