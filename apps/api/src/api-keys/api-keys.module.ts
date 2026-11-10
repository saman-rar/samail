import { Module } from '@nestjs/common';

import { ProjectsModule } from '../projects/projects.module';
import { ApiKeyGuard } from './api-key.guard';
import { ApiKeyHasher } from './api-key.crypto';
import { ApiKeyScopeGuard } from './api-key-scope.guard';
import { ApiKeysController } from './api-keys.controller';
import { ApiKeysService } from './api-keys.service';

@Module({
  imports: [ProjectsModule],
  controllers: [ApiKeysController],
  providers: [ApiKeysService, ApiKeyHasher, ApiKeyGuard, ApiKeyScopeGuard],
  exports: [ApiKeysService, ApiKeyHasher, ApiKeyGuard, ApiKeyScopeGuard],
})
export class ApiKeysModule {}
