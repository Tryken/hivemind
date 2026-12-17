import { randomUUID } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { LibraryAgent, SetupChatState, SetupMessage, UpdateLibraryAgentInput } from '@ab/shared';
import { AgentsService } from './agents.service';

/**
 * HIVE-215: setup chat per agent. A proposal never changes the agent; only `apply` does (and creates the new version).
 * The chat is kept in memory (lost on restart); the orchestrator run that writes proposals calls `propose`.
 */
@Injectable()
export class AgentSetupService {
  private readonly chats = new Map<string, SetupMessage[]>();

  constructor(private readonly agents: AgentsService) {}

  async state(agentId: string): Promise<SetupChatState> {
    await this.agents.get(agentId);
    return { messages: this.chats.get(agentId) ?? [], busy: false };
  }

  private push(agentId: string, m: Omit<SetupMessage, 'id' | 'createdAt'>): SetupMessage {
    const msg: SetupMessage = { ...m, id: randomUUID(), createdAt: new Date().toISOString() };
    this.chats.set(agentId, [...(this.chats.get(agentId) ?? []), msg]);
    return msg;
  }

  async send(agentId: string, body: string): Promise<SetupChatState> {
    await this.agents.get(agentId);
    this.push(agentId, { author: 'user', body, proposal: null });
    this.push(agentId, {
      author: 'orchestrator',
      body: 'Der Orchestrator-Lauf für die Einrichtung ist noch nicht angebunden. Es gibt keinen Vorschlag.',
      proposal: null,
    });
    return this.state(agentId);
  }

  /** Called by the orchestrator: stores a proposal; the agent stays unchanged. */
  async propose(agentId: string, text: string, patch: UpdateLibraryAgentInput): Promise<SetupMessage> {
    await this.agents.get(agentId);
    const version = (await this.agents.versions(agentId)).reduce((m, v) => Math.max(m, v.version), 0) + 1;
    return this.push(agentId, {
      author: 'orchestrator',
      body: text,
      proposal: { id: randomUUID(), version, patch, status: 'open' },
    });
  }

  private find(agentId: string, proposalId: string): SetupMessage {
    const m = (this.chats.get(agentId) ?? []).find((x) => x.proposal?.id === proposalId);
    if (!m?.proposal) throw new NotFoundException('Vorschlag nicht gefunden');
    return m;
  }

  private mark(agentId: string, proposalId: string, status: 'applied' | 'discarded'): void {
    this.chats.set(
      agentId,
      (this.chats.get(agentId) ?? []).map((m) =>
        m.proposal?.id === proposalId ? { ...m, proposal: { ...m.proposal, status } } : m,
      ),
    );
  }

  async apply(agentId: string, proposalId: string): Promise<LibraryAgent> {
    const m = this.find(agentId, proposalId);
    if (m.proposal!.status !== 'open') throw new NotFoundException('Vorschlag ist nicht mehr offen');
    const agent = await this.agents.update(agentId, m.proposal!.patch);
    this.mark(agentId, proposalId, 'applied');
    return agent;
  }

  discard(agentId: string, proposalId: string): { ok: true } {
    const m = this.find(agentId, proposalId);
    if (m.proposal!.status === 'open') this.mark(agentId, proposalId, 'discarded');
    return { ok: true };
  }
}
