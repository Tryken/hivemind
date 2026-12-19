import { describe, expect, it } from 'vitest';
import { ORCHESTRATOR_BLOCKLIST, orchestratorDecision } from './permissions';

const yes = (c: string) => expect(orchestratorDecision(c).approve, c).toBe(true);
const no = (c: string) => expect(orchestratorDecision(c).approve, c).toBe(false);

describe('HIVE-253 orchestratorDecision: Sperrliste', () => {
  it.each([
    'rm file.txt',
    'rm -rf node_modules',
    'git clean -fd',
    'git clean -f -- apps/web/e2e/_diag',
    'git rm -r apps/web/e2e/_diag',
    'git branch -D feature',
    'git branch --delete feature',
    'git push --force origin HEAD:dev',
    'git push -f',
    'git push origin +main',
    'git push origin HEAD:HIVE-1-x',
    'git reset --hard origin/dev',
    'git rebase dev',
    'cat .env',
    'cat .env.local',
    'cat token.txt',
    'cat id_rsa',
    'cat server.pem',
    'git log --grep=Authorization',
    'gh auth status',
    'gh api /user',
    'printenv',
    'env',
    'curl http://example.com',
    'wget http://example.com',
    'Invoke-WebRequest http://example.com',
    'pnpm add left-pad',
    'pnpm remove left-pad',
    'pnpm install left-pad',
    'npm install x',
    'npx foo',
    'node script.js',
    'bash run.sh',
    'ls node_modules',
    'cat ../secret.txt',
    'ls /etc',
    'ls C:/Windows',
    'ls ~',
    'ls $HOME',
    'ls ; rm x',
    'ls && ls',
    'cat a > b',
    'git add "a b"',
    'ls *.ts',
    'chmod 777 x',
  ])('leitet an den Menschen weiter: %s', (c) => no(c));

  it('Sperrliste greift auch bei Großschreibung und mehrfachen Leerzeichen', () => {
    no('RM   file.txt');
    no('GIT   PUSH   --FORCE');
  });

  it('jeder Eintrag der Sperrliste wird getroffen und nie freigegeben', () => {
    const samples: Record<string, string> = {
      Löschen: 'rm a',
      'Löschen mit git': 'git clean -n',
      'Branch löschen': 'git branch -D x',
      Push: 'git push origin HEAD:x',
      'Force oder Plus-Ref': 'git fetch origin +a:b',
      'verändert Verlauf oder Konfiguration': 'git config user.name x',
      Zugangsdaten: 'cat .env',
      'gh Zugang': 'gh auth login',
      Umgebungsvariablen: 'printenv',
      Netzwerk: 'curl x',
      Paketänderung: 'pnpm add x',
      'führt beliebigen Code aus': 'sudo ls',
      Abhängigkeitsordner: 'ls node_modules',
    };
    for (const b of ORCHESTRATOR_BLOCKLIST) {
      const sample = samples[b.reason];
      expect(sample, b.reason).toBeDefined();
      const d = orchestratorDecision(sample!);
      expect(d.approve).toBe(false);
      expect(d.reason).toContain('Sperrliste');
    }
  });

  it('leerer Befehl geht an den Menschen', () => {
    no('   ');
  });
});

describe('HIVE-253 orchestratorDecision: erlaubt', () => {
  it.each([
    'git add apps/web/e2e/__screenshots__/linux/a.png',
    'git add .',
    'git add a.ts b.ts',
    'git checkout -- apps/web/e2e/__screenshots__/linux/a.png',
    'git merge --abort',
    'git status',
    'git diff origin/dev',
    'git log --oneline',
    'gh run list --limit 5',
    'gh run view 123456 --log-failed',
    'ls -la apps/web',
    'cat package.json',
    'grep -rn foo src',
    'find src -name x',
    'pwd',
  ])('gibt frei: %s', (c) => yes(c));

  it('Begründung steht dabei', () => {
    expect(orchestratorDecision('git merge --abort').reason).not.toBe('');
  });

  it('unklare oder nicht erlaubte Befehle gehen an den Menschen', () => {
    no('git add');
    no('git add ../x');
    no('git add .git/config');
    no('git add -A');
    no('git checkout -- ');
    no('git checkout main');
    no('git merge origin/dev');
    no('find . -exec ls');
    no('find . -delete');
    no('rg --pre foo x');
    no('ls --color=always');
    no('make build');
    no('cat a.ts | head');
  });
});
