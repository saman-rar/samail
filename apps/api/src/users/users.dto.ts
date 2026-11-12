import {
  ChangePasswordRequestSchema,
  CreateUserRequestSchema,
  UpdateProfileRequestSchema,
  UpdateUserRequestSchema,
} from '@samail/contracts';
import { createZodDto } from 'nestjs-zod';

export class CreateUserDto extends createZodDto(CreateUserRequestSchema) {}
export class UpdateUserDto extends createZodDto(UpdateUserRequestSchema) {}
export class ChangePasswordDto extends createZodDto(ChangePasswordRequestSchema) {}
export class UpdateProfileDto extends createZodDto(UpdateProfileRequestSchema) {}
