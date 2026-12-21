import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateAvailabilityDto, WorkArrangementDto } from './availability.dto';

describe('availability.dto availableDays normalization', () => {
  it('accepts lowercase, mixed-case, full names, duplicates, and comma-separated values on UpdateAvailabilityDto', async () => {
    const cases: Array<{ input: unknown; expected: string[] }> = [
      { input: ['mon', 'tue', 'wed'], expected: ['MON', 'TUE', 'WED'] },
      { input: ['Monday', 'Tues', 'sunday'], expected: ['MON', 'TUE', 'SUN'] },
      { input: 'mon, wed, fri', expected: ['MON', 'WED', 'FRI'] },
      { input: ['mon', 'MON', 'Monday'], expected: ['MON'] },
      { input: ['weekdays', 'weekends'], expected: ['WEEKDAYS', 'WEEKENDS'] },
    ];

    for (const { input, expected } of cases) {
      const dto = plainToInstance(UpdateAvailabilityDto, { availableDays: input });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
      expect(dto.availableDays).toEqual(expected);
    }
  });

  it('accepts lowercase and full day names on WorkArrangementDto', async () => {
    const dto = plainToInstance(WorkArrangementDto, {
      engagementPreference: 'PART_TIME',
      availableDays: ['monday', 'thu', 'SAT'],
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.availableDays).toEqual(['MON', 'THU', 'SAT']);
  });
});
