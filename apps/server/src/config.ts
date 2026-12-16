import { z } from 'zod';

/** true/false force the Secure flag; auto (default) sets it when the request came in over https. */
const cookieSecure = z.enum(['true', 'false', '1', '0', 'auto']).optional();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z
    .string()
    .url('keine gültige Adresse. Sonderzeichen im Passwort? Passwort über PGPASSWORD setzen')
    .optional(),
  APP_SECRET: z.string().min(32, 'APP_SECRET muss mindestens 32 Zeichen lang sein'),
  COOKIE_SECURE: cookieSecure,
  WEB_DIST: z.string().optional(),
  APP_VERSION: z.string().default('0.0.0'),
  /** HIVE-16: "owner/name" of the GitHub repo whose latest release is the newest version. */
  UPDATE_REPO: z
    .string()
    .regex(/^[\w.-]+\/[\w.-]+$/, 'erwartet owner/name')
    .default('Tryken/hivemind'),
  /** HIVE-16: how a server update is triggered. Only the webhook exists so far. */
  UPDATE_TRIGGER: z.enum(['webhook']).default('webhook'),
  DATA_DIR: z.string().default('./data'),
  /** M9-A: public https address (e.g. https://hivemind.example.com) for OAuth/MCP discovery; default: from the request. */
  PUBLIC_URL: z.union([z.string().url(), z.literal('')]).optional(),
  /** Neo4j HTTP endpoint (port 7474); the doc graph is off without a password. */
  NEO4J_URL: z.string().url().default('http://neo4j:7474'),
  NEO4J_USER: z.string().default('neo4j'),
  NEO4J_PASSWORD: z.string().optional(),
  /** HIVE-167: secret of the GitHub webhook (check_suite / workflow_run); without it the webhook is refused, polling still works. */
  GITHUB_WEBHOOK_SECRET: z.string().optional(),
});

export interface AppConfig {
  env: 'development' | 'production' | 'test';
  port: number;
  databaseUrl?: string;
  appSecret: string;
  cookieSecure: boolean | 'auto';
  webDist?: string;
  version: string;
  updateRepo: string;
  updateTrigger: 'webhook';
  dataDir: string;
  publicUrl?: string;
  neo4j?: { url: string; user: string; password: string };
  githubWebhookSecret?: string;
}

export const CONFIG = Symbol('CONFIG');

/** `version` of apps/server/package.json, replaced by esbuild (`define`) at build time; absent in dev and tests. */
declare const __APP_VERSION__: string | undefined;
const BUILT_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';

/** Reads and validates the environment once at startup; fails fast with a readable message. */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Ungültige Konfiguration: ${issues}`);
  }
  const e = parsed.data;
  if (e.NODE_ENV !== 'test' && !e.DATABASE_URL) throw new Error('Ungültige Konfiguration: DATABASE_URL fehlt');
  return {
    env: e.NODE_ENV,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    appSecret: e.APP_SECRET,
    cookieSecure:
      e.COOKIE_SECURE === undefined || e.COOKIE_SECURE === 'auto'
        ? 'auto'
        : e.COOKIE_SECURE === 'true' || e.COOKIE_SECURE === '1',
    webDist: e.WEB_DIST,
    // tags carry a leading v (v0.1.0-dev.9); the UI adds its own
    version: (BUILT_VERSION !== '0.0.0' ? BUILT_VERSION : e.APP_VERSION).replace(/^v/, ''),
    updateRepo: e.UPDATE_REPO,
    updateTrigger: e.UPDATE_TRIGGER,
    dataDir: e.DATA_DIR,
    publicUrl: e.PUBLIC_URL || undefined,
    neo4j: neo4jConfig(e),
    githubWebhookSecret: e.GITHUB_WEBHOOK_SECRET || undefined,
  };
}

export const NEO4J_BOLT_HINT = 'Hivemind spricht Neo4j über HTTP an, z. B. http://neo4j:7474';

/** A bolt:// address cannot work (HTTP API only): report it, mark the graph as not ready, keep the server running. */
function neo4jConfig(e: { NEO4J_URL: string; NEO4J_USER: string; NEO4J_PASSWORD?: string }): AppConfig['neo4j'] {
  if (/^bolt/i.test(e.NEO4J_URL)) {
    console.error(`NEO4J_URL=${e.NEO4J_URL.replace(/\/\/.*@/, '//')}: ${NEO4J_BOLT_HINT}`);
    return undefined;
  }
  return e.NEO4J_PASSWORD ? { url: e.NEO4J_URL, user: e.NEO4J_USER, password: e.NEO4J_PASSWORD } : undefined;
}
