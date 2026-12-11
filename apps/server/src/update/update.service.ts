import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { UPDATE_REQUIRES_IDLE, type UpdateCheckError, type UpdateStatus, type UpdateTriggerResult } from '@ab/shared';
import { CONFIG, type AppConfig } from '../config';
import { QueueService } from '../runs/queue.service';
import { VERSION_CHECKER, type VersionChecker } from './github-version-checker';
import { compareSemver, parseSemver } from './semver';
import { UPDATE_TRIGGER, type UpdateTrigger } from './update-trigger';

interface Cached {
  latest: string | null;
  checkedAt: string | null;
  error: UpdateCheckError | null;
}

/** HIVE-16: manual version check (result cached in memory) and the update trigger behind a queue pause. */
@Injectable()
export class UpdateService {
  private cache: Cached = { latest: null, checkedAt: null, error: null };

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(VERSION_CHECKER) private readonly checker: VersionChecker,
    @Inject(UPDATE_TRIGGER) private readonly trigger: UpdateTrigger,
    private readonly queue: QueueService,
  ) {}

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
    if (result.result !== 'ok') await this.queue.resumeFromUpdate();
    return result;
  }
}
