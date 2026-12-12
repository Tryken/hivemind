import { RunManager as SharedRunManager, type RunnerDeps } from '@ab/shared/runner';
import { readAgentsFile } from './agents-file';
import { prepareAndResolve } from './codegraph';

// The run loop lives in packages/shared so the server runner (F-16) uses the same tools and permissions.
export * from '@ab/shared/runner';

/** The shared run loop plus the local CodeGraph lookup (PATH + `.codegraph`). */
export class RunManager extends SharedRunManager {
  constructor(deps: RunnerDeps) {
    super({
      codegraph: (cwd, repoPath) => prepareAndResolve(cwd, repoPath),
      loadAgentsFile: (repoPath) => readAgentsFile(repoPath),
      ...deps,
    });
  }
}
