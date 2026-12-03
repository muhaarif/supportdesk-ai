import { ApiProperty } from '@nestjs/swagger';
import { ROLES, type Role } from '@supportdesk/shared';
import { z } from 'zod';

// Zod schemas validate requests; the classes below only describe them for Swagger.

const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(8, 'At least 8 characters').max(128);
const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, '3-40 lowercase letters, digits or dashes');

export const RegisterTenantSchema = z.object({
  companyName: z.string().trim().min(2).max(100),
  slug,
  adminName: z.string().trim().min(1).max(100),
  email,
  password,
});
export type RegisterTenantInput = z.infer<typeof RegisterTenantSchema>;

export const LoginSchema = z.object({
  tenantSlug: slug,
  email,
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof LoginSchema>;

export class RegisterTenantDto {
  @ApiProperty({ example: 'Acme Inc' }) companyName!: string;
  @ApiProperty({ example: 'acme', description: '3-40 lowercase letters, digits or dashes' })
  slug!: string;
  @ApiProperty({ example: 'Ada Admin' }) adminName!: string;
  @ApiProperty({ example: 'ada@acme.test' }) email!: string;
  @ApiProperty({ example: 'correct-horse-battery', minLength: 8 }) password!: string;
}

export class LoginDto {
  @ApiProperty({ example: 'acme' }) tenantSlug!: string;
  @ApiProperty({ example: 'ada@acme.test' }) email!: string;
  @ApiProperty({ example: 'correct-horse-battery' }) password!: string;
}

export class PublicUserDto {
  @ApiProperty() id!: string;
  @ApiProperty() email!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ROLES }) role!: Role;
  @ApiProperty() isActive!: boolean;
}

export class TenantDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() slug!: string;
}

export class SessionDto {
  @ApiProperty({ description: 'Short-lived JWT; send as Authorization: Bearer <token>' })
  accessToken!: string;
  @ApiProperty({ type: PublicUserDto }) user!: PublicUserDto;
  @ApiProperty({ type: TenantDto }) tenant!: TenantDto;
}

export class MeDto {
  @ApiProperty({ type: PublicUserDto }) user!: PublicUserDto;
  @ApiProperty({ type: TenantDto }) tenant!: TenantDto;
}
