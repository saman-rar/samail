import { Global, Module } from '@nestjs/common';

import { StalwartClient } from './stalwart.client';

@Global()
@Module({
  providers: [StalwartClient],
  exports: [StalwartClient],
})
export class StalwartModule {}
