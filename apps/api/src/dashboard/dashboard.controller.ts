import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse, ApiOkResponse, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { JwtClaims } from '@supportdesk/shared';
import { CurrentUser, Roles } from '../common/decorators';
import { DashboardService } from './dashboard.service';

@ApiTags('dashboard')
@ApiBearerAuth()
@Roles('admin', 'agent')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('stats')
  @ApiQuery({ name: 'refresh', required: false, type: Boolean, description: 'Skip the 60-second cache' })
  @ApiOkResponse({
    description:
      'KPIs (open, unassigned, overdue, urgent, avg first-response and resolution hours), counts by status, ' +
      'open tickets by priority, created vs resolved per day (30 days, UTC). Admins: whole company plus ' +
      'agent workload, AI usage and KB counts. Agents: only tickets assigned to them.',
  })
  @ApiForbiddenResponse({ description: 'Customers cannot see the dashboard' })
  stats(@CurrentUser() actor: JwtClaims, @Query('refresh') refresh?: string) {
    return this.dashboard.stats(actor, refresh === 'true' || refresh === '1');
  }
}
