import {
  ChangePasswordRequestSchema,
  CreateUserRequestSchema,
  LoginRequestSchema,
  SetupRequestSchema,
  UpdateUserRequestSchema,
} from '@mailstack/contracts';
import { createZodDto } from 'nestjs-zod';

export class SetupDto extends createZodDto(SetupRequestSchema) {}
export class LoginDto extends createZodDto(LoginRequestSchema) {}
export class CreateUserDto extends createZodDto(CreateUserRequestSchema) {}
export class UpdateUserDto extends createZodDto(UpdateUserRequestSchema) {}
export class ChangePasswordDto extends createZodDto(ChangePasswordRequestSchema) {}
