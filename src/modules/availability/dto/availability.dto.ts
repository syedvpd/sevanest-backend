import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ENGAGEMENTS, type Engagement } from '../../../common/validation/engagements';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
  Max,
  Min,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  ValidateNested,
} from 'class-validator';
import { PageQueryDto } from '../../../common/pagination/pagination';
import { TIME_OF_DAY } from '../domain/time-windows';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;
const toBoolean = ({ value }: { value: unknown }): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

// The shared vocabulary (one list for categories, availability, search and booking).
const ENGAGEMENT = ENGAGEMENTS;

export const DAYS_OF_WEEK = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
export type DayOfWeek = (typeof DAYS_OF_WEEK)[number];

const DAY_ALIASES: Readonly<Record<string, DayOfWeek>> = {
  MON: 'MON',
  MONDAY: 'MON',
  TUE: 'TUE',
  TUES: 'TUE',
  TUESDAY: 'TUE',
  WED: 'WED',
  WEDNESDAY: 'WED',
  THU: 'THU',
  THUR: 'THU',
  THURS: 'THU',
  THURSDAY: 'THU',
  FRI: 'FRI',
  FRIDAY: 'FRI',
  SAT: 'SAT',
  SATURDAY: 'SAT',
  SUN: 'SUN',
  SUNDAY: 'SUN',
};

export function normalizeAvailableDays({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null) return undefined;
  const raw: unknown[] = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : [value];
  const normalized = raw
    .map((item): unknown => {
      if (typeof item !== 'string') return item;
      const upper = item.trim().toUpperCase();
      if (!upper) return '';
      return DAY_ALIASES[upper] ?? upper;
    })
    .filter((item) => item !== '');
  return Array.from(new Set(normalized));
}

export const SHIFT_PREFERENCES = ['MORNING', 'AFTERNOON', 'EVENING', 'NIGHT', 'FLEXIBLE'] as const;
export type ShiftPreference = (typeof SHIFT_PREFERENCES)[number];

export const CHARGE_PERIODS = ['HOURLY', 'DAILY', 'SHIFT', 'MONTHLY', 'ONE_TIME'] as const;
export type ChargePeriod = (typeof CHARGE_PERIODS)[number];

/** Sizes below are TECHNICAL bounds (the specs set no limits), not product rules. */
export class TimeWindowDto {
  @ApiProperty({ example: '09:00', description: '24-hour HH:mm, local time (India).' })
  @IsString()
  @Matches(TIME_OF_DAY, { message: 'start must be a time such as "09:00"' })
  start!: string;

  @ApiProperty({ example: '13:00', description: 'After start; "24:00" means midnight.' })
  @IsString()
  @Matches(TIME_OF_DAY, { message: 'end must be a time such as "13:00" (or "24:00")' })
  end!: string;
}

/**
 * Step 6 of onboarding (areas, timings, preference). Every part is optional; a part that is sent REPLACES the stored
 * one. Overlapping or inverted windows are rejected.
 */
export class UpdateAvailabilityDto {
  @ApiPropertyOptional({
    enum: ENGAGEMENT,
    description: 'Full-time, part-time or live-in preference (FR-WP-006).',
  })
  @IsOptional()
  @IsIn(ENGAGEMENT)
  engagementPreference?: (typeof ENGAGEMENT)[number];

  @ApiPropertyOptional({
    type: [String],
    description: 'Preferred work locations: ids of enabled service areas.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  areaIds?: string[];

  @ApiPropertyOptional({
    type: [TimeWindowDto],
    description:
      'Daily available timings, applied every day. No weekdays are defined by the specifications.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(24)
  @ValidateNested({ each: true })
  @Type(() => TimeWindowDto)
  timeWindows?: TimeWindowDto[];

  @ApiPropertyOptional({
    enum: ENGAGEMENT,
    isArray: true,
    description: 'Multiple selected work arrangements (BUG-IOS-WA-008). Replaces the selected set.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ENGAGEMENT.length)
  @ArrayUnique()
  @IsIn(ENGAGEMENT, { each: true })
  engagementPreferences?: (typeof ENGAGEMENT)[number][];

  @ApiPropertyOptional({
    type: () => [WorkArrangementDto],
    description:
      'Arrangement-specific pay, days, shift and time windows (BUG-IOS-WA-009). Upserts each named arrangement without overwriting others.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ENGAGEMENT.length)
  @ValidateNested({ each: true })
  @Type(() => WorkArrangementDto)
  arrangements?: WorkArrangementDto[];

  @ApiPropertyOptional({
    type: () => [RoleAvailabilityDto],
    description:
      'Role-specific custom availability time windows (BUG-IOS-WA-031). Updates each named role without overwriting other roles.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => RoleAvailabilityDto)
  roleAvailabilities?: RoleAvailabilityDto[];

  @ApiPropertyOptional({
    type: () => [CategoryPreferenceDto],
    description:
      'Category-specific engagement preferences (BUG-46). Updates each named category without overwriting other categories.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CategoryPreferenceDto)
  categoryPreferences?: CategoryPreferenceDto[];

  @ApiPropertyOptional({
    isArray: true,
    type: String,
    example: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
    description:
      'Top-level available working days applied to the active arrangement(s) when arrangements[] is not sent. Case-insensitive; accepts abbreviations, full day names, or comma-separated values.',
  })
  @IsOptional()
  @Transform(normalizeAvailableDays)
  @IsArray()
  @IsString({ each: true })
  availableDays?: string[];

  @ApiPropertyOptional({
    nullable: true,
    enum: CHARGE_PERIODS,
    type: String,
    description:
      'Top-level pay basis/period applied to the active arrangement(s) when arrangements[] is not sent.',
  })
  @IsOptional()
  @IsIn(CHARGE_PERIODS)
  chargePeriod?: ChargePeriod | null;
}

export class WorkArrangementDto {
  @ApiProperty({ enum: ENGAGEMENT })
  @IsIn(ENGAGEMENT)
  engagementPreference!: (typeof ENGAGEMENT)[number];

  @ApiPropertyOptional({
    nullable: true,
    type: Number,
    description: 'Expected pay in rupees for this arrangement.',
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(9999999999)
  expectedSalary?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    enum: CHARGE_PERIODS,
    type: String,
    description: 'Persistent pay basis/period for expectedSalary (e.g. MONTHLY, DAILY, HOURLY).',
  })
  @IsOptional()
  @IsIn(CHARGE_PERIODS)
  chargePeriod?: ChargePeriod | null;

  @ApiPropertyOptional({
    isArray: true,
    type: String,
    example: ['MON', 'TUE', 'WED', 'THU', 'FRI'],
    description:
      'Applicable days (not required for LIVE_IN). Case-insensitive; accepts abbreviations, full day names, or comma-separated values.',
  })
  @IsOptional()
  @Transform(normalizeAvailableDays)
  @IsArray()
  @IsString({ each: true })
  availableDays?: string[];

  @ApiPropertyOptional({
    nullable: true,
    enum: SHIFT_PREFERENCES,
    type: String,
    description: 'Preferred shift (not required for LIVE_IN).',
  })
  @IsOptional()
  @IsIn(SHIFT_PREFERENCES)
  shiftPreference?: ShiftPreference | null;

  @ApiPropertyOptional({
    type: [TimeWindowDto],
    description: 'Time windows specific to this arrangement.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(24)
  @ValidateNested({ each: true })
  @Type(() => TimeWindowDto)
  timeWindows?: TimeWindowDto[];
}

export class RoleAvailabilityDto {
  @ApiProperty({ description: 'Selected service category ID (must belong to the worker).' })
  @IsUUID()
  categoryId!: string;

  @ApiProperty({ type: [TimeWindowDto], description: 'Custom time windows for this working role.' })
  @IsArray()
  @ArrayMaxSize(24)
  @ValidateNested({ each: true })
  @Type(() => TimeWindowDto)
  timeWindows!: TimeWindowDto[];
}

export class CategoryPreferenceDto {
  @ApiProperty({ description: 'Selected service category ID (must belong to the worker).' })
  @IsUUID()
  categoryId!: string;

  @ApiProperty({
    enum: ENGAGEMENT,
    isArray: true,
    description: 'Engagement preferences offered by the worker for this service category.',
  })
  @IsArray()
  @ArrayMaxSize(ENGAGEMENT.length)
  @ArrayUnique()
  @IsIn(ENGAGEMENT, { each: true })
  engagementPreferences!: Engagement[];
}

const PINCODE = /^\d{6}$/;
// eslint-disable-next-line no-control-regex
const NO_CONTROL_CHARS = /^[^\x00-\x1f\x7f]*$/;
const NO_HTML_MARKUP = /^(?!.*<\s*\/?\s*[a-zA-Z!/?])[\s\S]*$/;

export class CreateServiceAreaDto {
  @ApiProperty({ example: 'Madhapur' })
  @Transform(trim)
  @IsString()
  @Length(2, 100)
  @Matches(NO_CONTROL_CHARS, {
    message: 'name must not contain control characters, tabs, or line breaks',
  })
  @Matches(NO_HTML_MARKUP, {
    message: 'name must not contain HTML or script markup',
  })
  name!: string;

  @ApiProperty({ example: 'Hyderabad' })
  @Transform(trim)
  @IsString()
  @Length(2, 100)
  @Matches(NO_CONTROL_CHARS, {
    message: 'city must not contain control characters, tabs, or line breaks',
  })
  @Matches(NO_HTML_MARKUP, {
    message: 'city must not contain HTML or script markup',
  })
  city!: string;

  @ApiProperty({
    type: [String],
    example: ['500081', '500084'],
    description: 'Non-empty array of valid 6-digit Indian PIN code strings.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(PINCODE, { each: true, message: 'each pincode must be a valid 6-digit string' })
  pincodes!: string[];

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Map centre of the area (set with the longitude and radius, or clear all three with null).',
    type: Number,
  })
  @IsOptional()
  @IsLatitude()
  centerLatitude?: number | null;

  @ApiPropertyOptional({ nullable: true, type: Number })
  @IsOptional()
  @IsLongitude()
  centerLongitude?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    minimum: 100,
    maximum: 100000,
    description: 'Radius in metres around the centre.',
    type: Number,
  })
  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(100000)
  radiusMeters?: number | null;
}

export class UpdateServiceAreaDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 100)
  @Matches(NO_CONTROL_CHARS, {
    message: 'name must not contain control characters, tabs, or line breaks',
  })
  @Matches(NO_HTML_MARKUP, {
    message: 'name must not contain HTML or script markup',
  })
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 100)
  @Matches(NO_CONTROL_CHARS, {
    message: 'city must not contain control characters, tabs, or line breaks',
  })
  @Matches(NO_HTML_MARKUP, {
    message: 'city must not contain HTML or script markup',
  })
  city?: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['500081'],
    description: 'Non-empty array of valid 6-digit Indian PIN code strings.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(PINCODE, { each: true, message: 'each pincode must be a valid 6-digit string' })
  pincodes?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Map centre of the area (set with the longitude and radius, or clear all three with null).',
    type: Number,
  })
  @IsOptional()
  @IsLatitude()
  centerLatitude?: number | null;

  @ApiPropertyOptional({ nullable: true, type: Number })
  @IsOptional()
  @IsLongitude()
  centerLongitude?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    minimum: 100,
    maximum: 100000,
    description: 'Radius in metres around the centre.',
    type: Number,
  })
  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(100000)
  radiusMeters?: number | null;
}

export class ServiceAreaListQuery extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Only areas of this city (case-insensitive).' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 100)
  city?: string;
}

export class ResolveAreaQuery {
  @ApiPropertyOptional({ description: 'Position from the device. Needs longitude too.' })
  @IsOptional()
  @Type(() => Number)
  @IsLatitude()
  latitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsLongitude()
  longitude?: number;

  @ApiPropertyOptional({
    description:
      'Area name as returned by a geocoder (case-insensitive exact match). Used when no position is given or no area covers it.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 100)
  name?: string;

  @ApiPropertyOptional({ description: 'Narrow a name match to one city.' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 100)
  city?: string;
}

export class AdminServiceAreaListQuery extends ServiceAreaListQuery {
  @ApiPropertyOptional({ description: 'Filter by enabled state.' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isEnabled?: boolean;
}

// --- responses -------------------------------------------------------------------------------------------------

export class ServiceAreaResponse {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() city!: string;
  @ApiProperty({ type: [String], example: ['500081'] }) pincodes!: string[];
}

export class AdminServiceAreaResponse extends ServiceAreaResponse {
  @ApiProperty() isEnabled!: boolean;
  @ApiProperty({
    description: 'Distinct verified, signed-off, activated workers who prefer this area.',
  })
  verifiedActiveWorkerCount!: number;
  @ApiProperty({
    description:
      'Alias of verifiedActiveWorkerCount: distinct active verified workers in this area.',
  })
  activeWorkersCount!: number;
  @ApiProperty({ nullable: true, type: Number }) centerLatitude!: number | null;
  @ApiProperty({ nullable: true, type: Number }) centerLongitude!: number | null;
  @ApiProperty({ nullable: true, type: Number }) radiusMeters!: number | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class WorkerAreaRef extends ServiceAreaResponse {
  @ApiProperty({ description: 'False when an admin disabled the area after the worker chose it.' })
  isEnabled!: boolean;
}

export class TimeWindowResponse extends TimeWindowDto {}

export class WorkArrangementView {
  @ApiProperty({ enum: ENGAGEMENT }) engagementPreference!: string;
  @ApiProperty({ nullable: true, type: Number }) expectedSalary!: number | null;
  @ApiProperty({ nullable: true, enum: CHARGE_PERIODS, type: String })
  chargePeriod!: string | null;
  @ApiProperty({ enum: DAYS_OF_WEEK, isArray: true }) availableDays!: string[];
  @ApiProperty({ nullable: true, enum: SHIFT_PREFERENCES, type: String })
  shiftPreference!: string | null;
  @ApiProperty({ type: [TimeWindowResponse] }) timeWindows!: TimeWindowResponse[];
}

export class RoleAvailabilityView {
  @ApiProperty() categoryId!: string;
  @ApiProperty({ type: [TimeWindowResponse] }) timeWindows!: TimeWindowResponse[];
}

export class CategoryPreferenceView {
  @ApiProperty() categoryId!: string;
  @ApiProperty({ enum: ENGAGEMENT, isArray: true }) engagementPreferences!: string[];
}

export class WorkerAvailabilityResponse {
  @ApiProperty({ enum: ENGAGEMENT, nullable: true }) engagementPreference!: string | null;
  @ApiProperty({ enum: ENGAGEMENT, isArray: true }) engagementPreferences!: string[];
  @ApiProperty({ type: [CategoryPreferenceView] }) categoryPreferences!: CategoryPreferenceView[];
  @ApiProperty({ type: [WorkArrangementView] }) arrangements!: WorkArrangementView[];
  @ApiProperty({ type: [WorkerAreaRef] }) areas!: WorkerAreaRef[];
  @ApiProperty({ type: [TimeWindowResponse], description: 'Sorted by start.' })
  timeWindows!: TimeWindowResponse[];
  @ApiProperty({ type: [RoleAvailabilityView] }) roleAvailabilities!: RoleAvailabilityView[];
  @ApiPropertyOptional({ enum: DAYS_OF_WEEK, isArray: true }) availableDays?: string[];
  @ApiPropertyOptional({ nullable: true, enum: CHARGE_PERIODS, type: String })
  chargePeriod?: string | null;
}
