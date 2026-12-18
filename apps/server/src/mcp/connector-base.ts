import type { z } from 'zod';
import { CONNECTOR_AUTHOR } from '@ab/shared';

/** HIVE-244: common base of all connector write tools: history entry, secret protection. (Validation: parseTicketUpdate in @ab/shared.) */

/** Names that mark a secret; no tool takes such an input and no tool output shows such a value. */
export const SECRET_KEY = /token|passw|secret|api[_-]?key|credential|authorization/i;

/** Input names of a tool shape that look like secrets (must stay empty for every tool). */
export const secretInputKeys = (shape: z.ZodRawShape): string[] => Object.keys(shape).filter((k) => SECRET_KEY.test(k));

/** Secrets only as set / not set: string values under a secret-like key are replaced; counts and flags stay. */
export function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) && typeof v === 'string' ? (v ? 'gesetzt' : 'nicht gesetzt') : redactSecrets(v)]),
    );
  }
  return value;
}

/** Throws when a tool declares a secret-like input */
export function assertNoSecretInputs(name: string, shape: z.ZodRawShape): void {
  const bad = secretInputKeys(shape);
  if (bad.length) throw new Error(`Werkzeug ${name} darf keine Geheimnisse annehmen (${bad.join(', ')})`);
}

export interface ConnectorActor {
  orchestrator?: boolean;
}

/** Who a change is attributed to in the history */
export const connectorAuthor = (who: ConnectorActor) =>
  who.orchestrator ? { role: 'orchestrator' as const, name: 'Orchestrator' } : { role: 'human' as const, name: CONNECTOR_AUTHOR };

const shown = (v: unknown): string => {
  const s = v === null || v === undefined ? '–' : typeof v === 'string' ? v : JSON.stringify(v);
  const one = s.replace(/\s+/g, ' ').trim();
  return `„${one.length > 80 ? `${one.slice(0, 79)}…` : one}“`;
};

/** "Feld: „von“ → „auf“" for every field whose value differs */
export function describeChanges(before: Record<string, unknown>, patch: Record<string, unknown>): string[] {
  return Object.entries(patch)
    .filter(([k, v]) => v !== undefined && JSON.stringify(before[k] ?? null) !== JSON.stringify(v))
    .map(([k, v]) => `${k}: ${shown(before[k])} → ${shown(v)}`);
}

/** Text of the history entry (author and time come with the comment) */
export const historyText = (changes: string[]): string => `Über den Connector geändert:\n${changes.map((c) => `- ${c}`).join('\n')}`;
