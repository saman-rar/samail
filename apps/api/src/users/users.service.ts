import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { UserRole as ContractUserRole } from '@samail/contracts';
import type { User } from '@prisma/client';

import { PasswordService } from '../common/security/password.service';
import { PrismaService } from '../prisma/prisma.service';
import { toUserSummary } from '../auth/auth.cookies';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import type { ChangePasswordDto, CreateUserDto, UpdateUserDto } from './users.dto';

const ADMIN_ROLES: ContractUserRole[] = ['SUPERADMIN', 'ADMIN'];

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
  ) {}

  async list(): Promise<ReturnType<typeof toUserSummary>[]> {
    const users = await this.prisma.user.findMany({ orderBy: { createdAt: 'asc' } });
    return users.map(toUserSummary);
  }

  async create(
    input: CreateUserDto,
    actor: AuthenticatedUser,
  ): Promise<ReturnType<typeof toUserSummary>> {
    if (!ADMIN_ROLES.includes(actor.role)) {
      throw new ForbiddenException('Only administrators can create users');
    }
    if (input.role === 'ADMIN' && actor.role !== 'SUPERADMIN') {
      throw new ForbiddenException('Only a superadmin can create other admins');
    }

    const existing = await this.prisma.user.findUnique({
      where: { email: input.email.toLowerCase() },
    });
    if (existing) {
      throw new ConflictException('A user with this email already exists');
    }

    const user = await this.prisma.user.create({
      data: {
        email: input.email.toLowerCase(),
        name: input.name ?? null,
        passwordHash: await this.passwords.hash(input.password),
        role: input.role,
      },
    });

    return toUserSummary(user);
  }

  async update(
    id: string,
    input: UpdateUserDto,
    actor: AuthenticatedUser,
  ): Promise<ReturnType<typeof toUserSummary>> {
    const target = await this.requireUser(id);

    const isSelf = target.id === actor.id;
    const isSuperadmin = actor.role === 'SUPERADMIN';
    const isAdmin = ADMIN_ROLES.includes(actor.role);

    if (!isSelf && !isAdmin) {
      throw new ForbiddenException('You can only edit your own profile');
    }
    if ((input.role !== undefined || input.isActive !== undefined) && !isSuperadmin) {
      throw new ForbiddenException('Only a superadmin can change roles or deactivate accounts');
    }
    if (target.id === actor.id && input.isActive === false) {
      throw new BadRequestException('You cannot deactivate your own account');
    }

    if (
      isSuperadmin &&
      target.role === 'SUPERADMIN' &&
      ((input.role !== undefined && input.role !== 'SUPERADMIN') || input.isActive === false)
    ) {
      await this.assertNotLastSuperadmin(target.id);
    }

    const user = await this.prisma.user.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        // Gate D: deactivating an account or changing its role revokes every
        // live session immediately (refresh tokens die on the version check).
        ...(input.isActive === false || input.role !== undefined
          ? { tokenVersion: { increment: 1 } }
          : {}),
      },
    });

    return toUserSummary(user);
  }

  async changeOwnPassword(userId: string, input: ChangePasswordDto): Promise<{ ok: true }> {
    const user = await this.requireUser(userId);
    const valid = await this.passwords.verify(user.passwordHash, input.currentPassword);
    if (!valid) {
      throw new BadRequestException('Current password is incorrect');
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: await this.passwords.hash(input.newPassword),
        tokenVersion: { increment: 1 },
      },
    });

    return { ok: true };
  }

  /** Profile of the signed-in user, used by the settings page. */
  async findMe(userId: string): Promise<ReturnType<typeof toUserSummary>> {
    return toUserSummary(await this.requireUser(userId));
  }

  async updateOwnProfile(userId: string, name: string): Promise<ReturnType<typeof toUserSummary>> {
    const user = await this.prisma.user.update({ where: { id: userId }, data: { name } });
    return toUserSummary(user);
  }

  private async requireUser(id: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return user;
  }

  private async assertNotLastSuperadmin(excludeUserId: string): Promise<void> {
    const remaining = await this.prisma.user.count({
      where: { role: 'SUPERADMIN', isActive: true, id: { not: excludeUserId } },
    });
    if (remaining === 0) {
      throw new BadRequestException('At least one active superadmin must remain');
    }
  }
}
