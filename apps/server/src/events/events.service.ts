import { Injectable } from '@nestjs/common';
import type { BoardEvent } from '@ab/shared';

type Listener = (event: BoardEvent) => void;

/** In-process event bus: services emit, the browser gateway forwards to connected clients. */
@Injectable()
export class EventsService {
  private readonly listeners = new Set<Listener>();

  emit(event: BoardEvent): void {
    for (const l of this.listeners) l(event);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
