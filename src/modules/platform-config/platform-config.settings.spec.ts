import { SETTING_DEFINITIONS } from './platform-config.settings';

describe('platform-config supportPhone setting (OBS-001)', () => {
  it('aligns maxLength with the PHONE regex maximum length (26 chars)', () => {
    const def = SETTING_DEFINITIONS.find((d) => d.key === 'supportPhone');
    expect(def).toBeDefined();
    expect(def?.maxLength).toBe(26);
    expect(def?.pattern?.regex.test('+9' + '1'.repeat(24))).toBe(true);
    expect(def?.pattern?.regex.test('+9' + '1'.repeat(25))).toBe(false);
  });
});
