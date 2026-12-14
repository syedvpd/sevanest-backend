import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/auth.decorators';
import type { AuthenticatedUser } from '../../common/decorators/auth.decorators';
import { RequireUserType } from '../../common/decorators/user-type.decorator';
import type { Page } from '../../common/pagination/pagination';
import { ApiModelResponse } from '../../common/swagger/api-responses';
import { PageQueryDto } from '../../common/pagination/pagination';
import {
  ReviewSummaryView,
  SearchWorkersQuery,
  SlotsQuery,
  WorkerCard,
  WorkerReviewView,
  WorkerSlotsSummaryView,
  WorkerSlotsView,
} from './dto/search.dto';
import { SearchService } from './search.service';

/** Worker discovery for customers (FRD FM-03). Read-only. */
@ApiTags('Search')
@ApiBearerAuth()
@ApiExtraModels(WorkerCard, WorkerReviewView, ReviewSummaryView)
@RequireUserType('CUSTOMER')
@Controller({ path: 'search/workers', version: '1' })
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get()
  @ApiOkResponse({
    schema: {
      properties: {
        data: { type: 'array', items: { $ref: getSchemaPath(WorkerCard) } },
        meta: {
          type: 'object',
          properties: {
            page: { type: 'number' },
            limit: { type: 'number' },
            total: { type: 'number' },
          },
        },
        canRequestAdminMatching: {
          type: 'boolean',
          description:
            'True when no worker matches: offer the customer to ask staff to find one with POST /bookings WITHOUT workerId (it creates a NEW_REQUEST and alerts staff).',
        },
      },
    },
  })
  @ApiOperation({
    summary: 'Find verified workers by category, location and availability (paginated)',
    description:
      'Returns worker cards only: no name, contact details, address, salary or documents. A worker is listed only when active, profile submitted and fully verified. 422 CATEGORY_NOT_AVAILABLE / AREA_NOT_AVAILABLE for a category or area that is unknown or disabled. Order is a stable sort on experience, not a relevance ranking.',
  })
  find(
    @Query() query: SearchWorkersQuery,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<Page<WorkerCard> & { canRequestAdminMatching: boolean }> {
    return this.search.searchForCustomer(query, user.userId);
  }

  @Get('count')
  @ApiOkResponse({ schema: { type: 'object', properties: { total: { type: 'number' } } } })
  @ApiOperation({
    summary: 'How many workers match the filters (for "Show N workers")',
    description:
      'Takes the same query as GET /search/workers (page, limit and sort are accepted and ignored) and returns { total } using the same eligibility and filters, so it equals meta.total of the search.',
  })
  count(
    @Query() query: SearchWorkersQuery,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ total: number }> {
    return this.search.countForCustomer(query, user.userId);
  }

  @Get(':workerId/ratings')
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['data', 'meta', 'summary'],
      properties: {
        data: { type: 'array', items: { $ref: getSchemaPath(WorkerReviewView) } },
        meta: {
          type: 'object',
          properties: {
            page: { type: 'number' },
            limit: { type: 'number' },
            total: { type: 'number' },
          },
        },
        summary: { $ref: getSchemaPath(ReviewSummaryView) },
      },
    },
  })
  @ApiOperation({
    summary: "A worker's reviews (paginated, newest first)",
    description:
      'Score, comment, createdAt and the reviewer first name only. Reviews hidden by moderation are not listed. 404 WORKER_NOT_FOUND exactly as for the profile (unknown or not visible to customers). `meta.total` is the number of visible reviews. `summary` ({ average, count, distribution }) is returned on every page. Paging: `?page=N&limit=M` (page starts at 1); the next page exists while `page * limit < meta.total`, and the list has ended when that is false or `data` is empty.',
  })
  reviews(
    @Param('workerId', ParseUUIDPipe) workerId: string,
    @Query() query: PageQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<Page<WorkerReviewView> & { summary: ReviewSummaryView }> {
    return this.search.listReviews(workerId, query, user.userId);
  }

  @Get(':workerId/slots/summary')
  @ApiModelResponse(WorkerSlotsSummaryView)
  @ApiOperation({
    summary: '14-day summary of free interview/trial slot counts per day',
    description:
      'Returns availableCount and hasSlots for each of the next 14 days (today included) so calendar pickers can mark empty days in one call.',
  })
  slotsSummary(
    @Param('workerId', ParseUUIDPipe) workerId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WorkerSlotsSummaryView> {
    return this.search.listSlotsSummary(workerId, user.userId);
  }

  @Get(':workerId/slots')
  @ApiModelResponse(WorkerSlotsView)
  @ApiOperation({
    summary: 'Free interview or trial start times of a worker on one date',
    description:
      'One-hour slots inside the worker availability windows, minus held bookings and confirmed interviews, within the next 14 days (today included; same-day starts only have to be in the future per D-106). 404 WORKER_NOT_FOUND exactly as for the profile; 400 for a date outside the horizon.',
  })
  slots(
    @Param('workerId', ParseUUIDPipe) workerId: string,
    @Query() query: SlotsQuery,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WorkerSlotsView> {
    return this.search.listSlots(workerId, query, user.userId);
  }

  @Get(':workerId')
  @ApiOkResponse({ type: WorkerCard })
  @ApiOperation({
    summary: 'The customer-safe profile of one worker',
    description:
      'Same allow-list as a card: no name, contact, address, salary, documents or account id. 404 WORKER_NOT_FOUND for an unknown id AND for a worker who is not currently visible (not submitted, suspended, not fully verified or re-check due): the answers are identical.',
  })
  profile(
    @Param('workerId', ParseUUIDPipe) workerId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WorkerCard> {
    return this.search.getProfile(workerId, user.userId);
  }
}
