import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { JwtClaims } from '@supportdesk/shared';
import { PublicUserDto } from '../auth/auth.dto';
import { CurrentUser, Roles } from '../common/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  AssignableUserDto,
  CreateUserDto,
  CreateUserSchema,
  UpdateUserDto,
  UpdateUserSchema,
  type CreateUserInput,
  type UpdateUserInput,
} from './users.dto';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Only admins can manage users' })
@Roles('admin')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @ApiOkResponse({ type: [PublicUserDto], description: 'All users in your company' })
  list(@CurrentUser() actor: JwtClaims) {
    return this.usersService.list(actor);
  }

  @Get('assignable')
  @Roles('admin', 'agent')
  @ApiOkResponse({ type: [AssignableUserDto], description: 'Active agents and admins, for the assignee picker' })
  assignable(@CurrentUser() actor: JwtClaims) {
    return this.usersService.assignable(actor);
  }

  @Post()
  @ApiBody({ type: CreateUserDto })
  @ApiCreatedResponse({ type: PublicUserDto })
  @ApiConflictResponse({ description: 'Email already used in this company' })
  create(
    @CurrentUser() actor: JwtClaims,
    @Body(new ZodValidationPipe(CreateUserSchema)) body: CreateUserInput,
  ) {
    return this.usersService.create(actor, body);
  }

  @Patch(':id')
  @ApiBody({ type: UpdateUserDto })
  @ApiOkResponse({ type: PublicUserDto })
  @ApiNotFoundResponse({ description: 'No such user in your company' })
  update(
    @CurrentUser() actor: JwtClaims,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(UpdateUserSchema)) body: UpdateUserInput,
  ) {
    return this.usersService.update(actor, id, body);
  }
}
