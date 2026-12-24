import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateServiceAreaDto, UpdateServiceAreaDto } from './availability.dto';
import { CreateServiceCategoryDto } from '../../service-categories/dto/categories.dto';
import { CreateTemplateDto, UpdateTemplateDto } from '../../notifications/dto/notifications.dto';

describe('Data Validation Testing Report Fixes (unit)', () => {
  describe('Service Area PIN codes (DEF-001 to DEF-012)', () => {
    it('accepts a non-empty array of valid 6-digit string PIN codes', async () => {
      const dto = plainToInstance(CreateServiceAreaDto, {
        name: 'Madhapur',
        city: 'Hyderabad',
        pincodes: ['500081', '500084'],
      });
      expect(await validate(dto)).toHaveLength(0);
    });

    it.each([
      ['missing', undefined],
      ['empty array', []],
      ['non-array string', '500081'],
      ['numeric entries', [500081]],
      ['too short', ['50008']],
      ['too long', ['5000811']],
      ['alphabetic', ['50A081']],
      ['duplicates', ['500081', '500081']],
    ])('rejects invalid pincodes (%s)', async (_label, pincodes) => {
      const dto = plainToInstance(CreateServiceAreaDto, {
        name: 'Madhapur',
        city: 'Hyderabad',
        pincodes,
      });
      const errors = await validate(dto);
      expect(errors.some((e) => e.property === 'pincodes')).toBe(true);
    });
  });

  describe('Service Area name control chars & HTML/script markup (DEF-013, DEF-014, DEF-015)', () => {
    it.each([
      'Madhapur\nLine2',
      'Madhapur\r\nLine2',
      'Madhapur\tTab',
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
    ])('rejects unsafe area name %j', async (name) => {
      const createDto = plainToInstance(CreateServiceAreaDto, {
        name,
        city: 'Hyderabad',
        pincodes: ['500081'],
      });
      expect((await validate(createDto)).some((e) => e.property === 'name')).toBe(true);

      const updateDto = plainToInstance(UpdateServiceAreaDto, { name });
      expect((await validate(updateDto)).some((e) => e.property === 'name')).toBe(true);
    });
  });

  describe('Service Category code UPPER_SNAKE_CASE (DEF-017, DEF-018)', () => {
    it('accepts valid UPPER_SNAKE_CASE codes', async () => {
      for (const code of ['COOK', 'HOUSE_MAID', 'BABY_CARE_24H']) {
        const dto = plainToInstance(CreateServiceCategoryDto, { code, name: 'Valid Category' });
        expect(await validate(dto)).toHaveLength(0);
      }
    });

    it.each(['HOUSE__MAID', 'HOUSE_MAID_', '_HOUSE_MAID', 'house_maid', 'A'])(
      'rejects invalid category code %j',
      async (code) => {
        const dto = plainToInstance(CreateServiceCategoryDto, { code, name: 'Invalid Category' });
        expect((await validate(dto)).some((e) => e.property === 'code')).toBe(true);
      },
    );
  });

  describe('Notification Template HTML protection & channel error message (DEF-020, TC-TPL-014..018)', () => {
    it('rejects HTML/script tags in title and body while allowing placeholders', async () => {
      const safe = plainToInstance(CreateTemplateDto, {
        eventCode: 'BOOKING_CONFIRMED',
        channel: 'SMS',
        body: 'Your booking {{bookingId}} is confirmed.',
      });
      expect(await validate(safe)).toHaveLength(0);

      const badCreate = plainToInstance(CreateTemplateDto, {
        eventCode: 'BOOKING_CONFIRMED',
        channel: 'IN_APP',
        title: '<b>Alert</b>',
        body: '<script>alert(1)</script>',
      });
      const createErrors = await validate(badCreate);
      expect(createErrors.some((e) => e.property === 'title')).toBe(true);
      expect(createErrors.some((e) => e.property === 'body')).toBe(true);

      const badUpdate = plainToInstance(UpdateTemplateDto, { body: '<img src=x onerror=1>' });
      expect((await validate(badUpdate)).some((e) => e.property === 'body')).toBe(true);
    });

    it('returns a clear error listing all allowed channels', async () => {
      const dto = plainToInstance(CreateTemplateDto, {
        eventCode: 'BOOKING_CONFIRMED',
        channel: 'FAX',
        body: 'Hello',
      });
      const errors = await validate(dto);
      const channelError = errors.find((e) => e.property === 'channel');
      expect(channelError).toBeDefined();
      const msg = Object.values(channelError?.constraints ?? {}).join(' ');
      for (const ch of ['SMS', 'PUSH', 'IN_APP', 'EMAIL', 'WHATSAPP']) {
        expect(msg).toContain(ch);
      }
    });
  });
});
