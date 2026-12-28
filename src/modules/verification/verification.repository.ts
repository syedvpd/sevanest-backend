import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { indiaToday } from '../../common/time/india';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import type { CheckType, EffectiveCheckStatus, StoredCheckStatus } from './dto/verification.dto';
import type { RejectionCode } from './verification-policy';
import { INDIA_TODAY_SQL, verifiedWorkerCondition } from './verification-eligibility';

type Db = Prisma.TransactionClient | PrismaService;

export interface CheckRecord {
  id: string;
  workerId: string;
  checkType: CheckType;
  status: StoredCheckStatus;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  reviewerUserId: string | null;
  claimedAt: Date | null;
  lastActivityAt: Date | null;
  rejectionCode: RejectionCode | null;
  maskedDocumentNumber: string | null;
  /** YYYY-MM-DD or null. */
  documentExpiresOn: string | null;
  remarks: string | null;
  /** YYYY-MM-DD (India date) or null. */
  recheckAt: string | null;
}

export interface DocumentRecord {
  id: string;
  checkId: string;
  objectKey: string;
  contentType: string;
  sizeBytes: number;
  status: 'PENDING_UPLOAD' | 'UPLOADED';
  uploadedAt: Date | null;
  submittedAt: Date | null;
  contentSha256: string | null;
  purgedAt: Date | null;
  createdAt: Date;
}

export interface EventRecord {
  checkId: string;
  fromStatus: StoredCheckStatus | null;
  toStatus: StoredCheckStatus;
  actorUserId: string;
  remarks: string | null;
  createdAt: Date;
}

type CheckRow = Prisma.WorkerVerificationCheckGetPayload<object>;

function toCheck(row: CheckRow): CheckRecord {
  return {
    id: row.id,
    workerId: row.workerId,
    checkType: row.checkType,
    status: row.status,
    submittedAt: row.submittedAt,
    reviewedAt: row.reviewedAt,
    reviewerUserId: row.reviewerUserId,
    claimedAt: row.claimedAt,
    lastActivityAt: row.lastActivityAt,
    rejectionCode: row.rejectionCode,
    maskedDocumentNumber: row.maskedDocumentNumber,
    documentExpiresOn: row.documentExpiresOn
      ? row.documentExpiresOn.toISOString().slice(0, 10)
      : null,
    remarks: row.remarks,
    recheckAt: row.recheckAt ? row.recheckAt.toISOString().slice(0, 10) : null,
  };
}

export interface CheckUpdate {
  status: StoredCheckStatus;
  submittedAt?: Date | null;
  reviewedAt?: Date | null;
  reviewerUserId?: string | null;
  claimedAt?: Date | null;
  lastActivityAt?: Date | null;
  rejectionCode?: RejectionCode | null;
  maskedDocumentNumber?: string | null;
  documentExpiresOn?: string | null;
  remarks?: string | null;
  recheckAt?: string | null;
}

/** The only place in the application that touches the verification tables (Prisma models). */
@Injectable()
export class VerificationRepository {
  constructor(private readonly prisma: PrismaService) {}

  transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  // --- requirements -----------------------------------------------------------------------------------------

  async getRequirements(db: Db = this.prisma): Promise<CheckType[]> {
    const rows = await db.verificationRequirement.findMany({ orderBy: { checkType: 'asc' } });
    return rows.map((r) => r.checkType);
  }

  async replaceRequirements(types: CheckType[], tx: Prisma.TransactionClient): Promise<void> {
    await tx.verificationRequirement.deleteMany({});
    if (types.length > 0) {
      await tx.verificationRequirement.createMany({
        data: types.map((checkType) => ({ checkType })),
      });
    }
  }

  /** Serialises requirement changes (two admins replacing the set at once). */
  async lockRequirements(tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('verification_requirements', 0))`;
  }

  // --- checks -----------------------------------------------------------------------------------------------

  async listChecks(workerId: string, db: Db = this.prisma): Promise<CheckRecord[]> {
    const rows = await db.workerVerificationCheck.findMany({
      where: { workerId },
      orderBy: { checkType: 'asc' },
    });
    return rows.map(toCheck);
  }

  async ensureCheck(
    workerId: string,
    checkType: CheckType,
    tx: Prisma.TransactionClient,
  ): Promise<CheckRecord> {
    const row = await tx.workerVerificationCheck.upsert({
      where: { workerId_checkType: { workerId, checkType } },
      create: { workerId, checkType },
      update: {},
    });
    return toCheck(row);
  }

  async findCheckById(id: string, db: Db = this.prisma): Promise<CheckRecord | null> {
    const row = await db.workerVerificationCheck.findUnique({ where: { id } });
    return row ? toCheck(row) : null;
  }

  /**
   * Approved checks whose re-check date has been reached and whose worker has not been reminded for that date yet. Locked
   * (SKIP LOCKED) so two loops never pick the same row. Only reads the check and the worker's account id.
   */
  claimRecheckDue(
    limit: number,
    tx: Prisma.TransactionClient,
  ): Promise<
    Array<{
      checkId: string;
      checkType: CheckType;
      userId: string;
      workerId: string;
      recheckDate: string;
      reviewedAt: Date | null;
    }>
  > {
    return tx.$queryRaw<
      Array<{
        checkId: string;
        checkType: CheckType;
        userId: string;
        workerId: string;
        recheckDate: string;
        reviewedAt: Date | null;
      }>
    >(Prisma.sql`
      SELECT vc.id AS "checkId", vc.check_type::text AS "checkType", wp.user_id AS "userId",
        vc.worker_id AS "workerId", to_char(vc.recheck_at, 'YYYY-MM-DD') AS "recheckDate", vc.reviewed_at AS "reviewedAt"
      FROM worker_verification_checks vc
      JOIN worker_profiles wp ON wp.id = vc.worker_id
      WHERE vc.status = 'APPROVED' AND vc.recheck_at IS NOT NULL
        AND vc.recheck_at <= ${INDIA_TODAY_SQL}
        AND vc.recheck_notified_for IS DISTINCT FROM vc.recheck_at
      ORDER BY vc.recheck_at, vc.id
      LIMIT ${limit}
      FOR UPDATE OF vc SKIP LOCKED`);
  }

  async markRecheckNotified(checkIds: string[], tx: Prisma.TransactionClient): Promise<void> {
    if (checkIds.length === 0) return;
    await tx.$executeRaw`UPDATE worker_verification_checks SET recheck_notified_for = recheck_at WHERE id = ANY(${checkIds}::uuid[])`;
  }

  /** Locks one check row for the rest of the transaction; every status change goes through it. */
  async lockCheck(id: string, tx: Prisma.TransactionClient): Promise<CheckRecord | null> {
    const rows = await tx.$queryRaw<
      Array<{ id: string }>
    >`SELECT id FROM worker_verification_checks WHERE id = ${id}::uuid FOR UPDATE`;
    return rows.length === 1 ? this.findCheckById(id, tx) : null;
  }

  async updateCheck(id: string, data: CheckUpdate, tx: Prisma.TransactionClient): Promise<void> {
    await tx.workerVerificationCheck.update({
      where: { id },
      data: {
        status: data.status,
        submittedAt: data.submittedAt,
        reviewedAt: data.reviewedAt,
        reviewerUserId: data.reviewerUserId,
        claimedAt: data.claimedAt,
        lastActivityAt: data.lastActivityAt,
        rejectionCode: data.rejectionCode,
        maskedDocumentNumber: data.maskedDocumentNumber,
        documentExpiresOn:
          data.documentExpiresOn === undefined
            ? undefined
            : data.documentExpiresOn === null
              ? null
              : new Date(`${data.documentExpiresOn}T00:00:00.000Z`),
        remarks: data.remarks,
        recheckAt:
          data.recheckAt === undefined
            ? undefined
            : data.recheckAt === null
              ? null
              : new Date(`${data.recheckAt}T00:00:00.000Z`),
        // A new approval starts a new reminder cycle even when its expiry date is unchanged.
        recheckNotifiedFor: data.status === 'APPROVED' ? null : undefined,
      },
    });
  }

  async addEvent(
    input: {
      checkId: string;
      fromStatus: StoredCheckStatus | null;
      toStatus: StoredCheckStatus;
      actorUserId: string;
      remarks?: string | null;
    },
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.workerVerificationEvent.create({
      data: {
        checkId: input.checkId,
        fromStatus: input.fromStatus,
        toStatus: input.toStatus,
        actorUserId: input.actorUserId,
        remarks: input.remarks ?? null,
      },
    });
  }

  async listEvents(checkIds: string[], db: Db = this.prisma): Promise<EventRecord[]> {
    if (checkIds.length === 0) return [];
    const rows = await db.workerVerificationEvent.findMany({
      where: { checkId: { in: checkIds } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((r) => ({
      checkId: r.checkId,
      fromStatus: r.fromStatus,
      toStatus: r.toStatus,
      actorUserId: r.actorUserId,
      remarks: r.remarks,
      createdAt: r.createdAt,
    }));
  }

  /** Only the latest explicit APPROVED -> IN_REVIEW event opens replacement uploads; ordinary reviews never do. */
  async hasOpenRecheckRequest(checkId: string, tx: Prisma.TransactionClient): Promise<boolean> {
    const latest = await tx.workerVerificationEvent.findFirst({
      where: { checkId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { fromStatus: true, toStatus: true },
    });
    return latest?.fromStatus === 'APPROVED' && latest.toStatus === 'IN_REVIEW';
  }

  async queue(
    filter: {
      statuses: EffectiveCheckStatus[];
      checkType?: CheckType;
      reviewerUserId?: string;
      categoryId?: string;
      search?: string;
    },
    skip: number,
    take: number,
  ): Promise<{
    items: Array<
      CheckRecord & {
        workerName: string;
        applicationSubmittedAt: Date | null;
        applicationReference: string | null;
      }
    >;
    total: number;
    uploadedByCheck: Map<string, number>;
    recheckByCheck: Map<string, boolean>;
  }> {
    const worker: Prisma.WorkerProfileWhereInput = {
      ...(filter.categoryId ? { skills: { some: { categoryId: filter.categoryId } } } : {}),
      ...(filter.search
        ? {
            OR: [
              ...(UUID_RE.test(filter.search) ? [{ id: filter.search }] : []),
              { name: { contains: filter.search, mode: 'insensitive' as const } },
              { applicationReference: { startsWith: filter.search.toUpperCase() } },
            ],
          }
        : {}),
    };
    const todayDate = new Date(`${indiaToday()}T00:00:00.000Z`);
    const statusConditions: Prisma.WorkerVerificationCheckWhereInput[] = [];
    const stored = filter.statuses.filter(
      (s): s is StoredCheckStatus => s !== 'RECHECK_DUE' && s !== 'APPROVED',
    );
    if (stored.length > 0) statusConditions.push({ status: { in: stored } });
    if (filter.statuses.includes('APPROVED')) {
      statusConditions.push({
        status: 'APPROVED',
        OR: [{ recheckAt: null }, { recheckAt: { gt: todayDate } }],
      });
    }
    if (filter.statuses.includes('RECHECK_DUE')) {
      statusConditions.push({
        status: 'APPROVED',
        recheckAt: { not: null, lte: todayDate },
      });
    }
    const where: Prisma.WorkerVerificationCheckWhereInput = {
      ...(statusConditions.length === 1 ? statusConditions[0] : { OR: statusConditions }),
      ...(filter.checkType ? { checkType: filter.checkType } : {}),
      ...(filter.reviewerUserId ? { reviewerUserId: filter.reviewerUserId } : {}),
      ...(Object.keys(worker).length > 0 ? { worker: { is: worker } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.workerVerificationCheck.findMany({
        where,
        orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
        skip,
        take,
        include: {
          worker: { select: { name: true, submittedAt: true, applicationReference: true } },
        },
      }),
      this.prisma.workerVerificationCheck.count({ where }),
    ]);
    const checkIds = rows.map((r) => r.id);
    const [counts, latestEvents] = checkIds.length
      ? await Promise.all([
          this.prisma.verificationDocument.groupBy({
            by: ['checkId'],
            where: { checkId: { in: checkIds }, status: 'UPLOADED' },
            _count: { _all: true },
          }),
          this.prisma.workerVerificationEvent.findMany({
            where: { checkId: { in: checkIds } },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            distinct: ['checkId'],
            select: { checkId: true, fromStatus: true, toStatus: true },
          }),
        ])
      : [[], []];
    return {
      items: rows.map((r) => ({
        ...toCheck(r),
        workerName: r.worker.name,
        applicationSubmittedAt: r.worker.submittedAt,
        applicationReference: r.worker.applicationReference,
      })),
      total,
      uploadedByCheck: new Map(counts.map((c) => [c.checkId, c._count._all])),
      recheckByCheck: new Map(
        latestEvents.map((e) => [
          e.checkId,
          e.fromStatus === 'APPROVED' && e.toStatus === 'IN_REVIEW',
        ]),
      ),
    };
  }

  // --- documents --------------------------------------------------------------------------------------------

  createDocument(
    input: { checkId: string; objectKey: string; contentType: string; sizeBytes: number },
    tx: Prisma.TransactionClient,
  ): Promise<DocumentRecord> {
    return tx.verificationDocument.create({ data: input });
  }

  findDocument(id: string, db: Db = this.prisma): Promise<DocumentRecord | null> {
    return db.verificationDocument.findUnique({ where: { id } });
  }

  listDocuments(checkIds: string[], db: Db = this.prisma): Promise<DocumentRecord[]> {
    return checkIds.length === 0
      ? Promise.resolve([])
      : db.verificationDocument.findMany({
          where: { checkId: { in: checkIds } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });
  }

  /** Open draft documents of a check (not yet part of any submission). */
  countOpenDocuments(checkId: string, tx: Prisma.TransactionClient): Promise<number> {
    return tx.verificationDocument.count({
      where: { checkId, submittedAt: null, purgedAt: null },
    });
  }

  countUploadedOpenDocuments(checkId: string, tx: Prisma.TransactionClient): Promise<number> {
    return tx.verificationDocument.count({
      where: {
        checkId,
        submittedAt: null,
        status: 'UPLOADED',
        uploadedAt: { not: null },
        purgedAt: null,
      },
    });
  }

  async markUploaded(
    id: string,
    at: Date,
    proof: { contentSha256: string; storageEtag: string | null },
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.verificationDocument.update({
      where: { id },
      data: {
        status: 'UPLOADED',
        uploadedAt: at,
        contentSha256: proof.contentSha256,
        storageEtag: proof.storageEtag,
      },
    });
  }

  /** The object was discarded (failed validation, or never confirmed). Only an unconfirmed document may be marked. */
  async markPurged(id: string, code: string, at: Date, db: Db = this.prisma): Promise<boolean> {
    const result = await db.verificationDocument.updateMany({
      where: { id, status: 'PENDING_UPLOAD', purgedAt: null },
      data: { purgedAt: at, rejectionCode: code },
    });
    return result.count === 1;
  }

  /** Unconfirmed uploads older than `before` whose object has not been discarded yet. */
  findAbandonedUploads(before: Date, limit: number): Promise<DocumentRecord[]> {
    return this.prisma.verificationDocument.findMany({
      where: { status: 'PENDING_UPLOAD', purgedAt: null, createdAt: { lt: before } },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
  }

  async stampSubmitted(checkId: string, at: Date, tx: Prisma.TransactionClient): Promise<void> {
    await tx.verificationDocument.updateMany({
      where: {
        checkId,
        submittedAt: null,
        status: 'UPLOADED',
        uploadedAt: { not: null },
        purgedAt: null,
      },
      data: { submittedAt: at },
    });
  }

  /** Keeps a claim alive: the reviewer who holds the check did something. Does nothing for anyone else. */
  async touchActivity(checkId: string, reviewerUserId: string, at: Date): Promise<void> {
    await this.prisma.workerVerificationCheck.updateMany({
      where: { id: checkId, reviewerUserId, status: 'IN_REVIEW' },
      data: { lastActivityAt: at },
    });
  }

  // --- notes (D-90) ------------------------------------------------------------------------------------------

  addNote(
    input: { checkId: string; kind: 'CALL' | 'REVIEW'; body: string; authorUserId: string },
    tx: Prisma.TransactionClient,
  ): Promise<{ id: string }> {
    return tx.workerVerificationNote.create({ data: input, select: { id: true } });
  }

  countNotes(
    checkId: string,
    kind: 'CALL' | 'REVIEW',
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    return tx.workerVerificationNote.count({ where: { checkId, kind } });
  }

  async listNotes(
    checkIds: string[],
    db: Db = this.prisma,
  ): Promise<
    Array<{
      id: string;
      checkId: string;
      kind: 'CALL' | 'REVIEW';
      body: string;
      authorUserId: string;
      createdAt: Date;
    }>
  > {
    if (checkIds.length === 0) return [];
    return db.workerVerificationNote.findMany({
      where: { checkId: { in: checkIds } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  // --- claim inactivity (D-90) ----------------------------------------------------------------------------------

  /**
   * Claimed checks whose last reviewer activity (or claim, when there was none) is older than `before`. Locked (SKIP LOCKED) so two
   * sweeper runs never take the same row. Returns the previous reviewer so the release can be attributed.
   */
  async claimInactive(
    before: Date,
    limit: number,
    tx: Prisma.TransactionClient,
  ): Promise<
    Array<{ id: string; workerId: string; checkType: CheckType; reviewerUserId: string }>
  > {
    return tx.$queryRaw(Prisma.sql`
      SELECT id, worker_id AS "workerId", check_type::text AS "checkType", reviewer_user_id AS "reviewerUserId"
      FROM worker_verification_checks
      WHERE status = 'IN_REVIEW' AND reviewer_user_id IS NOT NULL
        AND coalesce(last_activity_at, claimed_at) < ${before}
      ORDER BY coalesce(last_activity_at, claimed_at), id
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED`);
  }

  // --- eligibility ------------------------------------------------------------------------------------------

  async isVerified(workerId: string, db: Db = this.prisma): Promise<boolean> {
    const rows = await db.$queryRaw<Array<{ ok: boolean }>>(
      Prisma.sql`SELECT ${verifiedWorkerCondition('wp.id')} AS ok FROM worker_profiles wp WHERE wp.id = ${workerId}::uuid`,
    );
    return rows[0]?.ok === true;
  }

  // --- verification history ---------------------------------------------------------------------------------

  async listHistory(
    filter: {
      search?: string;
      status?: 'APPROVED' | 'REJECTED';
      from?: Date;
      to?: Date;
    },
    skip: number,
    take: number,
  ): Promise<{ items: VerificationHistoryRow[]; total: number }> {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`al.action IN (${Prisma.join([...VERIFICATION_HISTORY_ACTIONS])})`,
    ];
    if (filter.status) {
      conditions.push(Prisma.sql`al.metadata->>'to' = ${filter.status}`);
    }
    if (filter.from) {
      conditions.push(Prisma.sql`al.created_at >= ${filter.from}`);
    }
    if (filter.to) {
      conditions.push(Prisma.sql`al.created_at < ${filter.to}`);
    }
    if (filter.search) {
      const escaped = filter.search.replace(/[%_\\]/g, '\\$&');
      const pattern = `%${escaped}%`;
      if (UUID_RE.test(filter.search)) {
        conditions.push(
          Prisma.sql`(wp.id = ${filter.search}::uuid OR wp.name ILIKE ${pattern} ESCAPE '\\' OR wp.application_reference ILIKE ${pattern} ESCAPE '\\')`,
        );
      } else {
        conditions.push(
          Prisma.sql`(wp.name ILIKE ${pattern} ESCAPE '\\' OR wp.application_reference ILIKE ${pattern} ESCAPE '\\')`,
        );
      }
    }
    const whereClause = Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;
    const joins = Prisma.sql`
      FROM audit_logs al
      LEFT JOIN verification_documents vd
        ON vd.id = CASE
          WHEN al.entity_type = 'verification_document'
            AND al.entity_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
            THEN al.entity_id::uuid
          ELSE NULL
        END
      LEFT JOIN worker_verification_checks wvc
        ON wvc.id = CASE
          WHEN al.entity_type = 'worker_verification_check'
            AND al.entity_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
            THEN al.entity_id::uuid
          WHEN al.entity_type = 'verification_document'
            THEN vd.check_id
          ELSE NULL
        END
      LEFT JOIN worker_profiles wp
        ON wp.id = COALESCE(
          CASE
            WHEN al.entity_type = 'worker_profile'
              AND al.entity_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
              THEN al.entity_id::uuid
            ELSE NULL
          END,
          wvc.worker_id,
          CASE
            WHEN (al.metadata->>'workerId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
              THEN (al.metadata->>'workerId')::uuid
            ELSE NULL
          END
        )
      LEFT JOIN users u ON u.id = al.actor_id
      LEFT JOIN admin_profiles ap ON ap.user_id = al.actor_id
      LEFT JOIN worker_profiles actor_wp ON actor_wp.user_id = al.actor_id
      LEFT JOIN worker_application_decisions wad ON wad.id = CASE
        WHEN al.action IN ('worker.reject', 'worker.reconsider')
          AND al.metadata->>'decisionId' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
          THEN (al.metadata->>'decisionId')::uuid
        ELSE NULL
      END
    `;

    const [countRows, items] = await Promise.all([
      this.prisma.$queryRaw<Array<{ total: bigint }>>(
        Prisma.sql`SELECT COUNT(*)::bigint AS total ${joins} ${whereClause}`,
      ),
      this.prisma.$queryRaw<VerificationHistoryRow[]>(Prisma.sql`
        SELECT
          al.id AS "id",
          wp.id AS "workerId",
          wp.name AS "workerName",
          wp.application_reference AS "applicationReference",
          wvc.id AS "checkId",
          COALESCE(wvc.check_type::text, al.metadata->>'checkType') AS "checkType",
          al.action AS "action",
          al.actor_id AS "actorId",
          COALESCE(ap.full_name, actor_wp.name) AS "actorName",
          COALESCE(NULLIF(al.actor_role, ''), u.type::text) AS "actorRole",
          al.metadata->>'from' AS "previousStatus",
          al.metadata->>'to' AS "newStatus",
          COALESCE(wad.reason, wve_match.remarks, al.metadata->>'reason') AS "remarks",
          al.created_at AS "timestamp"
        ${joins}
        LEFT JOIN LATERAL (
          SELECT wve.remarks
          FROM worker_verification_events wve
          WHERE al.entity_type = 'worker_verification_check'
            AND wvc.id IS NOT NULL
            AND wve.check_id = wvc.id
            AND wve.actor_user_id = al.actor_id
            AND wve.to_status::text = al.metadata->>'to'
            AND (al.metadata->>'from' IS NULL OR wve.from_status::text IS NOT DISTINCT FROM al.metadata->>'from')
            AND ABS(EXTRACT(EPOCH FROM (wve.created_at - al.created_at))) < 5
          ORDER BY ABS(EXTRACT(EPOCH FROM (wve.created_at - al.created_at))) ASC, wve.created_at DESC
          LIMIT 1
        ) wve_match ON TRUE
        ${whereClause}
        ORDER BY al.created_at DESC, al.id DESC
        LIMIT ${take} OFFSET ${skip}
      `),
    ]);
    return { items, total: Number(countRows[0]?.total ?? 0) };
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const VERIFICATION_HISTORY_ACTIONS = [
  'verification.document_request',
  'verification.document_confirm',
  'verification.check_submit',
  'verification.start_review',
  'verification.release_review',
  'verification.reassign_review',
  'verification.claim_auto_released',
  'verification.document_view',
  'verification.document_details',
  'verification.document_integrity_failed',
  'verification.document_content_rejected',
  'verification.document_abandoned_purged',
  'verification.note_add',
  'verification.approve',
  'verification.reject',
  'verification.recheck',
  'verification.reopen',
  'verification.worker_signoff',
  'worker.activate',
  'worker.reject',
  'worker.reconsider',
] as const;

export interface VerificationHistoryRow {
  id: string;
  workerId: string | null;
  workerName: string | null;
  applicationReference: string | null;
  checkId: string | null;
  checkType: string | null;
  action: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  previousStatus: string | null;
  newStatus: string | null;
  remarks: string | null;
  timestamp: Date;
}
