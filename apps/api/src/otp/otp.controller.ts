import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type {
  SendOtpRequest,
  SendOtpResponse,
  VerifyOtpRequest,
  VerifyOtpResponse,
} from '@mailstack/contracts';

import { ApiKeyGuard } from '../api-keys/api-key.guard';
import { ApiKeyScopeGuard } from '../api-keys/api-key-scope.guard';
import { CurrentApiKey, RequireScopes, UseApiKeyAuth } from '../api-keys/api-key.decorators';
import type { AuthenticatedApiKey } from '../api-keys/api-key.decorators';
import { Public } from '../common/decorators/public.decorator';
import { SendOtpDto, VerifyOtpDto } from './otp.dto';
import { OtpService } from './otp.service';

@ApiTags('otp')
@Controller('otp')
export class OtpController {
  constructor(private readonly otp: OtpService) {}

  @Public()
  @UseApiKeyAuth()
  @UseGuards(ApiKeyGuard, ApiKeyScopeGuard)
  @RequireScopes('otp:send')
  @Post('send')
  @ApiHeader({ name: 'x-api-key', required: true })
  @ApiOperation({ summary: 'Generate a numeric code and email it to the recipient' })
  send(
    @CurrentApiKey() apiKey: AuthenticatedApiKey,
    @Body() body: SendOtpDto,
  ): Promise<SendOtpResponse> {
    return this.otp.send(apiKey.projectId, body as SendOtpRequest);
  }

  @Public()
  @UseApiKeyAuth()
  @UseGuards(ApiKeyGuard, ApiKeyScopeGuard)
  @RequireScopes('otp:verify')
  @Post('verify')
  @ApiHeader({ name: 'x-api-key', required: true })
  @ApiOperation({ summary: 'Verify a code (single use, max 5 attempts)' })
  verify(
    @CurrentApiKey() apiKey: AuthenticatedApiKey,
    @Body() body: VerifyOtpDto,
  ): Promise<VerifyOtpResponse> {
    return this.otp.verify(apiKey.projectId, body as VerifyOtpRequest);
  }
}
