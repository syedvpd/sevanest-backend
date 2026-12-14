import { HttpStatus, ValidationError, ValidationPipe } from '@nestjs/common';
import { ApiErrorDetail, ErrorCode } from '../errors/error-codes';
import { DomainException } from '../errors/domain.exception';

function flatten(errors: ValidationError[], parent = ''): ApiErrorDetail[] {
  return errors.flatMap((error) => {
    const field = parent ? `${parent}.${error.property}` : error.property;
    const own: ApiErrorDetail[] = error.constraints
      ? [{ field, messages: Object.values(error.constraints) }]
      : [];
    return [...own, ...flatten(error.children ?? [], field)];
  });
}

function findNulField(value: unknown, path = ''): string | null {
  if (typeof value === 'string') {
    return value.includes('\0') ? path || 'body' : null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findNulField(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      const nextPath = path ? `${path}.${key}` : key;
      const hit = findNulField(entry, nextPath);
      if (hit) return hit;
    }
  }
  return null;
}

class SafeValidationPipe extends ValidationPipe {
  override async transform(
    value: unknown,
    metadata: Parameters<ValidationPipe['transform']>[1],
  ): Promise<unknown> {
    const nulField = findNulField(value);
    if (nulField) {
      throw new DomainException(
        ErrorCode.VALIDATION_FAILED,
        'Request validation failed',
        HttpStatus.BAD_REQUEST,
        [{ field: nulField, messages: ['must not contain NUL characters'] }],
      );
    }
    return (await super.transform(value, metadata)) as unknown;
  }
}

/**
 * Global DTO validation (BEA p2): unknown fields are stripped, payloads are transformed to DTO types, and failures
 * become the standard VALIDATION_FAILED envelope with per-field messages. Submitted values are never echoed back.
 */
export function createValidationPipe(): ValidationPipe {
  return new SafeValidationPipe({
    whitelist: true,
    transform: true,
    forbidUnknownValues: true,
    validationError: { target: false, value: false },
    exceptionFactory: (errors: ValidationError[]) =>
      new DomainException(
        ErrorCode.VALIDATION_FAILED,
        'Request validation failed',
        HttpStatus.BAD_REQUEST,
        flatten(errors),
      ),
  });
}
