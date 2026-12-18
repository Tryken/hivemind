import { describe, expect, it, vi } from 'vitest';
import {
  CONNECTOR_AUTHOR,
  CONNECTOR_ONLY_TOOLS,
  ORCHESTRATOR_OPS,
  UpdateTicketInputSchema,
  parseTicketUpdate,
} from '@ab/shared';
import { boardToolNames, boardToolNamesFor, orchestratorToolNames } from '@ab/shared/runner';
import { McpToolsService } from './mcp-tools.service';
import { assertNoSecretInputs, connectorAuthor, describeChanges, historyText, redactSecrets, secretInputKeys } from './connector-base';

/** server() only touches its dependencies inside the tool handlers, so the tools can be listed without them */
const handlers = () => {
  const svc = new McpToolsService(...(Array(20).fill({}) as ConstructorParameters<typeof McpToolsService>));
  const map = new Map<string, (a: never) => Promise<unknown>>();
  svc.server({ grantId: 'g', userId: 'u', projectIds: [] }, map);
  return { svc, map };
};

describe('connector base (HIVE-244)', () => {
  it('update_ticket writes a history entry with actor, from and to', async () => {
    const addComment = vi.fn().mockResolvedValue({ id: 'c' });
    const before = { id: 't', columnId: 'c1', title: 'Alt', priority: 2 };
    const board = {
      ticketByKey: vi.fn().mockResolvedValue({ ticket: before, project: { id: 'p', key: 'HIVE' } }),
      updateTicket: vi.fn().mockResolvedValue({ key: 'HIVE-1', title: 'Neu', tags: [], systemTags: [] }),
      addComment,
    };
    const svc = new McpToolsService(...(Array(20).fill({}) as ConstructorParameters<typeof McpToolsService>));
    (svc as unknown as { board: unknown }).board = board;
    const map = new Map<string, (a: never) => Promise<unknown>>();
    svc.server({ grantId: 'g', userId: 'u', projectIds: ['p'] }, map);
    await map.get('update_ticket')!({ ticket: 'HIVE-1', title: 'Neu', priority: 2 } as never);
    expect(addComment).toHaveBeenCalledTimes(1);
    const [key, author, body] = addComment.mock.calls[0]!;
    expect(key).toBe('HIVE-1');
    expect(author.name).toBe(CONNECTOR_AUTHOR);
    expect(body).toContain('title: „Alt“ → „Neu“');
    expect(body).not.toContain('priority'); // unchanged
  });

  it('uses the same validation as the UI for the same inputs', () => {
    const inputs: Record<string, unknown>[] = [
      { title: '   ' },
      { title: 'x'.repeat(201) },
      { priority: 5 },
      { type: 'epic' },
      { storyPoints: 4 },
      { tags: Array(11).fill('a').map((a, i) => `${a}${i}`) },
      {},
      { title: 'Ok', priority: 1, tags: ['a', 'a'] },
    ];
    for (const i of inputs) {
      const ui = UpdateTicketInputSchema.safeParse(i);
      let connector: unknown;
      try {
        connector = { success: true, data: parseTicketUpdate(i) };
      } catch {
        connector = { success: false };
      }
      expect((connector as { success: boolean }).success).toBe(ui.success);
      if (ui.success) expect((connector as { data: unknown }).data).toEqual(ui.data);
    }
  });

  it('no tool takes secrets and the redaction only shows set / not set', () => {
    const { map } = handlers();
    expect(map.size).toBeGreaterThan(30);
    // registration throws for secret-like inputs, so reaching here means none has one
    expect(secretInputKeys({ token: 1, password: 2, apiKey: 3, ticket: 4 } as never)).toEqual(['token', 'password', 'apiKey']);
    expect(redactSecrets({ claudeToken: 'sk-ant-abc', machineToken: '', claudeTokenSet: true, tokens: { neu: 5 }, list: [{ secret: 'x' }] })).toEqual({
      claudeToken: 'gesetzt',
      machineToken: 'nicht gesetzt',
      claudeTokenSet: true,
      tokens: { neu: 5 },
      list: [{ secret: 'gesetzt' }],
    });
  });

  it('rejects tools with secret-like inputs', () => {
    expect(() => assertNoSecretInputs('x', { ticket: 1, password: 2 } as never)).toThrow(/x darf keine Geheimnisse.*password/);
    expect(() => assertNoSecretInputs('x', { ticket: 1 } as never)).not.toThrow();
  });

  it('redaction leaves null, dates and primitives alone', () => {
    const d = new Date(0);
    expect(redactSecrets(null)).toBeNull();
    expect(redactSecrets(d)).toBe(d);
    expect(redactSecrets('x')).toBe('x');
    expect(redactSecrets({ a: null, when: d })).toEqual({ a: null, when: d });
    expect(describeChanges({ a: null, o: { x: 1 } }, { a: 'n', o: { x: 2 } })).toEqual(['a: „–“ → „n“', 'o: „{"x":1}“ → „{"x":2}“']);
  });

  it('agents do not get connector-only tools', () => {
    const { svc } = handlers();
    const registered = Object.keys((svc.server({ grantId: 'g', userId: 'u', projectIds: [] }) as unknown as { _registeredTools: object })._registeredTools);
    const map = new Set(registered);
    for (const t of CONNECTOR_ONLY_TOOLS) expect(map.has(t)).toBe(true);
    const agentLists = [boardToolNames, orchestratorToolNames, ...['consultant', 'developer', 'reviewer', 'designer', 'orchestrator'].map(boardToolNamesFor)];
    for (const list of agentLists)
      for (const t of CONNECTOR_ONLY_TOOLS) expect(list).not.toContain(`mcp__board__${t}`);
    // what the orchestrator gets from the connector is exactly ORCHESTRATOR_OPS, all real connector tools
    for (const op of Object.keys(ORCHESTRATOR_OPS)) expect(map.has(op)).toBe(true);
    // the secret check of the tool wrapper covers every registered tool (registration would have thrown)
    expect(registered.length).toBeGreaterThan(30);
  });

  it('formats history lines and the author', () => {
    expect(describeChanges({ a: 'x', b: 1 }, { a: 'x', b: 2, c: undefined })).toEqual(['b: „1“ → „2“']);
    expect(describeChanges({}, { t: 'a'.repeat(100) })[0]).toContain('…');
    expect(historyText(['a'])).toBe('Über den Connector geändert:\n- a');
    expect(connectorAuthor({}).name).toBe(CONNECTOR_AUTHOR);
    expect(connectorAuthor({ orchestrator: true }).role).toBe('orchestrator');
  });
});
