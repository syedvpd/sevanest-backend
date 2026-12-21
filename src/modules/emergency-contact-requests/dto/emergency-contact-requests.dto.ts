import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';
import { PageQueryDto } from '../../../common/pagination/pagination';
import { IsIndianMobile } from '../../../common/validation/indian-mobile';
import type { EmergencyContactUpdateRequestStatus } from '../../../generated/prisma/client';

const NAME = /^[\p{L}\s.'-]+$/u;
const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;
const trimOrNull = ({ value }: { value: unknown }): unknown =>
  value === null ? null : typeof value === 'string' ? value.trim() || null : value;

export const EMERGENCY_CONTACT_REQUEST_STATUSES: readonly EmergencyContactUpdateRequestStatus[] = [
  'SUBMITTED',
  'IN_REVIEW',
  'APPROVED',
  'REJECTED',
  'COMPLETED',
];

export const EMERGENCY_CONTACT_OVERRIDE_DECISIONS = ['APPROVE', 'REJECT'] as const;
export type EmergencyContactOverrideDecision =
  (typeof EMERGENCY_CONTACT_OVERRIDE_DECISIONS)[number];

export class CreateEmergencyContactUpdateRequestDto {
  @ApiProperty({ example: 'Sita Devi' })
  @Transform(trim)
  @IsString()
  @Length(1, 200)
  @Matches(NAME, { message: "name may contain letters, spaces and . ' - only" })
  name!: string;

  @ApiProperty({ example: '9876543210' })
  @IsIndianMobile()
  mobile!: string;

  @ApiPropertyOptional({ nullable: true, example: 'Mother', type: String })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Length(1, 60)
  relationship?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'Old number no longer active', type: String })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Length(1, 500)
  reason?: string | null;
}

export class AddEmergencyContactRequestRemarkDto {
  @ApiProperty({ example: 'Verified new contact over phone call.' })
  @Transform(trim)
  @IsString()
  @Length(1, 1000)
  remarks!: string;
}

export class ApproveEmergencyContactRequestDto {
  @ApiPropertyOptional({ nullable: true, example: 'Verified and approved.', type: String })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Length(1, 1000)
  remarks?: string | null;
}

export class RejectEmergencyContactRequestDto {
  @ApiProperty({ example: 'Contact mobile could not be verified.' })
  @Transform(trim)
  @IsString()
  @Length(3, 500)
  rejectionReason!: string;

  @ApiPropertyOptional({ nullable: true, example: 'Call unanswered twice.', type: String })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Length(1, 1000)
  remarks?: string | null;
}

export class OverrideEmergencyContactRequestDto {
  @ApiProperty({ enum: EMERGENCY_CONTACT_OVERRIDE_DECISIONS })
  @IsIn(EMERGENCY_CONTACT_OVERRIDE_DECISIONS)
  decision!: EmergencyContactOverrideDecision;

  @ApiProperty({ example: 'Escalated case verified manually by Super Admin.' })
  @Transform(trim)
  @IsString()
  @Length(5, 1000)
  justification!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Length(1, 1000)
  remarks?: string | null;
}

export class AdminEmergencyContactRequestQuery extends PageQueryDto {
  @ApiPropertyOptional({ enum: EMERGENCY_CONTACT_REQUEST_STATUSES })
  @IsOptional()
  @IsIn(EMERGENCY_CONTACT_REQUEST_STATUSES)
  status?: EmergencyContactUpdateRequestStatus;

  @ApiPropertyOptional({ description: 'Filter by escalated requests only.' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' || value === true
      ? true
      : value === 'false' || value === false
        ? false
        : value,
  )
  @IsBoolean()
  escalated?: boolean;

  @ApiPropertyOptional({ description: 'Filter by worker id.' })
  @IsOptional()
  @IsUUID()
  workerId?: string;

  @ApiPropertyOptional({
    description:
      'Search by request id, worker id, worker name, application reference, or contact name.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  search?: string;
}

export class EmergencyContactSnapshotView {
  @ApiProperty() name!: string;
  @ApiProperty() mobile!: string;
  @ApiProperty({ nullable: true, type: String }) relationship!: string | null;
}

export class EmergencyContactUpdateRequestEventView {
  @ApiProperty() id!: string;
  @ApiProperty() action!: string;
  @ApiProperty({ enum: EMERGENCY_CONTACT_REQUEST_STATUSES, nullable: true, type: String })
  fromStatus!: EmergencyContactUpdateRequestStatus | null;
  @ApiProperty({ enum: EMERGENCY_CONTACT_REQUEST_STATUSES })
  toStatus!: EmergencyContactUpdateRequestStatus;
  @ApiProperty() actorUserId!: string;
  @ApiProperty({ nullable: true, type: String }) actorRole!: string | null;
  @ApiProperty({ nullable: true, type: String }) remarks!: string | null;
  @ApiProperty() createdAt!: Date;
}

export class EmergencyContactUpdateRequestView {
  @ApiProperty() id!: string;
  @ApiProperty() workerId!: string;
  @ApiProperty({ type: EmergencyContactSnapshotView })
  requestedContact!: EmergencyContactSnapshotView;
  @ApiProperty({ nullable: true, type: String }) reason!: string | null;
  @ApiProperty({ enum: EMERGENCY_CONTACT_REQUEST_STATUSES })
  status!: EmergencyContactUpdateRequestStatus;
  @ApiProperty({ nullable: true, type: String }) remarks!: string | null;
  @ApiProperty({ nullable: true, type: String }) rejectionReason!: string | null;
  @ApiProperty() isEscalated!: boolean;
  @ApiProperty({ nullable: true, type: Date }) decidedAt!: Date | null;
  @ApiProperty({ nullable: true, type: Date }) completedAt!: Date | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class AdminEmergencyContactUpdateRequestSummary extends EmergencyContactUpdateRequestView {
  @ApiProperty() workerName!: string;
  @ApiProperty({ nullable: true, type: String }) applicationReference!: string | null;
  @ApiProperty({ nullable: true, type: String }) reviewerUserId!: string | null;
  @ApiProperty({ nullable: true, type: Date }) reviewStartedAt!: Date | null;
  @ApiProperty({ nullable: true, type: String }) decisionByUserId!: string | null;
  @ApiProperty({ nullable: true, type: String }) overriddenByUserId!: string | null;
  @ApiProperty({ nullable: true, type: String }) overrideReason!: string | null;
  @ApiProperty({ nullable: true, type: Date }) overriddenAt!: Date | null;
  @ApiProperty({ nullable: true, type: Date }) escalatedAt!: Date | null;
  @ApiProperty({ nullable: true, type: String }) escalatedReason!: string | null;
}

export class AdminEmergencyContactUpdateRequestDetail extends AdminEmergencyContactUpdateRequestSummary {
  @ApiProperty({ nullable: true, type: EmergencyContactSnapshotView })
  currentContact!: EmergencyContactSnapshotView | null;
  @ApiProperty({ type: [EmergencyContactUpdateRequestEventView] })
  history!: EmergencyContactUpdateRequestEventView[];
}
