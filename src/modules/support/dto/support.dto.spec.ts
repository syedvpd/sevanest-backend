import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateSupportCategoryDto } from './support.dto';

describe('UpdateSupportCategoryDto (DEF-002)', () => {
  it('converts string "false" to false and "true" to true', async () => {
    const disabled = plainToInstance(UpdateSupportCategoryDto, { isEnabled: 'false' });
    expect(await validate(disabled)).toHaveLength(0);
    expect(disabled.isEnabled).toBe(false);

    const enabled = plainToInstance(UpdateSupportCategoryDto, { isEnabled: 'true' });
    expect(await validate(enabled)).toHaveLength(0);
    expect(enabled.isEnabled).toBe(true);
  });

  it('preserves native booleans and rejects invalid strings', async () => {
    const nativeFalse = plainToInstance(UpdateSupportCategoryDto, { isEnabled: false });
    expect(await validate(nativeFalse)).toHaveLength(0);
    expect(nativeFalse.isEnabled).toBe(false);

    const invalid = plainToInstance(UpdateSupportCategoryDto, { isEnabled: 'yes' });
    expect((await validate(invalid)).length).toBeGreaterThan(0);
  });
});
