import { Body, Controller, Get, HttpCode, Ip, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { JwtClaims } from '@supportdesk/shared';
import type { Request, Response } from 'express';
import { CurrentUser, Public } from '../common/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import {
  LoginDto,
  LoginSchema,
  MeDto,
  RegisterTenantDto,
  RegisterTenantSchema,
  SessionDto,
  type LoginInput,
  type RegisterTenantInput,
} from './auth.dto';
import { AuthService, Session } from './auth.service';
import { REFRESH_COOKIE, REFRESH_COOKIE_PATH } from './tokens';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly cookieSecure: boolean;

  constructor(
    private readonly auth: AuthService,
    config: ConfigService,
  ) {
    this.cookieSecure = config.get<boolean>('COOKIE_SECURE') ?? false;
  }

  @Public()
  @Post('register-tenant')
  @ApiBody({ type: RegisterTenantDto })
  @ApiCreatedResponse({ type: SessionDto, description: 'Company and its first admin created; refresh cookie set' })
  @ApiConflictResponse({ description: 'Slug already taken' })
  @ApiTooManyRequestsResponse({ description: 'More than 10 companies registered from one IP in an hour' })
  async register(
    @Body(new ZodValidationPipe(RegisterTenantSchema)) body: RegisterTenantInput,
    @Ip() ip: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionDto> {
    return this.respond(res, await this.auth.registerTenant(body, ip));
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiBody({ type: LoginDto })
  @ApiOkResponse({ type: SessionDto, description: 'Logged in; refresh cookie set' })
  @ApiUnauthorizedResponse({ description: 'Invalid company, email or password' })
  @ApiTooManyRequestsResponse({ description: 'More than 5 attempts per minute' })
  async login(
    @Body(new ZodValidationPipe(LoginSchema)) body: LoginInput,
    @Ip() ip: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionDto> {
    return this.respond(res, await this.auth.login(body, ip));
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  @ApiOkResponse({ type: SessionDto, description: 'New access token; refresh cookie rotated' })
  @ApiUnauthorizedResponse({ description: 'Missing, expired, revoked or reused refresh token' })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<SessionDto> {
    try {
      return this.respond(res, await this.auth.refresh(req.cookies?.[REFRESH_COOKIE]));
    } catch (err) {
      this.clearCookie(res);
      throw err;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Refresh token revoked and cookie cleared' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE]);
    this.clearCookie(res);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOkResponse({ type: MeDto })
  me(@CurrentUser() user: JwtClaims): Promise<MeDto> {
    return this.auth.me(user);
  }

  private respond(res: Response, s: Session): SessionDto {
    res.cookie(REFRESH_COOKIE, s.refreshToken, {
      httpOnly: true,
      secure: this.cookieSecure,
      sameSite: 'strict',
      path: REFRESH_COOKIE_PATH,
      expires: s.refreshExpiresAt,
    });
    return { accessToken: s.accessToken, user: s.user, tenant: s.tenant };
  }

  private clearCookie(res: Response): void {
    res.clearCookie(REFRESH_COOKIE, {
      httpOnly: true,
      secure: this.cookieSecure,
      sameSite: 'strict',
      path: REFRESH_COOKIE_PATH,
    });
  }
}
