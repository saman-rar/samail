import { BadGatewayException, HttpException, UnprocessableEntityException } from '@nestjs/common';

import { isStalwartError } from '../stalwart/stalwart.errors';

/**
 * Maps Stalwart failures onto the HTTP surface.
 *
 * Stalwart rejects weak mailbox passwords with a `notCreated` error whose
 * `properties` contain `secret`; that is a user input problem (422), while
 * HTTP/network failures are upstream problems (502).
 */
export function stalwartException(
  error: unknown,
  fallback = 'Mail server request failed',
): HttpException {
  if (isStalwartError(error)) {
    if (error.properties.includes('secret')) {
      return new UnprocessableEntityException(error.message);
    }
    if (error.kind === 'network' || error.kind === 'http' || error.kind === 'invalidResponse') {
      return new BadGatewayException(`Mail server unavailable: ${error.message}`);
    }
    return new BadGatewayException(error.message);
  }

  return new BadGatewayException(fallback);
}
