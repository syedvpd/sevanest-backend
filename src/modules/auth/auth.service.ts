import { HttpStatus, Injectable } from '@nestjs/common';
import { AuditService } from '../../common/audit/audit.service';
import { DomainException } from '../../common/errors/domain.exception';
import { PasswordHasher } from '../../common/security/password-hasher.service';
import type { UserType } from '../../generated/prisma/client';
import { UsersService } from '../users/users.service';
import type { UserRecord } from '../users/users.types';
import { AdminLoginThrottle } from './admin-login-throttle.service';
import { AuthErrorCode } from './auth.errors';
import { OtpIssueResult, OtpService } from './otp.service';
import { DeviceInfo, IssuedTokens, SessionService } from './session.service';

export type AppType = 'CUSTOMER' | 'WORKER';

export interface LoginResult extends IssuedTokens {
  user: {
    id: string;
    type: UserType;
    isNewUser: boolean;
    roles?: string[];
    permissions?: string[];
  };
}

/** Authentication use cases (FR-AUTH-001..005). Delegates storage to Users/Sessions; owns the login rules. */
@Injectable()
export class AuthService {
  constructor(
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly users: UsersService,
    private readonly hasher: PasswordHasher,
    private readonly throttle: AdminLoginThrottle,
    private readonly audit: AuditService,
  ) {}

  /**
   * Always answers the same way for every number: account type and status are only checked at verifyOtp, so this
   * unauthenticated endpoint cannot be used to probe which mobiles are registered, as what, or suspended.
   */
  async requestOtp(mobile: string, clientIp: string, appType: AppType): Promise<OtpIssueResult> {
    // DEC-15: a suspended or wrong-app account gets the very same answer and the very same rate limits as anyone else, but no SMS is sent.
    const user = await this.users.findByMobile(mobile);
    return this.otp.issue(
      mobile,
      clientIp,
      !user || (user.status === 'ACTIVE' && user.type === appType),
    );
  }

  async verifyOtp(
    input: { mobile: string; otp: string; appType: AppType; intent?: 'LOGIN' | 'REGISTER' },
    device: DeviceInfo,
  ): Promise<LoginResult> {
    try {
      await this.otp.verify(input.mobile, input.otp);
    } catch (error) {
      await this.auditOtpFailure(error, input.appType);
      throw error;
    }

    const { user, isNewUser } = await this.users.findOrCreateByMobile(input.mobile, input.appType);
    this.assertCanLogin(user, input.appType);
    if (input.intent === 'REGISTER' && !isNewUser) {
      throw new DomainException(
        AuthErrorCode.ACCOUNT_ALREADY_EXISTS,
        'An account already exists for this mobile number. Please log in instead.',
        HttpStatus.CONFLICT,
      );
    }

    const tokens = await this.sessions.startSession(user.id, device);
    await this.audit.record({
      action: 'auth.login',
      entityType: 'session',
      entityId: tokens.sessionId,
      actorId: user.id,
      actorRole: input.appType,
      metadata: { method: 'otp', appType: input.appType, isNewUser },
    });
    return { ...tokens, user: { id: user.id, type: user.type, isNewUser } };
  }

  async adminLogin(
    input: { email: string; password: string },
    clientIp: string,
    device: DeviceInfo,
  ): Promise<LoginResult> {
    const accountKey = AdminLoginThrottle.accountKey(input.email);
    // The attempt slot is taken BEFORE the slow hash, so a concurrent burst cannot all pass a stale "not locked" check.
    // It stays used unless authentication succeeds (a wrong password and a suspended account both count as attempts).
    const { lastAllowed: lockedOut } = await this.throttle.reserve(accountKey, clientIp);

    const user = await this.users.findCredentialsByEmail(input.email);
    const isAdminWithPassword = user?.type === 'ADMIN' && user.passwordHash !== null;
    // Always spend one hash verification so timing does not reveal whether the email exists.
    const stored = isAdminWithPassword ? user.passwordHash! : await this.hasher.dummyHash();
    const passwordOk = await this.hasher.verify(input.password, stored);

    if (!isAdminWithPassword || !passwordOk) {
      if (user?.type === 'ADMIN') {
        await this.audit.record({
          action: 'auth.admin_login_failed',
          entityType: 'user',
          entityId: user.id,
          actorId: user.id,
          metadata: { reason: 'bad_credentials', lockedOut },
        });
      }
      throw new DomainException(
        AuthErrorCode.INVALID_CREDENTIALS,
        'Invalid email or password',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (user.status !== 'ACTIVE') {
      await this.audit.record({
        action: 'auth.admin_login_failed',
        entityType: 'user',
        entityId: user.id,
        actorId: user.id,
        metadata: { reason: 'suspended' },
      });
      throw this.suspended();
    }

    const [, tokens, access] = await Promise.all([
      this.throttle.release(accountKey, clientIp),
      this.sessions.startSession(user.id, device),
      this.users.getAccess(user.id),
    ]);
    await this.audit.record({
      action: 'auth.login',
      entityType: 'session',
      entityId: tokens.sessionId,
      actorId: user.id,
      actorRole: access.roles.join(',') || null,
      metadata: { method: 'password' },
    });
    return {
      ...tokens,
      user: {
        id: user.id,
        type: user.type,
        isNewUser: false,
        roles: access.roles,
        permissions: access.permissions,
      },
    };
  }

  /**
   * Self-service password change for the signed-in admin. The current password is re-verified (a stolen access token alone is not
   * enough; wrong attempts count towards the same lockout as login). On success every OTHER session is revoked in the same
   * transaction as the new hash, and the change is audited without any secret. Password RESET for a forgotten password is not
   * provided: it needs a delivery channel and a decision (Q-29).
   */
  async changeAdminPassword(
    userId: string,
    currentSessionId: string,
    input: { currentPassword: string; newPassword: string },
    clientIp: string,
  ): Promise<{ revokedSessions: number }> {
    const user = await this.users.findCredentialsById(userId);
    if (!user || user.type !== 'ADMIN' || user.passwordHash === null || user.email === null) {
      throw new DomainException(
        AuthErrorCode.INVALID_CREDENTIALS,
        'Invalid credentials',
        HttpStatus.UNAUTHORIZED,
      );
    }
    const accountKey = AdminLoginThrottle.accountKey(user.email);
    this.users.assertPasswordMeetsPolicy(input.newPassword, 'newPassword');
    // Same reserve-before-verify rule as login: wrong current passwords draw from the same attempt budget.
    const { lastAllowed: lockedOut } = await this.throttle.reserve(accountKey, clientIp);
    if (!(await this.hasher.verify(input.currentPassword, user.passwordHash))) {
      await this.audit.record({
        action: 'auth.admin_password_change_failed',
        entityType: 'user',
        entityId: userId,
        actorId: userId,
        metadata: { reason: 'bad_current_password', lockedOut },
      });
      throw new DomainException(
        AuthErrorCode.CURRENT_PASSWORD_INCORRECT,
        'The current password is incorrect',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    await this.throttle.release(accountKey, clientIp);
    if (input.newPassword === input.currentPassword) {
      throw new DomainException(
        AuthErrorCode.PASSWORD_UNCHANGED,
        'The new password must differ from the current password',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const newHash = await this.users.hashPassword(input.newPassword);
    const revokedSessions = await this.sessions.revokeOthersWith(
      userId,
      currentSessionId,
      async (tx) => {
        await this.users.setPasswordHash(userId, newHash, tx);
        await this.audit.record(
          {
            action: 'auth.admin_password_change',
            entityType: 'user',
            entityId: userId,
            actorId: userId,
          },
          tx,
        );
      },
    );
    return { revokedSessions };
  }

  /**
   * Wrong-OTP attempts and the lockout they trigger are security events. Only the failure kind and the app are recorded: no
   * mobile number, no code. Repeat attempts while already locked and expiry are not recorded (they add volume, not signal).
   */
  private async auditOtpFailure(error: unknown, appType: AppType): Promise<void> {
    const code = error instanceof DomainException ? error.code : undefined;
    if (code !== AuthErrorCode.OTP_INVALID && code !== AuthErrorCode.OTP_ATTEMPTS_EXCEEDED) return;
    await this.audit.record({
      action: 'auth.otp_failed',
      entityType: 'otp',
      metadata: { reason: code, appType },
    });
  }

  private assertCanLogin(user: UserRecord, appType: AppType): void {
    if (user.type !== appType) {
      // One mobile = one account (open product decision). Admin accounts never use OTP.
      throw new DomainException(
        AuthErrorCode.ACCOUNT_TYPE_MISMATCH,
        'This mobile number is registered for a different type of account',
        HttpStatus.CONFLICT,
      );
    }
    if (user.status !== 'ACTIVE') {
      throw this.suspended();
    }
  }

  private suspended(): DomainException {
    return new DomainException(
      AuthErrorCode.ACCOUNT_SUSPENDED,
      'This account is suspended',
      HttpStatus.FORBIDDEN,
    );
  }
}
