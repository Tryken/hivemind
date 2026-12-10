import {
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { count, eq } from 'drizzle-orm';
import type { LoginInput, MeResponse, SetupInput, TotpSetupResponse } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { users } from '../db/schema';
import { CONFIG, type AppConfig } from '../config';
import { decrypt, encrypt } from '../common/crypto';
import { dummyHash, hashPassword, verifyPassword } from './password';
import { generateTotpSecret, totpQr, totpUri, verifyTotp } from './totp';
import { LoginThrottle } from './throttle';
import { SessionsService } from './sessions.service';

const WRONG_LOGIN = 'Benutzername oder Passwort falsch';
const WRONG_CODE = 'Code ungültig';
const LOCKED = 'Zu viele Fehlversuche, versuch es in 15 Minuten erneut';

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly sessions: SessionsService,
    private readonly throttle: LoginThrottle,
  ) {}

  async setupRequired(): Promise<boolean> {
    const [row] = await this.db.select({ n: count() }).from(users);
    return Number(row!.n) === 0;
  }

  /** First start only: creates the single owner account and logs it in. */
  async setup(input: SetupInput): Promise<string> {
    if (!(await this.setupRequired())) throw new ConflictException('Es gibt bereits ein Konto');
    const [user] = await this.db
      .insert(users)
      .values({ username: input.username, passwordHash: await hashPassword(input.password), role: 'admin' })
      .returning({ id: users.id });
    return this.sessions.create(user!.id, true);
  }

  async login(input: LoginInput): Promise<{ token: string; mfaRequired: boolean }> {
    const key = `login:${input.username.toLowerCase()}`;
    if (this.throttle.isLocked(key)) throw new HttpException(LOCKED, HttpStatus.TOO_MANY_REQUESTS);
    const [user] = await this.db.select().from(users).where(eq(users.username, input.username));
    const ok = await verifyPassword(user?.passwordHash ?? (await dummyHash()), input.password);
    if (!user || !ok) {
      this.throttle.fail(key);
      throw new UnauthorizedException(WRONG_LOGIN);
    }
    this.throttle.reset(key);
    const token = await this.sessions.create(user.id, !user.totpEnabled);
    return { token, mfaRequired: user.totpEnabled };
  }

  /** Second factor for a session created by login. */
  async verifyLoginCode(sessionId: string, userId: string, code: string): Promise<void> {
    const key = `totp:${userId}`;
    if (this.throttle.isLocked(key)) throw new HttpException(LOCKED, HttpStatus.TOO_MANY_REQUESTS);
    const user = await this.user(userId);
    if (!user.totpSecret || !verifyTotp(decrypt(user.totpSecret, this.config.appSecret), code)) {
      this.throttle.fail(key);
      throw new UnauthorizedException(WRONG_CODE);
    }
    this.throttle.reset(key);
    await this.sessions.markMfaPassed(sessionId);
  }

  async startTotpSetup(userId: string): Promise<TotpSetupResponse> {
    const user = await this.user(userId);
    const secret = generateTotpSecret();
    await this.db
      .update(users)
      .set({ totpPendingSecret: encrypt(secret, this.config.appSecret) })
      .where(eq(users.id, userId));
    const otpauthUri = totpUri(user.username, secret);
    return { otpauthUri, qrDataUrl: await totpQr(otpauthUri) };
  }

  /** Confirms the pending secret with a code, signs out every session and returns a fresh token. */
  async enableTotp(userId: string, code: string): Promise<string> {
    const user = await this.user(userId);
    if (!user.totpPendingSecret) throw new ConflictException('Keine Einrichtung gestartet');
    const secret = decrypt(user.totpPendingSecret, this.config.appSecret);
    if (!verifyTotp(secret, code)) throw new UnauthorizedException(WRONG_CODE);
    await this.db
      .update(users)
      .set({ totpSecret: user.totpPendingSecret, totpPendingSecret: null, totpEnabled: true })
      .where(eq(users.id, userId));
    await this.sessions.revokeAllForUser(userId);
    return this.sessions.create(userId, true);
  }

  async me(userId: string): Promise<MeResponse> {
    const user = await this.user(userId);
    return { username: user.username, totpEnabled: user.totpEnabled, role: user.role };
  }

  private async user(userId: string) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!user) throw new UnauthorizedException();
    return user;
  }
}
