import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser, Permissions, Roles } from '../../common/decorators/auth.decorators';
import type { AuthenticatedUser } from '../../common/decorators/auth.decorators';
import { RequireUserType } from '../../common/decorators/user-type.decorator';
import { PageQueryDto, type Page } from '../../common/pagination/pagination';
import { ApiModelResponse, ApiPageResponse } from '../../common/swagger/api-responses';
import { AdminRoleCode, PermissionCode } from '../users/rbac.constants';
import { UsersService } from '../users/users.service';
import {
  AddEmergencyContactRequestRemarkDto,
  AdminEmergencyContactRequestQuery,
  AdminEmergencyContactUpdateRequestDetail,
  AdminEmergencyContactUpdateRequestSummary,
  ApproveEmergencyContactRequestDto,
  CreateEmergencyContactUpdateRequestDto,
  EmergencyContactUpdateRequestView,
  OverrideEmergencyContactRequestDto,
  RejectEmergencyContactRequestDto,
} from './dto/emergency-contact-requests.dto';
import { EmergencyContactRequestsService } from './emergency-contact-requests.service';

@ApiTags('Worker Emergency Contact Requests')
@ApiBearerAuth()
@RequireUserType('WORKER')
@Controller('workers/me/emergency-contact-requests')
export class WorkerEmergencyContactRequestsController {
  constructor(private readonly service: EmergencyContactRequestsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiModelResponse(EmergencyContactUpdateRequestView, { status: HttpStatus.CREATED })
  @ApiOperation({
    summary: 'Submit a worker emergency contact update request',
    description:
      'Allows a worker to submit a new emergency contact update request. Rejects duplicate open requests with 409.',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateEmergencyContactUpdateRequestDto,
  ): Promise<EmergencyContactUpdateRequestView> {
    return this.service.createForWorker(user.userId, dto);
  }

  @Get()
  @ApiPageResponse(EmergencyContactUpdateRequestView)
  @ApiOperation({
    summary: 'List the signed-in worker’s emergency contact update requests',
  })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PageQueryDto,
  ): Promise<Page<EmergencyContactUpdateRequestView>> {
    return this.service.listForWorker(user.userId, query);
  }
}

@ApiTags('Admin Emergency Contact Requests')
@ApiBearerAuth()
@RequireUserType('ADMIN')
@Controller('admin/emergency-contact-requests')
export class AdminEmergencyContactRequestsController {
  constructor(
    private readonly service: EmergencyContactRequestsService,
    private readonly users: UsersService,
  ) {}

  @Get()
  @ApiPageResponse(AdminEmergencyContactUpdateRequestSummary)
  @Permissions(PermissionCode.WORKER_EMERGENCY_CONTACT_UPDATE)
  @ApiOperation({
    summary: 'List, search, and filter worker emergency contact update requests',
  })
  list(
    @Query() query: AdminEmergencyContactRequestQuery,
  ): Promise<Page<AdminEmergencyContactUpdateRequestSummary>> {
    return this.service.listAdmin(query);
  }

  @Get(':requestId')
  @ApiModelResponse(AdminEmergencyContactUpdateRequestDetail)
  @Permissions(PermissionCode.WORKER_EMERGENCY_CONTACT_UPDATE)
  @ApiOperation({
    summary: 'Get an emergency contact update request with full processing history',
  })
  get(
    @Param('requestId', ParseUUIDPipe) requestId: string,
  ): Promise<AdminEmergencyContactUpdateRequestDetail> {
    return this.service.getAdmin(requestId);
  }

  @Post(':requestId/start-review')
  @HttpCode(HttpStatus.OK)
  @ApiModelResponse(AdminEmergencyContactUpdateRequestDetail)
  @Permissions(PermissionCode.WORKER_EMERGENCY_CONTACT_UPDATE)
  @ApiOperation({
    summary: 'Start reviewing an emergency contact update request (SUBMITTED -> IN_REVIEW)',
  })
  async startReview(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @CurrentUser() admin: AuthenticatedUser,
  ): Promise<AdminEmergencyContactUpdateRequestDetail> {
    const access = await this.users.getAccess(admin.userId);
    return this.service.startReview(requestId, { userId: admin.userId, roles: access.roles });
  }

  @Post(':requestId/remarks')
  @HttpCode(HttpStatus.OK)
  @ApiModelResponse(AdminEmergencyContactUpdateRequestDetail)
  @Permissions(PermissionCode.WORKER_EMERGENCY_CONTACT_UPDATE)
  @ApiOperation({
    summary: 'Add review remarks to an open emergency contact update request',
  })
  async addRemarks(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() dto: AddEmergencyContactRequestRemarkDto,
    @CurrentUser() admin: AuthenticatedUser,
  ): Promise<AdminEmergencyContactUpdateRequestDetail> {
    const access = await this.users.getAccess(admin.userId);
    return this.service.addRemarks(requestId, dto, { userId: admin.userId, roles: access.roles });
  }

  @Post(':requestId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiModelResponse(AdminEmergencyContactUpdateRequestDetail)
  @Permissions(PermissionCode.WORKER_EMERGENCY_CONTACT_UPDATE)
  @ApiOperation({
    summary: 'Approve an emergency contact update request and update the worker profile',
  })
  async approve(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() dto: ApproveEmergencyContactRequestDto,
    @CurrentUser() admin: AuthenticatedUser,
  ): Promise<AdminEmergencyContactUpdateRequestDetail> {
    const access = await this.users.getAccess(admin.userId);
    return this.service.approve(requestId, dto, { userId: admin.userId, roles: access.roles });
  }

  @Post(':requestId/reject')
  @HttpCode(HttpStatus.OK)
  @ApiModelResponse(AdminEmergencyContactUpdateRequestDetail)
  @Permissions(PermissionCode.WORKER_EMERGENCY_CONTACT_UPDATE)
  @ApiOperation({
    summary: 'Reject an emergency contact update request with a mandatory reason',
  })
  async reject(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() dto: RejectEmergencyContactRequestDto,
    @CurrentUser() admin: AuthenticatedUser,
  ): Promise<AdminEmergencyContactUpdateRequestDetail> {
    const access = await this.users.getAccess(admin.userId);
    return this.service.reject(requestId, dto, { userId: admin.userId, roles: access.roles });
  }

  @Post(':requestId/override')
  @HttpCode(HttpStatus.OK)
  @ApiModelResponse(AdminEmergencyContactUpdateRequestDetail)
  @Roles(AdminRoleCode.SUPER_ADMIN)
  @Permissions(PermissionCode.WORKER_EMERGENCY_CONTACT_OVERRIDE)
  @ApiOperation({
    summary: 'Super Admin override to approve or reject a request with mandatory justification',
  })
  async override(
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @Body() dto: OverrideEmergencyContactRequestDto,
    @CurrentUser() admin: AuthenticatedUser,
  ): Promise<AdminEmergencyContactUpdateRequestDetail> {
    const access = await this.users.getAccess(admin.userId);
    return this.service.override(requestId, dto, { userId: admin.userId, roles: access.roles });
  }
}
