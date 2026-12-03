import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { JwtClaims } from '@supportdesk/shared';
import { CurrentUser, Roles } from '../common/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  ArticleDto,
  ArticlePageDto,
  CreateArticleDto,
  CreateArticleSchema,
  KB_STATUSES,
  ListArticlesSchema,
  SearchDto,
  SearchHitDto,
  SearchSchema,
  UpdateArticleDto,
  UpdateArticleSchema,
  type CreateArticleInput,
  type ListArticlesQuery,
  type SearchInput,
  type UpdateArticleInput,
} from './kb.dto';
import { KbService } from './kb.service';

const id = new ParseUUIDPipe();

@ApiTags('knowledge base')
@ApiBearerAuth()
@Controller('kb')
export class KbController {
  constructor(private readonly kb: KbService) {}

  @Post('search')
  @HttpCode(200)
  @ApiBody({ type: SearchDto })
  @ApiOkResponse({ type: [SearchHitDto], description: 'Published articles closest in meaning to the query' })
  search(@CurrentUser() actor: JwtClaims, @Body(new ZodValidationPipe(SearchSchema)) body: SearchInput) {
    return this.kb.search(actor, body);
  }

  @Post('reindex')
  @HttpCode(200)
  @Roles('admin')
  @ApiOkResponse({ description: 'Re-embeds all published articles (after a model change)' })
  reindex(@CurrentUser() actor: JwtClaims) {
    return this.kb.reindex(actor);
  }

  @Get('articles')
  @ApiOkResponse({ type: ArticlePageDto, description: 'Customers only see published articles' })
  @ApiQuery({ name: 'status', required: false, enum: KB_STATUSES })
  @ApiQuery({ name: 'q', required: false, description: 'Title contains' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  list(
    @CurrentUser() actor: JwtClaims,
    @Query(new ZodValidationPipe(ListArticlesSchema)) query: ListArticlesQuery,
  ) {
    return this.kb.list(actor, query);
  }

  @Get('articles/:id')
  @ApiOkResponse({ type: ArticleDto })
  @ApiNotFoundResponse()
  get(@CurrentUser() actor: JwtClaims, @Param('id', id) articleId: string) {
    return this.kb.get(actor, articleId);
  }

  @Post('articles')
  @Roles('admin', 'agent')
  @ApiBody({ type: CreateArticleDto })
  @ApiCreatedResponse({ type: ArticleDto })
  @ApiForbiddenResponse({ description: 'Agents can only create drafts' })
  create(
    @CurrentUser() actor: JwtClaims,
    @Body(new ZodValidationPipe(CreateArticleSchema)) body: CreateArticleInput,
  ) {
    return this.kb.create(actor, body);
  }

  @Patch('articles/:id')
  @Roles('admin', 'agent')
  @ApiBody({ type: UpdateArticleDto })
  @ApiOkResponse({ type: ArticleDto })
  @ApiForbiddenResponse({ description: 'Only admins can publish or edit published articles' })
  update(
    @CurrentUser() actor: JwtClaims,
    @Param('id', id) articleId: string,
    @Body(new ZodValidationPipe(UpdateArticleSchema)) body: UpdateArticleInput,
  ) {
    return this.kb.update(actor, articleId, body);
  }

  @Delete('articles/:id')
  @HttpCode(204)
  @Roles('admin')
  @ApiNoContentResponse()
  remove(@CurrentUser() actor: JwtClaims, @Param('id', id) articleId: string) {
    return this.kb.remove(actor, articleId);
  }
}
