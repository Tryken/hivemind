import type { UpdateSettings, UpdateTriggerResult } from '@ab/shared';

/**
 * How a server update is started. The webhook is the first strategy; others (e.g. a local script) can be
 * added by implementing this interface and selecting it via UPDATE_TRIGGER.
 */
export interface UpdateTrigger {
  readonly name: string;
  /** Whether the trigger has everything it needs (the UI only offers the button then). Never holds secrets. */
  settings(): Promise<UpdateSettings>;
  /** Stores (or with `null` removes) the trigger's target. Rejects invalid input with a message without the value. */
  configure(value: string | null): Promise<UpdateSettings>;
  /** Starts the update. Never throws and never leaks secrets in its result. */
  trigger(): Promise<UpdateTriggerResult>;
}

export const UPDATE_TRIGGER = Symbol('UPDATE_TRIGGER');
