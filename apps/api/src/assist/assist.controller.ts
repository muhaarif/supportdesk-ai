import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiBody,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { JwtClaims } from '@supportdesk/shared';
import type { Response } from 'express';
import { CurrentUser, Roles } from '../common/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  AiJobDto,
  AiRequestResultDto,
  GenerateDto,
  GenerateSchema,
  TicketAiDto,
  type GenerateInput,
} from './assist.dto';
import { AssistService } from './assist.service';
import type { AiKind } from './ticket-context';

const id = new ParseUUIDPipe();

@ApiTags('ai assistant')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Staff only' })
@Roles('admin', 'agent')
@Controller()
export class AssistController {
  constructor(private readonly assist: AssistService) {}

  @Get('tickets/:id/ai')
  @ApiOkResponse({ type: TicketAiDto, description: 'Latest summary and reply draft, if any' })
  latest(@CurrentUser() actor: JwtClaims, @Param('id', id) ticketId: string) {
    return this.assist.latest(actor, ticketId);
  }

  @Post('tickets/:id/ai/summary')
  @ApiBody({ type: GenerateDto, required: false })
  @ApiOkResponse({ type: AiRequestResultDto, description: 'Cached summary (ticket unchanged)' })
  @ApiAcceptedResponse({ type: AiRequestResultDto, description: 'Queued; poll the job' })
  @ApiTooManyRequestsResponse({ description: 'Rate limit or daily token budget reached' })
  @ApiNotFoundResponse()
  summary(
    @CurrentUser() actor: JwtClaims,
    @Param('id', id) ticketId: string,
    @Body(new ZodValidationPipe(GenerateSchema)) body: GenerateInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(actor, ticketId, 'summary', body, res);
  }

  @Post('tickets/:id/ai/suggest-reply')
  @ApiBody({ type: GenerateDto, required: false })
  @ApiOkResponse({ type: AiRequestResultDto, description: 'Cached draft (ticket unchanged)' })
  @ApiAcceptedResponse({ type: AiRequestResultDto, description: 'Queued; poll the job' })
  @ApiTooManyRequestsResponse({ description: 'Rate limit or daily token budget reached' })
  @ApiNotFoundResponse()
  suggestReply(
    @CurrentUser() actor: JwtClaims,
    @Param('id', id) ticketId: string,
    @Body(new ZodValidationPipe(GenerateSchema)) body: GenerateInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.run(actor, ticketId, 'reply', body, res);
  }

  @Get('ai/jobs/:jobId')
  @ApiOkResponse({ type: AiJobDto })
  @ApiNotFoundResponse({ description: 'Unknown job (or another company’s)' })
  job(@CurrentUser() actor: JwtClaims, @Param('jobId') jobId: string) {
    return this.assist.jobStatus(actor, jobId);
  }

  private async run(actor: JwtClaims, ticketId: string, kind: AiKind, body: GenerateInput, res: Response) {
    const result = await this.assist.request(actor, ticketId, kind, body.regenerate);
    res.status(result.status === 'queued' ? 202 : 200);
    return result;
  }
}
