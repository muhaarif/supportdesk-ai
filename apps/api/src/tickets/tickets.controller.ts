import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import {
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  type JwtClaims,
  type TicketStatus,
} from '@supportdesk/shared';
import { CurrentUser, Roles } from '../common/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  AssignDto,
  AssignSchema,
  ChangeStatusDto,
  ChangeStatusSchema,
  CommentDto,
  CreateCommentDto,
  CreateCommentSchema,
  CreateTicketDto,
  CreateTicketSchema,
  ListTicketsSchema,
  TICKET_SORTS,
  TicketDetailDto,
  TicketPageDto,
  UpdateTicketDto,
  UpdateTicketSchema,
  type CreateCommentInput,
  type CreateTicketInput,
  type ListTicketsQuery,
  type UpdateTicketInput,
} from './tickets.dto';
import { TicketsService } from './tickets.service';

const id = new ParseUUIDPipe();

@ApiTags('tickets')
@ApiBearerAuth()
@ApiNotFoundResponse({ description: 'Ticket not found (or belongs to another customer/company)' })
@Controller('tickets')
export class TicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @Get()
  @ApiOkResponse({ type: TicketPageDto, description: 'Customers only see their own tickets' })
  @ApiQuery({ name: 'status', required: false, description: `Comma-separated: ${TICKET_STATUSES.join(', ')}` })
  @ApiQuery({ name: 'priority', required: false, description: `Comma-separated: ${TICKET_PRIORITIES.join(', ')}` })
  @ApiQuery({ name: 'assignee', required: false, description: '`me`, `unassigned` or a user id' })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'q', required: false, description: 'Full-text search; also matches TCK-12 or 12' })
  @ApiQuery({ name: 'from', required: false, description: 'Created on/after (ISO date)' })
  @ApiQuery({ name: 'to', required: false, description: 'Created on/before (ISO date)' })
  @ApiQuery({ name: 'sort', required: false, enum: TICKET_SORTS })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number, description: '1-100, default 20' })
  list(
    @CurrentUser() actor: JwtClaims,
    @Query(new ZodValidationPipe(ListTicketsSchema)) query: ListTicketsQuery,
  ) {
    return this.tickets.list(actor, query);
  }

  @Post()
  @ApiBody({ type: CreateTicketDto })
  @ApiCreatedResponse({ type: TicketDetailDto })
  create(
    @CurrentUser() actor: JwtClaims,
    @Body(new ZodValidationPipe(CreateTicketSchema)) body: CreateTicketInput,
  ) {
    return this.tickets.create(actor, body);
  }

  @Get(':id')
  @ApiOkResponse({ type: TicketDetailDto, description: 'Internal notes and history are omitted for customers' })
  get(@CurrentUser() actor: JwtClaims, @Param('id', id) ticketId: string) {
    return this.tickets.get(actor, ticketId);
  }

  @Patch(':id')
  @Roles('admin', 'agent')
  @ApiBody({ type: UpdateTicketDto })
  @ApiOkResponse({ type: TicketDetailDto })
  @ApiForbiddenResponse({ description: 'Staff only' })
  update(
    @CurrentUser() actor: JwtClaims,
    @Param('id', id) ticketId: string,
    @Body(new ZodValidationPipe(UpdateTicketSchema)) body: UpdateTicketInput,
  ) {
    return this.tickets.update(actor, ticketId, body);
  }

  @Patch(':id/status')
  @ApiBody({ type: ChangeStatusDto })
  @ApiOkResponse({ type: TicketDetailDto })
  @ApiBadRequestResponse({ description: 'Transition not allowed (e.g. closed -> resolved)' })
  @ApiForbiddenResponse({ description: 'Customers may only close their own tickets' })
  changeStatus(
    @CurrentUser() actor: JwtClaims,
    @Param('id', id) ticketId: string,
    @Body(new ZodValidationPipe(ChangeStatusSchema)) body: { status: TicketStatus },
  ) {
    return this.tickets.changeStatus(actor, ticketId, body.status);
  }

  @Patch(':id/assign')
  @Roles('admin', 'agent')
  @ApiBody({ type: AssignDto })
  @ApiOkResponse({ type: TicketDetailDto })
  @ApiForbiddenResponse({ description: 'Agents can only assign to themselves' })
  assign(
    @CurrentUser() actor: JwtClaims,
    @Param('id', id) ticketId: string,
    @Body(new ZodValidationPipe(AssignSchema)) body: { assigneeId: string | null },
  ) {
    return this.tickets.assign(actor, ticketId, body.assigneeId);
  }

  @Get(':id/comments')
  @ApiOkResponse({ type: [CommentDto] })
  comments(@CurrentUser() actor: JwtClaims, @Param('id', id) ticketId: string) {
    return this.tickets.listComments(actor, ticketId);
  }

  @Post(':id/comments')
  @ApiBody({ type: CreateCommentDto })
  @ApiCreatedResponse({ type: CommentDto })
  @ApiForbiddenResponse({ description: 'Customers cannot add internal notes' })
  addComment(
    @CurrentUser() actor: JwtClaims,
    @Param('id', id) ticketId: string,
    @Body(new ZodValidationPipe(CreateCommentSchema)) body: CreateCommentInput,
  ) {
    return this.tickets.addComment(actor, ticketId, body);
  }
}
