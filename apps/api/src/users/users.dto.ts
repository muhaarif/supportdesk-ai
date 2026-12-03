import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ROLES, RoleSchema, type Role } from '@supportdesk/shared';
import { z } from 'zod';

export const CreateUserSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().min(1).max(100),
  role: RoleSchema,
  password: z.string().min(8, 'At least 8 characters').max(128),
});
export type CreateUserInput = z.infer<typeof CreateUserSchema>;

export const UpdateUserSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    role: RoleSchema.optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to update');
export type UpdateUserInput = z.infer<typeof UpdateUserSchema>;

export class CreateUserDto {
  @ApiProperty({ example: 'sam@acme.test' }) email!: string;
  @ApiProperty({ example: 'Sam Agent' }) name!: string;
  @ApiProperty({ enum: ROLES, example: 'agent' }) role!: Role;
  @ApiProperty({ minLength: 8, description: 'Initial password; the user should change it' })
  password!: string;
}

export class AssignableUserDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['admin', 'agent'] }) role!: Role;
}

export class UpdateUserDto {
  @ApiPropertyOptional() name?: string;
  @ApiPropertyOptional({ enum: ROLES }) role?: Role;
  @ApiPropertyOptional({ description: 'false deactivates the user and ends their sessions' })
  isActive?: boolean;
}
