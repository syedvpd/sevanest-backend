import { assertIfMatch } from '../../common/concurrency/if-match';
import { createdRange } from '../../common/time/india';
import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import {
  STORAGE_PROVIDER,
  type StorageProvider,
} from '../../integrations/storage/storage-provider.interface';
import { AuditService } from '../../common/audit/audit.service';
import { DomainException } from '../../common/errors/domain.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { isUniqueViolation } from '../../common/errors/prisma-errors';
import { Page, PageQueryDto, skipFor } from '../../common/pagination/pagination';
import { maskMobile, normalizeIndianMobile } from '../../common/validation/indian-mobile';
import { assertLanguageSupported } from '../../common/validation/language';
import { AppConfigService } from '../../config/app-config.service';
import type { CustomerVerificationStatus } from '../../generated/prisma/client';
import { UsersService } from '../users/users.service';
import type { Actor, UserRecord } from '../users/users.types';
import {
  AddressRecord,
  CustomersRepository,
  NoteRecord,
  ProfileRecord,
} from './customers.repository';
import {
  AdminCustomerDetail,
  AdminCustomerListQuery,
  AdminCustomerSummary,
  CreateCustomerProfileDto,
  CustomerNoteResponse,
  CustomerOnboardingResponse,
  CustomerProfileResponse,
  UpdateCustomerProfileDto,
} from './dto/customers.dto';
import { changedFieldNames } from '../../common/validation/fields';
import { toAdminAddressView } from './customer-addresses.service';
import { ServiceAreasService } from '../availability/service-areas.service';

export const CustomersErrorCode = {
  CUSTOMER_PROFILE_EXISTS: 'CUSTOMER_PROFILE_EXISTS',
  CUSTOMER_PROFILE_NOT_FOUND: 'CUSTOMER_PROFILE_NOT_FOUND',
  CUSTOMER_PROFILE_REQUIRED: 'CUSTOMER_PROFILE_REQUIRED',
  CUSTOMER_NOT_FOUND: 'CUSTOMER_NOT_FOUND',
  CUSTOMER_NOT_ACTIVE: 'CUSTOMER_NOT_ACTIVE',
} as const;

function toProfileView(profile: ProfileRecord, user: UserRecord | null): CustomerProfileResponse {
  return {
    id: profile.id,
    name: profile.name,
    email: profile.email,
    preferredLanguage: profile.preferredLanguage,
    mobile: user?.mobile ?? '',
    verificationStatus: profile.verificationStatus,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
}

/**
 * Customer profile (FR-CUS-003/004/006) and the admin customer-management use cases (FRD FM-02: view status, add notes,
 * change status). Suspension is NOT here: it is the account status owned by Users. Profile verification starts PENDING
 * and changes only by an authorised admin, because the rule that promotes PENDING to VERIFIED is an open decision.
 */
@Injectable()
export class CustomersService {
  constructor(
    private readonly repository: CustomersRepository,
    private readonly users: UsersService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    private readonly areas: ServiceAreasService,
    @Optional() @Inject(STORAGE_PROVIDER) private readonly storage?: StorageProvider,
  ) {}

  // --- the customer's own profile ---------------------------------------------------------------------------

  async createMyProfile(
    userId: string,
    dto: CreateCustomerProfileDto,
  ): Promise<CustomerProfileResponse> {
    assertLanguageSupported(dto.preferredLanguage, this.config.supportedLanguages);
    try {
      const profile = await this.repository.transaction(async (tx) => {
        const created = await this.repository.createProfile({ userId, ...dto }, tx);
        await this.audit.record(
          {
            action: 'customer.profile_create',
            entityType: 'customer_profile',
            entityId: created.id,
            actorId: userId,
            metadata: { verificationStatus: created.verificationStatus },
          },
          tx,
        );
        return created;
      });
      return toProfileView(profile, await this.users.findById(userId));
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DomainException(
          CustomersErrorCode.CUSTOMER_PROFILE_EXISTS,
          'A profile already exists for this account',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  /**
   * Contract for Booking: one of the customer's own, still active addresses. null covers "not mine",
   * "removed" and "no profile yet", so a caller cannot tell them apart.
   */
  async findActiveAddressForBooking(
    userId: string,
    addressId: string,
  ): Promise<{
    id: string;
    city: string;
    area: string;
    latitude: number | null;
    longitude: number | null;
  } | null> {
    const profile = await this.repository.findProfileByUserId(userId);
    if (!profile) return null;
    const address = await this.repository.findActiveAddress(profile.id, addressId);
    return address
      ? {
          id: address.id,
          city: address.city,
          area: address.area,
          latitude: address.latitude,
          longitude: address.longitude,
        }
      : null;
  }

  /** Contract for Home: area name and city of the customer's default (else newest) active address, or null. */
  async defaultAreaOf(userId: string): Promise<{ area: string; city: string } | null> {
    const profile = await this.repository.findProfileByUserId(userId);
    if (!profile) return null;
    const [first] = await this.repository.listActiveAddresses(profile.id);
    return first ? { area: first.area, city: first.city } : null;
  }

  /**
   * Contract for Booking (staff creating a booking for a customer): the user id behind a customer id. 404 when there is no such customer,
   * 409 CUSTOMER_NOT_ACTIVE for a suspended account.
   */
  async activeUserIdOf(customerId: string): Promise<string> {
    const profile = await this.requireCustomer(customerId);
    const user = await this.users.findById(profile.userId);
    if (!user || user.status !== 'ACTIVE') {
      throw new DomainException(
        CustomersErrorCode.CUSTOMER_NOT_ACTIVE,
        'The customer account is not active',
        HttpStatus.CONFLICT,
      );
    }
    return profile.userId;
  }

  /** Contract for Booking: contact information (name, phone) for customer user IDs. */
  contactsByUserIds(
    userIds: string[],
  ): Promise<Map<string, { name: string; phone: string | null }>> {
    return this.repository.contactsByUserIds(userIds);
  }

  /**
   * Where the customer is in onboarding, for the app to decide the next screen after a restart or a new sign-in. A customer with no
   * profile yet is a normal answer (not a 404): the first screen is the profile.
   */
  async onboarding(userId: string): Promise<CustomerOnboardingResponse> {
    const profile = await this.repository.findProfileByUserId(userId);
    if (!profile) {
      return {
        profileCreated: false,
        steps: [
          {
            key: 'PROFILE',
            label: 'Your details',
            done: false,
            missing: ['name', 'email', 'preferredLanguage'],
          },
          { key: 'ADDRESS', label: 'Your address', done: false, missing: ['address'] },
          { key: 'VERIFICATION', label: 'Verification', done: false, missing: [] },
        ],
        nextStep: 'PROFILE',
        verificationStatus: null,
        canBook: false,
      };
    }
    const addresses = await this.repository.listActiveAddresses(profile.id);
    const steps = [
      { key: 'PROFILE', label: 'Your details', done: true, missing: [] as string[] },
      {
        key: 'ADDRESS',
        label: 'Your address',
        done: addresses.length > 0,
        missing: addresses.length > 0 ? [] : ['address'],
      },
      {
        key: 'VERIFICATION',
        label: 'Verification',
        done: profile.verificationStatus === 'VERIFIED',
        missing: [],
      },
    ];
    const next = steps.find((x) => !x.done);
    return {
      profileCreated: true,
      steps,
      nextStep: next ? next.key : null,
      verificationStatus: profile.verificationStatus,
      canBook: addresses.length > 0,
    };
  }

  async getMyProfile(userId: string): Promise<CustomerProfileResponse> {
    const [profile, user] = await Promise.all([
      this.repository.findProfileByUserId(userId),
      this.users.findById(userId),
    ]);
    if (!profile) {
      throw this.profileNotFound();
    }
    return toProfileView(profile, user);
  }

  async updateMyProfile(
    userId: string,
    dto: UpdateCustomerProfileDto,
    ifMatch?: string,
  ): Promise<CustomerProfileResponse> {
    const fields = changedFieldNames(dto);
    if (fields.length === 0) {
      throw new DomainException(
        ErrorCode.VALIDATION_FAILED,
        'Request validation failed',
        HttpStatus.BAD_REQUEST,
        [{ field: 'body', messages: ['at least one field must be provided'] }],
      );
    }
    if (dto.preferredLanguage !== undefined) {
      assertLanguageSupported(dto.preferredLanguage, this.config.supportedLanguages);
    }
    const profile = await this.repository.transaction(async (tx) => {
      const existing = await this.repository.findProfileByUserId(userId, tx);
      if (!existing || !(await this.repository.lockProfile(existing.id, tx))) {
        throw this.profileNotFound();
      }
      // Optimistic concurrency: the edit is applied only if the profile is still the version the app showed (412 STALE_VERSION).
      assertIfMatch(ifMatch, (await this.repository.findProfileById(existing.id, tx))!.updatedAt);
      const updated = await this.repository.updateProfile(
        existing.id,
        { name: dto.name, email: dto.email, preferredLanguage: dto.preferredLanguage },
        tx,
      );
      // Field NAMES only: the values are personal data and never go to the audit log.
      await this.audit.record(
        {
          action: 'customer.profile_update',
          entityType: 'customer_profile',
          entityId: existing.id,
          actorId: userId,
          metadata: { changedFields: fields },
        },
        tx,
      );
      return updated;
    });
    return toProfileView(profile, await this.users.findById(userId));
  }

  // --- admin customer management ----------------------------------------------------------------------------

  async adminList(query: AdminCustomerListQuery): Promise<Page<AdminCustomerSummary>> {
    let userId: string | undefined;
    if (query.mobile !== undefined) {
      const normalized = normalizeIndianMobile(query.mobile);
      const user = normalized ? await this.users.findByMobile(normalized) : null;
      if (!user) {
        return { data: [], meta: { page: query.page, limit: query.limit, total: 0 } };
      }
      userId = user.id;
    }
    const { items, total } = await this.repository.listProfiles(
      {
        verificationStatus: query.verificationStatus,
        userId,
        name: query.name,
        accountStatus: query.accountStatus,
        city: query.city,
        ...createdRange(query.createdFrom, query.createdTo),
      },
      skipFor(query),
      query.limit,
    );
    const [userList, defaultAddresses, bookingCounts] = await Promise.all([
      this.users.findManyByIds(items.map((p) => p.userId)),
      this.repository.defaultAddressesByCustomerIds(items.map((p) => p.id)),
      this.repository.bookingCountsByUserIds(items.map((p) => p.userId)),
    ]);
    const users = new Map(userList.map((u) => [u.id, u]));
    return {
      data: items.map((profile) =>
        this.toSummary(
          profile,
          users.get(profile.userId) ?? null,
          false,
          defaultAddresses.get(profile.id) ?? null,
          bookingCounts.get(profile.userId) ?? 0,
        ),
      ),
      meta: { page: query.page, limit: query.limit, total },
    };
  }

  async adminGet(customerId: string): Promise<AdminCustomerDetail> {
    const profile = await this.requireCustomer(customerId);
    const [user, addresses, bookingCounts] = await Promise.all([
      this.users.findById(profile.userId),
      this.repository.listAllAddresses(profile.id),
      this.repository.bookingCountsByUserIds([profile.userId]),
    ]);
    const addressViews = await Promise.all(
      addresses.map(async (address) => {
        const [serviceability, photoUrl] = await Promise.all([
          this.areas.evaluateServiceability({
            area: address.area,
            city: address.city,
            latitude: address.latitude,
            longitude: address.longitude,
          }),
          address.photoObjectKey && this.storage
            ? this.storage
                .createDownloadUrl({
                  objectKey: address.photoObjectKey,
                  ttlSeconds: 900,
                })
                .then((res) => res.url)
                .catch(() => null)
            : Promise.resolve(null),
        ]);
        return toAdminAddressView(address, serviceability, photoUrl);
      }),
    );
    const primaryAddress =
      addresses.find((a) => a.isDefault && a.isActive) ??
      addresses.find((a) => a.isActive) ??
      addresses[0] ??
      null;
    return {
      ...this.toSummary(
        profile,
        user,
        false,
        primaryAddress,
        bookingCounts.get(profile.userId) ?? 0,
      ),
      updatedAt: profile.updatedAt,
      addresses: addressViews,
    };
  }

  /** Changes the verification state (FRD FM-02 "Admin can ... change status"). The change and its audit record commit together. */
  async adminSetVerificationStatus(
    customerId: string,
    status: CustomerVerificationStatus,
    note: string | undefined,
    actor: Actor & { userId: string },
    ifMatch?: string,
  ): Promise<AdminCustomerSummary> {
    const profile = await this.repository.transaction(async (tx) => {
      if (!(await this.repository.lockProfile(customerId, tx))) {
        throw this.customerNotFound();
      }
      const before = (await this.repository.findProfileById(customerId, tx))!;
      assertIfMatch(ifMatch, before.updatedAt);
      // Staff have decided: from now on automatic verification leaves this customer alone, even when the status itself is unchanged.
      const updated = await this.repository.setVerificationStatus(customerId, status, tx, true);
      if (before.verificationStatus === status) {
        return updated;
      }
      await this.audit.record(
        {
          action: 'customer.verification_status_change',
          entityType: 'customer_profile',
          entityId: customerId,
          actorId: actor.userId,
          actorRole: actor.roles.join(',') || null,
          metadata: { from: before.verificationStatus, to: status, note: note ?? null },
        },
        tx,
      );
      return updated;
    });
    return this.toSummary(profile, await this.users.findById(profile.userId), false);
  }

  async adminAddNote(
    customerId: string,
    note: string,
    actor: Actor & { userId: string },
  ): Promise<CustomerNoteResponse> {
    return this.repository.transaction(async (tx) => {
      if (!(await this.repository.lockProfile(customerId, tx))) {
        throw this.customerNotFound();
      }
      const created = await this.repository.createNote(
        { customerId, authorId: actor.userId, note },
        tx,
      );
      // The note text is operational/personal content: audit its id only.
      await this.audit.record(
        {
          action: 'customer.note_add',
          entityType: 'customer_profile',
          entityId: customerId,
          actorId: actor.userId,
          actorRole: actor.roles.join(',') || null,
          metadata: { noteId: created.id },
        },
        tx,
      );
      return toNoteView(created);
    });
  }

  async adminListNotes(
    customerId: string,
    query: PageQueryDto,
  ): Promise<Page<CustomerNoteResponse>> {
    await this.requireCustomer(customerId);
    const { items, total } = await this.repository.listNotes(
      customerId,
      skipFor(query),
      query.limit,
    );
    return {
      data: items.map(toNoteView),
      meta: { page: query.page, limit: query.limit, total },
    };
  }

  // --- helpers ----------------------------------------------------------------------------------------------

  private async requireCustomer(customerId: string): Promise<ProfileRecord> {
    const profile = await this.repository.findProfileById(customerId);
    if (!profile) {
      throw this.customerNotFound();
    }
    return profile;
  }

  private toSummary(
    profile: ProfileRecord,
    user: UserRecord | null,
    maskedMobile: boolean,
    address: AddressRecord | null = null,
    bookingCount = 0,
  ): AdminCustomerSummary {
    const fullAddress = address
      ? [address.line, address.line2, address.area, address.city, address.state, address.pincode]
          .filter((part): part is string => Boolean(part && part.trim()))
          .join(', ')
      : null;
    return {
      id: profile.id,
      userId: profile.userId,
      name: profile.name,
      email: profile.email,
      mobile: maskedMobile ? maskMobile(user?.mobile) : (user?.mobile ?? null),
      preferredLanguage: profile.preferredLanguage,
      verificationStatus: profile.verificationStatus,
      accountStatus: user?.status ?? 'ACTIVE',
      locality: address?.area ?? null,
      city: address?.city ?? null,
      fullAddress,
      bookingCount,
      createdAt: profile.createdAt,
    };
  }

  private profileNotFound(): DomainException {
    return new DomainException(
      CustomersErrorCode.CUSTOMER_PROFILE_NOT_FOUND,
      'Customer profile not found',
      HttpStatus.NOT_FOUND,
    );
  }

  private customerNotFound(): DomainException {
    return new DomainException(
      CustomersErrorCode.CUSTOMER_NOT_FOUND,
      'Customer not found',
      HttpStatus.NOT_FOUND,
    );
  }
}

function toNoteView(note: NoteRecord): CustomerNoteResponse {
  return { id: note.id, authorId: note.authorId, note: note.note, createdAt: note.createdAt };
}
