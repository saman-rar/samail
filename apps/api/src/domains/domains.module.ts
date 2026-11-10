import { Module } from '@nestjs/common';

import { ProjectsModule } from '../projects/projects.module';
import { DomainsController } from './domains.controller';
import { DomainsService } from './domains.service';
import { DnsResolver } from './dns.resolver';

@Module({
  imports: [ProjectsModule],
  controllers: [DomainsController],
  providers: [DomainsService, DnsResolver],
  exports: [DomainsService],
})
export class DomainsModule {}
