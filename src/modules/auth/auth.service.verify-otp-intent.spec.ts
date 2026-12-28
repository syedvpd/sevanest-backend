import { HttpStatus } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthErrorCode } from './auth.errors';
import { DomainException } from '../../common/errors/domain.exception';
import type { OtpService } from './otp.service';
import type { SessionService } from './session.service';
import type { UsersService } from '../users/users.service';
import type { AuditService } from '../../common/audit/audit.service';
import type { PasswordHasher } from '../../common/security/password-hasher.service';
import type { AdminLoginThrottle } from './admin-login-throttle.service';

describe('AuthService.verifyOtp — registration intent (TC_AUTH_021 / DEF-002)', () => {
  const device = { deviceId: 'dev-1', deviceName: 'Pixel' };

  function makeService(isNewUser: boolean) {
    const otp = { verify: jest.fn().mockResolvedValue(undefined) };
    const sessions = {
      startSession: jest.fn().mockResolvedValue({
        sessionId: 'sess-1',
        accessToken: 'acc',
        refreshToken: 'ref',
        expiresIn: 900,
      }),
    };
    const users = {
      findOrCreateByMobile: jest.fn().mockResolvedValue({
        user: { id: 'user-1', type: 'WORKER', status: 'ACTIVE', mobile: '+919876543210' },
        isNewUser,
      }),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = new AuthService(
      otp as unknown as OtpService,
      sessions as unknown as SessionService,
      users as unknown as UsersService,
      {} as PasswordHasher,
      {} as AdminLoginThrottle,
      audit as unknown as AuditService,
    );
    return { service, sessions, audit };
  }

  it('rejects REGISTER intent for an existing account with 409 without creating a session', async () => {
    const { service, sessions, audit } = makeService(false);

    await expect(
      service.verifyOtp(
        { mobile: '+919876543210', otp: '123456', appType: 'WORKER', intent: 'REGISTER' },
        device,
      ),
    ).rejects.toMatchObject({
      code: AuthErrorCode.ACCOUNT_ALREADY_EXISTS,
      status: HttpStatus.CONFLICT,
    } as Partial<DomainException>);

    expect(sessions.startSession).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('allows REGISTER intent for a new user and creates a session', async () => {
    const { service, sessions } = makeService(true);

    const res = await service.verifyOtp(
      { mobile: '+919876543210', otp: '123456', appType: 'WORKER', intent: 'REGISTER' },
      device,
    );

    expect(res.user.isNewUser).toBe(true);
    expect(sessions.startSession).toHaveBeenCalledTimes(1);
  });

  it('preserves existing login behavior when intent is LOGIN or omitted', async () => {
    const { service, sessions } = makeService(false);

    await service.verifyOtp(
      { mobile: '+919876543210', otp: '123456', appType: 'WORKER', intent: 'LOGIN' },
      device,
    );
    await service.verifyOtp({ mobile: '+919876543210', otp: '123456', appType: 'WORKER' }, device);

    expect(sessions.startSession).toHaveBeenCalledTimes(2);
  });
});
