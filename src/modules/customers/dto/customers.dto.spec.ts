import { ArgumentMetadata } from '@nestjs/common';
import { DomainException } from '../../../common/errors/domain.exception';
import { createValidationPipe } from '../../../common/pipes/validation.pipe';
import { assertCoordinatePair } from '../domain/customer.rules';
import { CreateAddressDto, UpdateAddressDto } from './customers.dto';

const createMeta: ArgumentMetadata = { type: 'body', metatype: CreateAddressDto };
const updateMeta: ArgumentMetadata = { type: 'body', metatype: UpdateAddressDto };

describe('CreateAddressDto validation', () => {
  const pipe = createValidationPipe();

  const baseBody = {
    line: '1',
    line2: 'Road',
    area: 'C Camp',
    city: 'Kurnool',
    pincode: '518003',
    label: null,
    state: null,
    isDefault: true,
  };

  it('accepts an address for any city when latitude and longitude are omitted', async () => {
    const dto = (await pipe.transform({ ...baseBody }, createMeta)) as CreateAddressDto;
    expect(dto).toBeInstanceOf(CreateAddressDto);
    expect(dto.city).toBe('Kurnool');
    expect(dto.pincode).toBe('518003');
    expect(dto.latitude).toBeUndefined();
    expect(dto.longitude).toBeUndefined();
    expect(() => assertCoordinatePair(dto.latitude, dto.longitude)).not.toThrow();
  });

  it('accepts latitude and longitude with up to 6 decimal places', async () => {
    const dto = (await pipe.transform(
      { ...baseBody, latitude: 15.828125, longitude: 78.037279 },
      createMeta,
    )) as CreateAddressDto;
    expect(dto.latitude).toBe(15.828125);
    expect(dto.longitude).toBe(78.037279);
    expect(() => assertCoordinatePair(dto.latitude, dto.longitude)).not.toThrow();
  });

  it('rounds latitude and longitude with more than 6 decimal places to 6 decimals', async () => {
    const dto = (await pipe.transform(
      { ...baseBody, latitude: 15.828125789, longitude: 78.037279123 },
      createMeta,
    )) as CreateAddressDto;
    expect(dto.latitude).toBe(15.828126);
    expect(dto.longitude).toBe(78.037279);
  });

  it('accepts both latitude and longitude set to null', async () => {
    const dto = (await pipe.transform(
      { ...baseBody, latitude: null, longitude: null },
      createMeta,
    )) as CreateAddressDto;
    expect(dto.latitude).toBeNull();
    expect(dto.longitude).toBeNull();
    expect(() => assertCoordinatePair(dto.latitude, dto.longitude)).not.toThrow();
  });

  it('rejects out-of-range or non-finite coordinates', async () => {
    await expect(
      pipe.transform({ ...baseBody, latitude: 91, longitude: 78.037279 }, createMeta),
    ).rejects.toBeInstanceOf(DomainException);
    await expect(
      pipe.transform({ ...baseBody, latitude: 15.828125, longitude: Number.NaN }, createMeta),
    ).rejects.toBeInstanceOf(DomainException);
  });

  it('rounds >6 decimal coordinates on UpdateAddressDto as well', async () => {
    const dto = (await pipe.transform(
      { latitude: 15.828125789, longitude: 78.037279123 },
      updateMeta,
    )) as UpdateAddressDto;
    expect(dto.latitude).toBe(15.828126);
    expect(dto.longitude).toBe(78.037279);
  });
});
