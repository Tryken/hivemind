import { Inject, Injectable, InternalServerErrorException, Optional, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { MAX_ATTACHMENT_BYTES, formatAttachmentRef, type Attachment } from '@ab/shared';
import { DB, type Db } from '../db/db';
import { attachments, tickets } from '../db/schema';
import { CONFIG, type AppConfig } from '../config';
import { EventsService } from '../events/events.service';
import { writeFailure } from '../fs-error';
import { BoardService, toAttachment } from './board.service';
import { NotificationsService } from '../notifications/notifications.service';
import { makeThumbnail } from './thumbnail';

/** Types a browser may render inline; everything else downloads (SVG/HTML could run script). */
const INLINE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/plain', 'application/pdf']);

/** HIVE-168: file name prefix of screenshots attached from the "Update screenshots" commit */
export const SCREENSHOT_PREFIX = 'ci-screenshot-';

export const safeFileName = (name: string): string =>
  name
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}._ -]/gu, '_')
    .replace(/^\.+/, '_')
    .slice(0, 120) || 'datei';

@Injectable()
export class AttachmentsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly board: BoardService,
    private readonly events: EventsService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  private root = () => resolve(this.config.dataDir, 'attachments');

  /** Files of a deleted ticket; rows are gone by cascade. */
  async removeTicketFiles(ticketId: string): Promise<void> {
    await rm(join(this.root(), ticketId), { recursive: true, force: true });
  }

  async add(ticketKey: string, file: { fileName: string; mimeType: string; data: Buffer }): Promise<Attachment> {
    if (file.data.length > MAX_ATTACHMENT_BYTES) throw new PayloadTooLargeException('Datei ist größer als 20 MB');
    const { ticket } = await this.board.ticketByKey(ticketKey);
    const name = safeFileName(file.fileName);
    const rel = join(ticket.id, `${randomUUID()}-${name}`);
    try {
      await mkdir(join(this.root(), ticket.id), { recursive: true });
      await writeFile(join(this.root(), rel), file.data);
    } catch (e) {
      // the agent (attach_file) and the browser both get the reason instead of a bare "Internal server error"
      throw new InternalServerErrorException(`Anhang konnte nicht gespeichert werden: ${writeFailure(e, this.root())}`);
    }
    // HIVE-179: thumbnail (max 320 px wide); failures never block the upload
    let thumbPath: string | null = null;
    if (file.mimeType === 'image/png') {
      try {
        const thumb = makeThumbnail(file.data);
        if (thumb) {
          thumbPath = join(ticket.id, `thumb-${randomUUID()}.png`);
          await writeFile(join(this.root(), thumbPath), thumb);
        }
      } catch {
        thumbPath = null;
      }
    }
    const [row] = await this.db
      .insert(attachments)
      .values({
        ticketId: ticket.id,
        fileName: name,
        mimeType: file.mimeType || 'application/octet-stream',
        sizeBytes: file.data.length,
        storagePath: rel,
        thumbPath,
      })
      .returning();
    const dto = toAttachment(row!);
    this.events.emit({ name: 'attachment.created', data: { ...dto, projectId: ticket.projectId } });
    if (file.mimeType.startsWith('image/') && !name.startsWith(SCREENSHOT_PREFIX))
      await this.notifyScreenshots(ticket.id, ticketKey.toUpperCase(), 1);
    return dto;
  }

  /** HIVE-179: in-app notification about new screenshots on a ticket */
  async notifyScreenshots(ticketId: string, key: string, count: number): Promise<void> {
    if (!this.notifications) return;
    try {
      await this.notifications.create(
        'screenshot',
        count === 1 ? `Neuer Screenshot an ${key}` : `${count} neue Screenshots an ${key}`,
        ticketId,
      );
    } catch {
      /* a failed bell entry must not fail the upload */
    }
  }

  async openThumbnail(id: string): Promise<{ stream: ReadStream }> {
    const [row] = await this.db.select().from(attachments).where(eq(attachments.id, id));
    if (!row?.thumbPath) throw new NotFoundException('Vorschaubild nicht gefunden');
    const path = resolve(this.root(), row.thumbPath);
    if (!path.startsWith(this.root())) throw new NotFoundException('Vorschaubild nicht gefunden');
    return { stream: createReadStream(path) };
  }

  /** Metadata only (no bytes). Project boundary: the ticket must belong to `projectId`, else 404. */
  async listForProject(
    projectId: string,
    ticketKey: string,
  ): Promise<{ id: string; ticket: string; fileName: string; mimeType: string; ref: string }[]> {
    const { ticket } = await this.board.ticketByKey(ticketKey);
    if (ticket.projectId !== projectId) throw new NotFoundException('Ticket nicht gefunden');
    const { attachments: list } = await this.board.ticketDetail(ticketKey);
    const key = ticketKey.toUpperCase();
    // HIVE-168: CI screenshots are for the user, not for the agent context
    return list
      .filter((a) => !a.fileName.startsWith(SCREENSHOT_PREFIX))
      .map((a) => ({
      id: a.id,
      ticket: key,
      fileName: a.fileName,
      mimeType: a.mimeType,
      ref: formatAttachmentRef(key, a.id),
    }));
  }

  async open(id: string): Promise<{ meta: Attachment; stream: ReadStream; inline: boolean }> {
    const [row] = await this.db
      .select({ a: attachments, projectId: tickets.projectId })
      .from(attachments)
      .innerJoin(tickets, eq(tickets.id, attachments.ticketId))
      .where(eq(attachments.id, id));
    if (!row) throw new NotFoundException('Anhang nicht gefunden');
    const path = resolve(this.root(), row.a.storagePath);
    if (!path.startsWith(this.root())) throw new NotFoundException('Anhang nicht gefunden');
    return { meta: toAttachment(row.a), stream: createReadStream(path), inline: INLINE.has(row.a.mimeType) };
  }
}
