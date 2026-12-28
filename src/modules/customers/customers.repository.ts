import { Injectable } from '@nestjs/common';
import { Prisma, type CustomerVerificationStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';

type Db = Prisma.TransactionClient | PrismaService;

export interface ProfileRecord {
  id: string;
  userId: string;
  name: string;
  email: string;
  preferredLanguage: string;
  verificationStatus: CustomerVerificationStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface AddressRecord {
  id: string;
  customerId: string;
  line: string;
  area: string;
  city: string;
  pincode: string;
  label: string | null;
  line2: string | null;
  state: string | null;
  latitude: number | null;
  longitude: number | null;
  isDefault: boolean;
  isActive: boolean;
  photoObjectKey: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NoteRecord {
  id: string;
  customerId: string;
  authorId: string;
  note: string;
  createdAt: Date;
}

const PROFILE_SELECT = {
  id: true,
  userId: true,
  name: true,
  email: true,
  preferredLanguage: true,
  verificationStatus: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CustomerProfileSelect;

const ADDRESS_SELECT = {
  id: true,
  customerId: true,
  line: true,
  area: true,
  city: true,
  pincode: true,
  label: true,
  line2: true,
  state: true,
  latitude: true,
  longitude: true,
  isDefault: true,
  isActive: true,
  photoObjectKey: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CustomerAddressSelect;

type AddressRow = Prisma.CustomerAddressGetPayload<{ select: typeof ADDRESS_SELECT }>;

function toAddress(row: AddressRow): AddressRecord {
  return {
    ...row,
    latitude: row.latitude === null ? null : Number(row.latitude),
    longitude: row.longitude === null ? null : Number(row.longitude),
  };
}

export interface ProfileListFilter {
  verificationStatus?: CustomerVerificationStatus;
  userId?: string;
  name?: string;
  accountStatus?: 'ACTIVE' | 'SUSPENDED';
  city?: string;
  /** Inclusive UTC instants. */
  createdFrom?: Date;
  createdTo?: Date;
}

/** The only place that reads or writes `customer_profiles`, `customer_addresses` and `customer_notes`. */
@Injectable()
export class CustomersRepository {
  constructor(private readonly prisma: PrismaService) {}

  transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  // --- profiles -----------------------------------------------------------------------------------------------

  findProfileByUserId(userId: string, db: Db = this.prisma): Promise<ProfileRecord | null> {
    return db.customerProfile.findUnique({ where: { userId }, select: PROFILE_SELECT });
  }

  async contactsByUserIds(
    userIds: string[],
    db: Db = this.prisma,
  ): Promise<Map<string, { name: string; phone: string | null }>> {
    if (userIds.length === 0) return new Map();
    const rows = await db.customerProfile.findMany({
      where: { userId: { in: userIds } },
      select: {
        userId: true,
        name: true,
        user: { select: { mobile: true } },
      },
    });
    return new Map(rows.map((r) => [r.userId, { name: r.name, phone: r.user?.mobile ?? null }]));
  }

  findProfileById(id: string, db: Db = this.prisma): Promise<ProfileRecord | null> {
    return db.customerProfile.findUnique({ where: { id }, select: PROFILE_SELECT });
  }

  createProfile(
    data: { userId: string; name: string; email: string; preferredLanguage: string },
    tx: Prisma.TransactionClient,
  ): Promise<ProfileRecord> {
    return tx.customerProfile.create({ data, select: PROFILE_SELECT });
  }

  updateProfile(
    id: string,
    data: { name?: string; email?: string; preferredLanguage?: string },
    tx: Prisma.TransactionClient,
  ): Promise<ProfileRecord> {
    return tx.customerProfile.update({ where: { id }, data, select: PROFILE_SELECT });
  }

  setVerificationStatus(
    id: string,
    verificationStatus: CustomerVerificationStatus,
    tx: Prisma.TransactionClient,
    byAdmin = false,
  ): Promise<ProfileRecord> {
    return tx.customerProfile.update({
      where: { id },
      data: { verificationStatus, ...(byAdmin ? { verificationAdminSet: true } : {}) },
      select: PROFILE_SELECT,
    });
  }

  /**
   * Serialises every mutation of one customer's addresses/status by locking the parent profile row for the rest of
   * the transaction. Returns false when the profile does not exist.
   */
  async lockProfile(id: string, tx: Prisma.TransactionClient): Promise<boolean> {
    const rows = await tx.$queryRaw<
      Array<{ id: string }>
    >`SELECT id FROM customer_profiles WHERE id = ${id}::uuid FOR UPDATE`;
    return rows.length === 1;
  }

  /** Automatic verification input: the current status, whether staff set it by hand, and how many active addresses exist. */
  async verificationState(
    customerId: string,
    tx: Prisma.TransactionClient,
  ): Promise<{
    status: CustomerVerificationStatus;
    adminSet: boolean;
    activeAddresses: number;
  } | null> {
    const row = await tx.customerProfile.findUnique({
      where: { id: customerId },
      select: {
        verificationStatus: true,
        verificationAdminSet: true,
        _count: { select: { addresses: { where: { isActive: true } } } },
      },
    });
    return row
      ? {
          status: row.verificationStatus,
          adminSet: row.verificationAdminSet,
          activeAddresses: row._count.addresses,
        }
      : null;
  }

  async listProfiles(
    filter: ProfileListFilter,
    skip: number,
    take: number,
  ): Promise<{ items: ProfileRecord[]; total: number }> {
    const where: Prisma.CustomerProfileWhereInput = {
      ...(filter.verificationStatus ? { verificationStatus: filter.verificationStatus } : {}),
      ...(filter.userId ? { userId: filter.userId } : {}),
      ...(filter.name ? { name: { contains: filter.name, mode: 'insensitive' as const } } : {}),
      ...(filter.accountStatus ? { user: { is: { status: filter.accountStatus } } } : {}),
      ...(filter.city
        ? {
            addresses: {
              some: { isActive: true, city: { equals: filter.city, mode: 'insensitive' as const } },
            },
          }
        : {}),
      ...(filter.createdFrom || filter.createdTo
        ? {
            createdAt: {
              ...(filter.createdFrom ? { gte: filter.createdFrom } : {}),
              ...(filter.createdTo ? { lte: filter.createdTo } : {}),
            },
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.customerProfile.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take,
        select: PROFILE_SELECT,
      }),
      this.prisma.customerProfile.count({ where }),
    ]);
    return { items, total };
  }

  // --- addresses ----------------------------------------------------------------------------------------------

  async createAddress(
    data: {
      customerId: string;
      line: string;
      area: string;
      city: string;
      pincode: string;
      label: string | null;
      line2: string | null;
      state: string | null;
      latitude: number | null;
      longitude: number | null;
      isDefault: boolean;
    },
    tx: Prisma.TransactionClient,
  ): Promise<AddressRecord> {
    return toAddress(await tx.customerAddress.create({ data, select: ADDRESS_SELECT }));
  }

  async defaultAddressesByCustomerIds(
    customerIds: string[],
    db: Db = this.prisma,
  ): Promise<Map<string, AddressRecord>> {
    if (customerIds.length === 0) return new Map();
    const rows = await db.$queryRaw<
      Array<{
        id: string;
        customerId: string;
        line: string;
        area: string;
        city: string;
        pincode: string;
        label: string | null;
        line2: string | null;
        state: string | null;
        latitude: number | null;
        longitude: number | null;
        isDefault: boolean;
        isActive: boolean;
        photoObjectKey: string | null;
        createdAt: Date;
        updatedAt: Date;
      }>
    >(Prisma.sql`
      SELECT DISTINCT ON (customer_id)
        id,
        customer_id AS "customerId",
        line,
        area,
        city,
        pincode,
        label,
        line2,
        state,
        latitude::float8 AS latitude,
        longitude::float8 AS longitude,
        is_default AS "isDefault",
        is_active AS "isActive",
        photo_object_key AS "photoObjectKey",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM customer_addresses
      WHERE customer_id = ANY(${customerIds}::uuid[]) AND is_active = true
      ORDER BY customer_id, is_default DESC, updated_at DESC, id DESC
    `);
    return new Map(rows.map((r) => [r.customerId, r]));
  }

  /** Ownership is part of the query: an address id from another customer simply is not found. */
  async findActiveAddress(
    customerId: string,
    addressId: string,
    db: Db = this.prisma,
  ): Promise<AddressRecord | null> {
    const row = await db.customerAddress.findFirst({
      where: { id: addressId, customerId, isActive: true },
      select: ADDRESS_SELECT,
    });
    return row ? toAddress(row) : null;
  }

  countActiveAddresses(customerId: string, tx: Prisma.TransactionClient): Promise<number> {
    return tx.customerAddress.count({ where: { customerId, isActive: true } });
  }

  async listActiveAddresses(customerId: string): Promise<AddressRecord[]> {
    const rows = await this.prisma.customerAddress.findMany({
      where: { customerId, isActive: true },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: ADDRESS_SELECT,
    });
    return rows.map(toAddress);
  }

  async listAllAddresses(customerId: string): Promise<AddressRecord[]> {
    const rows = await this.prisma.customerAddress.findMany({
      where: { customerId },
      orderBy: [{ isActive: 'desc' }, { isDefault: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: ADDRESS_SELECT,
    });
    return rows.map(toAddress);
  }

  async updateAddress(
    id: string,
    data: Partial<
      Pick<
        AddressRecord,
        | 'line'
        | 'area'
        | 'city'
        | 'pincode'
        | 'latitude'
        | 'longitude'
        | 'label'
        | 'line2'
        | 'state'
      >
    >,
    tx: Prisma.TransactionClient,
  ): Promise<AddressRecord> {
    return toAddress(
      await tx.customerAddress.update({ where: { id }, data, select: ADDRESS_SELECT }),
    );
  }

  /** Fills the map location of an active address of this customer. Returns null when the address is gone. */
  async setAddressCoordinates(
    customerId: string,
    addressId: string,
    point: { latitude: number; longitude: number },
  ): Promise<AddressRecord | null> {
    const result = await this.prisma.customerAddress.updateMany({
      where: { id: addressId, customerId, isActive: true },
      data: { latitude: point.latitude, longitude: point.longitude },
    });
    if (result.count === 0) return null;
    return this.findActiveAddress(customerId, addressId);
  }

  async clearDefault(customerId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.customerAddress.updateMany({
      where: { customerId, isDefault: true },
      data: { isDefault: false },
    });
  }

  async markDefault(id: string, tx: Prisma.TransactionClient): Promise<AddressRecord> {
    return toAddress(
      await tx.customerAddress.update({
        where: { id },
        data: { isDefault: true },
        select: ADDRESS_SELECT,
      }),
    );
  }

  async deactivateAddress(id: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.customerAddress.update({
      where: { id },
      data: { isActive: false, isDefault: false },
      select: { id: true },
    });
  }

  async setAddressPhoto(
    id: string,
    photoObjectKey: string | null,
    tx?: Prisma.TransactionClient,
  ): Promise<AddressRecord> {
    const client = tx ?? this.prisma;
    return toAddress(
      await client.customerAddress.update({
        where: { id },
        data: { photoObjectKey },
        select: ADDRESS_SELECT,
      }),
    );
  }

  // --- notes --------------------------------------------------------------------------------------------------

  createNote(
    data: { customerId: string; authorId: string; note: string },
    tx: Prisma.TransactionClient,
  ): Promise<NoteRecord> {
    return tx.customerNote.create({
      data,
      select: { id: true, customerId: true, authorId: true, note: true, createdAt: true },
    });
  }

  async listNotes(
    customerId: string,
    skip: number,
    take: number,
  ): Promise<{ items: NoteRecord[]; total: number }> {
    const [items, total] = await Promise.all([
      this.prisma.customerNote.findMany({
        where: { customerId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take,
        select: { id: true, customerId: true, authorId: true, note: true, createdAt: true },
      }),
      this.prisma.customerNote.count({ where: { customerId } }),
    ]);
    return { items, total };
  }

  /** Batched total booking counts keyed by customer userId (uses booking customerUserId index). */
  async bookingCountsByUserIds(
    userIds: string[],
    db: Db = this.prisma,
  ): Promise<Map<string, number>> {
    if (userIds.length === 0) return new Map();
    const rows = await db.booking.groupBy({
      by: ['customerUserId'],
      where: { customerUserId: { in: userIds } },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.customerUserId, r._count._all]));
  }
}
