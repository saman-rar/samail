import {
  AddProjectMemberRequestSchema,
  CreateProjectRequestSchema,
  UpdateProjectMemberRequestSchema,
  UpdateProjectRequestSchema,
} from '@mailstack/contracts';
import { createZodDto } from 'nestjs-zod';

export class CreateProjectDto extends createZodDto(CreateProjectRequestSchema) {}
export class UpdateProjectDto extends createZodDto(UpdateProjectRequestSchema) {}
export class AddProjectMemberDto extends createZodDto(AddProjectMemberRequestSchema) {}
export class UpdateProjectMemberDto extends createZodDto(UpdateProjectMemberRequestSchema) {}
