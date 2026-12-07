import { Injectable } from '@nestjs/common';
import { indiaToday } from '../../common/time/india';
import { Prisma, type WorkerOnboardingStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import type { ApplicationStatus } from '../verification/dto/verification.dto';
import { deriveApplicationStatus } from '../verification/verification-policy';
import {
  verificationFactColumns,
  verifiedWorkerCondition,
} from '../verification/verification-eligibility';

type Db = Prisma.TransactionClient | PrismaService;

const PROFILE_SELECT = {
  id: true,
  userId: true,
  name: true,
  dateOfBirth: true,
  gender: true,
  onboardingStatus: true,
  submittedAt: true,
  applicationReference: true,
  applicationRejectedAt: true,
  applicationRejectionReason: true,
  verificationSignedOffAt: true,
  activatedAt: true,
  experienceMonths: true,
  expectedSalary: true,
  preferredLanguage: true,
  addressLine: true,
  addressArea: true,
  addressCity: true,
  addressPincode: true,
  emergencyContactName: true,
  emergencyContactMobile: true,
  previousEmployerName: true,
  previousEmployerMobile: true,
  profilePhotoRef: true,
  criminalRecordDeclared: true,
  criminalRecordDetails: true,
  criminalDeclaredAt: true,
  blacklistedAt: true,
  blacklistReason: true,
  blacklistedByUserId: true,
  createdAt: true,
  updatedAt: true,
  languages: { select: { languageCode: true }, orderBy: { languageCode: 'asc' } },
  skills: { select: { categoryId: true, experienceMonths: true } },
  categoryEngagements: {
    select: { categoryId: true, engagementPreference: true },
    orderBy: [{ categoryId: 'asc' }, { engagementPreference: 'asc' }],
  },
} satisfies Prisma.WorkerProfileSelect;

type ProfileRow = Prisma.WorkerProfileGetPayload<{ select: typeof PROFILE_SELECT }>;

export interface WorkerRecord {
  id: string;
  userId: string;
  name: string;
  dateOfBirth: string | null;
  gender: 'MALE' | 'FEMALE' | 'OTHER' | 'PREFER_NOT_TO_SAY' | null;
  onboardingStatus: WorkerOnboardingStatus;
  submittedAt: Date | null;
  /** SEVA + 8 digits, stamped at submission (D-90). */
  applicationReference: string | null;
  applicationRejection: { rejectedAt: Date; reason: string } | null;
  signedOffAt: Date | null;
  activatedAt: Date | null;
  experienceMonths: number | null;
  expectedSalary: number | null;
  preferredLanguage: string | null;
  address: { line: string; area: string; city: string; pincode: string } | null;
  emergencyContact: { name: string; mobile: string } | null;
  previousEmployer: { name: string; mobile: string } | null;
  hasProfilePhoto: boolean;
  criminalDeclaration: {
    hasCriminalRecord: boolean;
    details: string | null;
    acceptedAt: Date;
  } | null;
  /** DEC-06: set while blacklisted. */
  blacklist: { at: Date; reason: string; byUserId: string | null } | null;
  languages: string[];
  categoryIds: string[];
  skillExperiences?: Array<{ categoryId: string; experienceMonths: number | null }>;
  categoryPreferences?: Array<{ categoryId: string; engagementPreferences: string[] }>;
  createdAt: Date;
  updatedAt: Date;
}

function groupCategoryEngagements(
  rows: Array<{ categoryId: string; engagementPreference: string }>,
): Array<{ categoryId: string; engagementPreferences: string[] }> {
  const byCategory = new Map<string, string[]>();
  for (const row of rows) {
    byCategory.set(row.categoryId, [
      ...(byCategory.get(row.categoryId) ?? []),
      row.engagementPreference,
    ]);
  }
  return [...byCategory.entries()].map(([categoryId, engagementPreferences]) => ({
    categoryId,
    engagementPreferences,
  }));
}

function toRecord(row: ProfileRow): WorkerRecord {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    dateOfBirth: row.dateOfBirth ? row.dateOfBirth.toISOString().slice(0, 10) : null,
    gender: row.gender,
    onboardingStatus: row.onboardingStatus,
    submittedAt: row.submittedAt,
    applicationReference: row.applicationReference,
    applicationRejection:
      row.applicationRejectedAt && row.applicationRejectionReason
        ? { rejectedAt: row.applicationRejectedAt, reason: row.applicationRejectionReason }
        : null,
    signedOffAt: row.verificationSignedOffAt,
    activatedAt: row.activatedAt,
    experienceMonths: row.experienceMonths,
    expectedSalary: row.expectedSalary === null ? null : Number(row.expectedSalary),
    preferredLanguage: row.preferredLanguage,
    address:
      row.addressLine === null
        ? null
        : {
            line: row.addressLine,
            area: row.addressArea!,
            city: row.addressCity!,
            pincode: row.addressPincode!,
          },
    emergencyContact:
      row.emergencyContactName === null
        ? null
        : { name: row.emergencyContactName, mobile: row.emergencyContactMobile! },
    previousEmployer:
      row.previousEmployerName === null
        ? null
        : { name: row.previousEmployerName, mobile: row.previousEmployerMobile! },
    hasProfilePhoto: row.profilePhotoRef !== null,
    criminalDeclaration:
      row.criminalRecordDeclared === null
        ? null
        : {
            hasCriminalRecord: row.criminalRecordDeclared,
            details: row.criminalRecordDetails,
            acceptedAt: row.criminalDeclaredAt!,
          },
    blacklist:
      row.blacklistedAt === null
        ? null
        : {
            at: row.blacklistedAt,
            reason: row.blacklistReason ?? '',
            byUserId: row.blacklistedByUserId,
          },
    languages: row.languages.map((l) => l.languageCode),
    categoryIds: row.skills.map((s) => s.categoryId),
    skillExperiences: row.skills.map((s) => ({
      categoryId: s.categoryId,
      experienceMonths: s.experienceMonths,
    })),
    categoryPreferences: groupCategoryEngagements(row.categoryEngagements),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface WorkerListFilter {
  search?: string;
  searchMobile?: string;
  onboardingStatus?: WorkerOnboardingStatus;
  categoryId?: string;
  userId?: string;
  name?: string;
  accountStatus?: 'ACTIVE' | 'SUSPENDED';
  createdFrom?: Date;
  createdTo?: Date;
  areaId?: string;
  minRating?: number;
  verified?: boolean;
  /** true = activated by operations (live), false = not yet. */
  activated?: boolean;
  applicationStatus?: ApplicationStatus;
  recheckDue?: boolean;
}

export type ProfileScalarUpdate = Partial<
  Pick<
    Prisma.WorkerProfileUncheckedUpdateInput,
    | 'name'
    | 'dateOfBirth'
    | 'gender'
    | 'experienceMonths'
    | 'expectedSalary'
    | 'preferredLanguage'
    | 'addressLine'
    | 'addressArea'
    | 'addressCity'
    | 'addressPincode'
    | 'addressLatitude'
    | 'addressLongitude'
    | 'emergencyContactName'
    | 'emergencyContactMobile'
    | 'previousEmployerName'
    | 'previousEmployerMobile'
    | 'criminalRecordDeclared'
    | 'criminalRecordDetails'
    | 'criminalDeclaredAt'
  >
>;

/** The only place that reads or writes `worker_profiles`, `worker_skills` and `worker_languages`. */
@Injectable()
export class WorkersRepository {
  constructor(private readonly prisma: PrismaService) {}

  transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  async findByUserId(userId: string, db: Db = this.prisma): Promise<WorkerRecord | null> {
    const row = await db.workerProfile.findUnique({ where: { userId }, select: PROFILE_SELECT });
    return row ? toRecord(row) : null;
  }

  /** Names of several workers in one statement (for cards that show who served the customer). */
  async namesByIds(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.workerProfile.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /** Names and phone numbers of several workers in one statement. */
  async contactsByIds(ids: string[]): Promise<Map<string, { name: string; phone: string | null }>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.workerProfile.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        name: true,
        user: { select: { mobile: true } },
      },
    });
    return new Map(rows.map((r) => [r.id, { name: r.name, phone: r.user?.mobile ?? null }]));
  }

  async findById(id: string, db: Db = this.prisma): Promise<WorkerRecord | null> {
    const row = await db.workerProfile.findUnique({ where: { id }, select: PROFILE_SELECT });
    return row ? toRecord(row) : null;
  }

  async create(
    data: {
      userId: string;
      name: string;
      dateOfBirth?: Date | null;
      gender?: Prisma.WorkerProfileUncheckedCreateInput['gender'];
    },
    tx: Prisma.TransactionClient,
  ): Promise<WorkerRecord> {
    return toRecord(await tx.workerProfile.create({ data, select: PROFILE_SELECT }));
  }

  /** Serialises every mutation of one worker's profile for the rest of the transaction. */
  async lock(id: string, tx: Prisma.TransactionClient): Promise<boolean> {
    const rows = await tx.$queryRaw<
      Array<{ id: string }>
    >`SELECT id FROM worker_profiles WHERE id = ${id}::uuid FOR UPDATE`;
    return rows.length === 1;
  }

  /** Sets (or, with null, clears) the blacklist columns. Call under lock(). */
  async setBlacklist(
    id: string,
    value: { reason: string; byUserId: string } | null,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.workerProfile.update({
      where: { id },
      data: value
        ? {
            blacklistedAt: new Date(),
            blacklistReason: value.reason,
            blacklistedByUserId: value.byUserId,
          }
        : { blacklistedAt: null, blacklistReason: null, blacklistedByUserId: null },
      select: { id: true },
    });
  }

  async updateScalars(
    id: string,
    data: ProfileScalarUpdate,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (Object.keys(data).length > 0) {
      await tx.workerProfile.update({ where: { id }, data, select: { id: true } });
    }
  }

  async listReferences(
    workerId: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<Array<{ id: string; name: string; mobile: string; relationship: string | null }>> {
    return db.workerReference.findMany({
      where: { workerId },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, mobile: true, relationship: true },
    });
  }

  async replaceReferences(
    workerId: string,
    references: Array<{ name: string; mobile: string; relationship?: string }>,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.workerReference.deleteMany({ where: { workerId } });
    if (references.length > 0) {
      await tx.workerReference.createMany({
        data: references.map((r, position) => ({
          workerId,
          position,
          name: r.name,
          mobile: r.mobile,
          relationship: r.relationship ?? null,
        })),
      });
    }
  }

  async replaceLanguages(
    workerId: string,
    codes: string[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.workerLanguage.deleteMany({ where: { workerId } });
    await tx.workerLanguage.createMany({
      data: codes.map((languageCode) => ({ workerId, languageCode })),
    });
  }

  async addSkills(
    workerId: string,
    categoryIds: string[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (categoryIds.length > 0) {
      await tx.workerSkill.createMany({
        data: categoryIds.map((categoryId) => ({ workerId, categoryId })),
        skipDuplicates: true,
      });
    }
  }

  async removeSkills(
    workerId: string,
    categoryIds: string[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (categoryIds.length > 0) {
      await tx.workerSkill.deleteMany({ where: { workerId, categoryId: { in: categoryIds } } });
    }
  }

  async setSkillExperiences(
    workerId: string,
    entries: Array<{ categoryId: string; experienceMonths: number }>,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    for (const entry of entries) {
      await tx.workerSkill.update({
        where: { workerId_categoryId: { workerId, categoryId: entry.categoryId } },
        data: { experienceMonths: entry.experienceMonths },
      });
    }
  }

  async getCategoryCodes(workerId: string): Promise<string[]> {
    const rows = await this.prisma.workerSkill.findMany({
      where: { workerId },
      select: { category: { select: { code: true } } },
    });
    return rows.map((r) => r.category.code);
  }

  async setPhotoRef(id: string, ref: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.workerProfile.update({ where: { id }, data: { profilePhotoRef: ref } });
  }

  async markSubmitted(id: string, at: Date, tx: Prisma.TransactionClient): Promise<void> {
    await tx.workerProfile.update({
      where: { id },
      data: { onboardingStatus: 'SUBMITTED', submittedAt: at },
      select: { id: true },
    });
    // D-90: the human-readable reference is stamped once, at submission, by the database sequence.
    await tx.$executeRaw`
      UPDATE worker_profiles
      SET application_reference = 'SEVA' || lpad(nextval('worker_application_reference_seq')::text, 8, '0')
      WHERE id = ${id}::uuid AND application_reference IS NULL`;
  }

  /** The verification facts of a page of workers in one statement (see verificationFactColumns). */
  async verificationFacts(ids: string[]): Promise<
    Map<
      string,
      {
        verified: boolean;
        live: boolean;
        started: boolean;
        rejected: boolean;
        disqualified: boolean;
      }
    >
  > {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        verified: boolean;
        live: boolean;
        started: boolean;
        rejected: boolean;
        disqualified: boolean;
      }>
    >(Prisma.sql`
      SELECT wp.id, ${verificationFactColumns('wp.id')}
      FROM worker_profiles wp WHERE wp.id = ANY(${ids}::uuid[])`);
    return new Map(rows.map((r) => [r.id, r]));
  }

  /** Number of preferred service areas (activation needs at least one). */
  async areaCount(id: string, db: Db = this.prisma): Promise<number> {
    const rows = await db.$queryRaw<Array<{ n: number }>>(
      Prisma.sql`SELECT count(*)::int AS n FROM worker_preferred_areas WHERE worker_id = ${id}::uuid`,
    );
    return rows[0]?.n ?? 0;
  }

  /** D-111: update the current application decision and append its history under the profile lock. */
  async recordApplicationDecision(
    workerId: string,
    decision: {
      action: 'REJECT' | 'RECONSIDER';
      reason: string;
      previousStatus: string;
      newStatus: string;
      actorUserId: string;
    },
    tx: Prisma.TransactionClient,
  ): Promise<{ id: string; createdAt: Date }> {
    const now = new Date();
    await tx.workerProfile.update({
      where: { id: workerId },
      data: {
        applicationRejectedAt: decision.action === 'REJECT' ? now : null,
        applicationRejectionReason: decision.action === 'REJECT' ? decision.reason : null,
      },
    });
    const event = await tx.workerApplicationDecision.create({
      data: { workerId, ...decision, createdAt: now },
    });
    return { id: event.id, createdAt: event.createdAt };
  }

  /** Stamps the final sign-off once (D-90). false = it was already stamped. Call under lock(). */
  async setSignedOff(
    id: string,
    byUserId: string,
    at: Date,
    tx: Prisma.TransactionClient,
  ): Promise<boolean> {
    const res = await tx.workerProfile.updateMany({
      where: { id, verificationSignedOffAt: null },
      data: { verificationSignedOffAt: at, verificationSignedOffByUserId: byUserId },
    });
    return res.count === 1;
  }

  /** Stamps the activation once (D-90). false = it was already stamped. Call under lock(). */
  async setActivated(
    id: string,
    byUserId: string,
    at: Date,
    tx: Prisma.TransactionClient,
  ): Promise<boolean> {
    const res = await tx.workerProfile.updateMany({
      where: { id, activatedAt: null },
      data: { activatedAt: at, activatedByUserId: byUserId },
    });
    return res.count === 1;
  }

  async list(
    filter: WorkerListFilter,
    skip: number,
    take: number,
  ): Promise<{ items: WorkerRecord[]; total: number }> {
    let ratedIds: string[] | undefined;
    if (filter.minRating !== undefined) {
      const rated = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT worker_id AS id FROM worker_rating_summaries
        WHERE rating_count > 0 AND rating_sum::float8 / rating_count >= ${filter.minRating}`);
      ratedIds = rated.map((r) => r.id);
    }
    let verifiedIds: string[] | undefined;
    if (filter.verified !== undefined) {
      const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT wp.id FROM worker_profiles wp WHERE ${verifiedWorkerCondition('wp.id')}`);
      verifiedIds = rows.map((r) => r.id);
    }
    let applicationStatusIds: string[] | undefined;
    if (filter.applicationStatus !== undefined) {
      const rows = await this.prisma.$queryRaw<
        Array<{
          id: string;
          onboardingStatus: string;
          applicationRejectedAt: Date | null;
          signedOffAt: Date | null;
          activatedAt: Date | null;
          verified: boolean;
          started: boolean;
          rejected: boolean;
          disqualified: boolean;
        }>
      >(Prisma.sql`
        SELECT wp.id,
               wp.onboarding_status AS "onboardingStatus",
               wp.application_rejected_at AS "applicationRejectedAt",
               wp.verification_signed_off_at AS "signedOffAt",
               wp.activated_at AS "activatedAt",
               ${verificationFactColumns('wp.id')}
        FROM worker_profiles wp`);
      applicationStatusIds = rows
        .filter(
          (r) =>
            deriveApplicationStatus({
              applicationRejected: r.applicationRejectedAt !== null,
              submitted: r.onboardingStatus === 'SUBMITTED',
              disqualified: r.disqualified,
              anyRejected: r.rejected,
              anyStarted: r.started,
              fullyVerified: r.verified,
              signedOffAt: r.signedOffAt,
              activatedAt: r.activatedAt,
            }) === filter.applicationStatus,
        )
        .map((r) => r.id);
    }
    let searchIds: string[] | undefined;
    if (filter.search) {
      const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM worker_profiles
        WHERE position(lower(${filter.search}) in lower(id::text)) > 0`);
      searchIds = rows.map((r) => r.id);
    }
    const todayDate = new Date(`${indiaToday()}T00:00:00.000Z`);
    const andClauses: Prisma.WorkerProfileWhereInput[] = [];
    if (ratedIds) andClauses.push({ id: { in: ratedIds } });
    if (verifiedIds) {
      andClauses.push({ id: filter.verified ? { in: verifiedIds } : { notIn: verifiedIds } });
    }
    if (applicationStatusIds) andClauses.push({ id: { in: applicationStatusIds } });
    if (filter.recheckDue !== undefined) {
      const dueCondition: Prisma.WorkerVerificationCheckWhereInput = {
        status: 'APPROVED',
        recheckAt: { not: null, lte: todayDate },
      };
      andClauses.push(
        filter.recheckDue
          ? { verificationChecks: { some: dueCondition } }
          : { verificationChecks: { none: dueCondition } },
      );
    }
    const where: Prisma.WorkerProfileWhereInput = {
      ...(andClauses.length > 0 ? { AND: andClauses } : {}),
      ...(filter.activated === undefined
        ? {}
        : { activatedAt: filter.activated ? { not: null } : null }),
      ...(filter.areaId ? { preferredAreas: { some: { areaId: filter.areaId } } } : {}),
      ...(filter.onboardingStatus ? { onboardingStatus: filter.onboardingStatus } : {}),
      ...(filter.userId ? { userId: filter.userId } : {}),
      ...(filter.categoryId ? { skills: { some: { categoryId: filter.categoryId } } } : {}),
      ...(filter.name ? { name: { contains: filter.name, mode: 'insensitive' as const } } : {}),
      ...(filter.search
        ? {
            OR: [
              { id: { in: searchIds ?? [] } },
              { name: { contains: filter.search, mode: 'insensitive' as const } },
              { applicationReference: { contains: filter.search, mode: 'insensitive' as const } },
              ...(filter.searchMobile ? [{ user: { is: { mobile: filter.searchMobile } } }] : []),
            ],
          }
        : {}),
      ...(filter.accountStatus ? { user: { is: { status: filter.accountStatus } } } : {}),
      ...(filter.createdFrom || filter.createdTo
        ? {
            createdAt: {
              ...(filter.createdFrom ? { gte: filter.createdFrom } : {}),
              ...(filter.createdTo ? { lte: filter.createdTo } : {}),
            },
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.workerProfile.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take,
        select: PROFILE_SELECT,
      }),
      this.prisma.workerProfile.count({ where }),
    ]);
    return { items: rows.map(toRecord), total };
  }
}
