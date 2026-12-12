import { ConflictException, Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  UPDATE_REQUIRES_IDLE,
  type AutoUpdateOutcome,
  type UpdateCheckError,
  type UpdateStatus,
  type UpdateTriggerResult,
} from '@ab/shared';
import { CONFIG, type AppConfig } from '../config';
import { DB, type Db } from '../db/db';
import { serverSettings } from '../db/schema';
import { QueueService } from '../runs/queue.service';
import { VERSION_CHECKER, type VersionChecker } from './github-version-checker';
import { compareSemver, parseSemver } from './semver';
import { UPDATE_TRIGGER, type UpdateTrigger } from './update-trigger';

interface Cached {
  latest: string | null;
  checkedAt: string | null;
  error: UpdateCheckError | null;
}

/** HIVE-49: how often auto-update looks for a new release */
export const AUTO_UPDATE_INTERVAL_MS = 5 * 60 * 1000;

/** HIVE-16: manual version check (result cached in memory) and the update trigger behind a queue pause. */
@Injectable()
export class UpdateService implements OnModuleInit, OnModuleDestroy {
  private cache: Cached = { latest: null, checkedAt: null, error: null };
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(VERSION_CHECKER) private readonly checker: VersionChecker,
    @Inject(UPDATE_TRIGGER) private readonly trigger: UpdateTrigger,
    private readonly queue: QueueService,
    @Inject(DB) private readonly db: Db,
  ) {}

  onModuleInit(): void {
    /* v8 ignore next 2 -- the timer only runs outside tests; autoTick itself is tested */
    if (this.config.env !== 'test')
      this.timer = setInterval(() => void this.autoTick().catch(() => undefined), AUTO_UPDATE_INTERVAL_MS).unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async autoUpdateEnabled(): Promise<boolean> {
    const [row] = await this.db.select({ on: serverSettings.autoUpdate }).from(serverSettings);
    return row?.on ?? false;
  }

  async setAutoUpdate(enabled: boolean): Promise<UpdateStatus> {
    await this.db
      .insert(serverSettings)
      .values({ id: 1, autoUpdate: enabled })
      .onConflictDoUpdate({ target: serverSettings.id, set: { autoUpdate: enabled } });
    if (!enabled) await this.queue.resumeFromUpdate();
    return this.status();
  }

  /**
   * HIVE-49, one auto-update pass: look for a newer release; if there is one, pause new starts and wait
   * until no agent runs, then fire the trigger. A timeout counts as under way (the webhook often answers
   * only after the restart that ends this process); the pause then stays until the restart. A real error
   * lifts the pause, the next pass tries again.
   */
  async autoTick(now = new Date()): Promise<AutoUpdateOutcome> {
    if (!(await this.autoUpdateEnabled()) || !(await this.trigger.settings()).webhookConfigured) return 'off';
    if (!(await this.check(now)).updateAvailable) return 'current';
    await this.queue.pause(null, 'update');
    if ((await this.queue.state()).running > 0) return 'waiting';
    const result = await this.trigger.trigger();
    if (result.result === 'error') {
      await this.queue.resumeFromUpdate();
      return 'failed';
    }
    return 'triggered';
  }

  async status(): Promise<UpdateStatus> {
    const { latest, checkedAt, error } = this.cache;
    const { running, queued } = await this.queue.state();
    return {
      current: this.config.version,
      latest,
      checkedAt,
      error,
      updateAvailable: latest !== null && compareSemver(latest, this.config.version) === 1,
      ...(await this.trigger.settings()),
      running,
      queued,
      autoUpdate: await this.autoUpdateEnabled(),
    };
  }

  async check(now = new Date()): Promise<UpdateStatus> {
    const res = await this.checker.latest((parseSemver(this.config.version)?.pre.length ?? 0) > 0);
    // a failed check keeps the last known version but reports the error
    this.cache = res.ok
      ? { latest: res.version, checkedAt: now.toISOString(), error: null }
      : { ...this.cache, checkedAt: now.toISOString(), error: res.error };
    return this.status();
  }

  async configure(value: string | null): Promise<UpdateStatus> {
    await this.trigger.configure(value);
    return this.status();
  }

  /**
   * Only when idle (a restart would abort running agents). The queue is paused first, then the trigger
   * runs. If it does not take effect the pause is lifted again; on success the restart resets it.
   */
  async run(): Promise<UpdateTriggerResult> {
    if ((await this.queue.state()).running > 0) throw new ConflictException(UPDATE_REQUIRES_IDLE);
    if (!(await this.trigger.settings()).webhookConfigured)
      throw new ConflictException('Kein Update-Webhook hinterlegt');
    await this.queue.pause(null, 'update');
    // a run may have started between the check and the pause; the pause stops new ones only
    if ((await this.queue.state()).running > 0) {
      await this.queue.resumeFromUpdate();
      throw new ConflictException(UPDATE_REQUIRES_IDLE);
    }
    const result = await this.trigger.trigger();
    // HIVE-50: a timeout means the update is under way (the webhook answers only after the redeploy that
    // restarts this process): the pause stays. Only a real error lifts it.
    if (result.result === 'error') await this.queue.resumeFromUpdate();
    return result;
  }

  /** HIVE-50: the UI gave up waiting for the new version; lift the update pause so the queue runs again. */
  async abort(): Promise<void> {
    await this.queue.resumeFromUpdate();
  }
}
