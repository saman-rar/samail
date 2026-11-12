import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { UserSummary } from '@samail/contracts';

import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ChangePasswordDto, CreateUserDto, UpdateProfileDto, UpdateUserDto } from './users.dto';
import { UsersService } from './users.service';

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @Roles('SUPERADMIN', 'ADMIN')
  @ApiOperation({ summary: 'List dashboard users' })
  list(): Promise<UserSummary[]> {
    return this.users.list();
  }

  @Post()
  @Roles('SUPERADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Create a dashboard user' })
  create(
    @Body() body: CreateUserDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<UserSummary> {
    return this.users.create(body, actor);
  }

  @Get('me')
  @ApiOperation({ summary: 'Your own profile' })
  me(@CurrentUser() actor: AuthenticatedUser): Promise<UserSummary> {
    return this.users.findMe(actor.id);
  }

  @Patch('me')
  @ApiOperation({ summary: 'Update your own display name' })
  updateMe(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: UpdateProfileDto,
  ): Promise<UserSummary> {
    return this.users.updateOwnProfile(actor.id, body.name);
  }

  @Patch('me/password')
  @ApiOperation({ summary: 'Change your own password (revokes other sessions)' })
  changePassword(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: ChangePasswordDto,
  ): Promise<{ ok: true }> {
    return this.users.changeOwnPassword(actor.id, body);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a user (role and activation require superadmin)' })
  update(
    @Param('id') id: string,
    @Body() body: UpdateUserDto,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<UserSummary> {
    return this.users.update(id, body, actor);
  }
}
