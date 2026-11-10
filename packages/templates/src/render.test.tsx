import { describe, expect, it } from 'vitest';

import { OtpEmail } from './templates/otp-email';
import { renderTemplate, renderTemplateText } from './render';

/** react-email separates adjacent text nodes with HTML comments. */
function visibleText(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ');
}

describe('renderTemplate', () => {
  it('renders the OTP template with the code and expiry', async () => {
    const html = await renderTemplate(
      <OtpEmail code="428913" expiresInMinutes={5} appName="Acme" />,
    );
    const text = visibleText(html);

    expect(text).toContain('428913');
    expect(text).toContain('expires in 5 minutes');
    expect(text).toContain('Acme');
    expect(html).toContain('<!DOCTYPE html');
  });

  it('uses the singular form for a one-minute expiry', async () => {
    const html = await renderTemplate(<OtpEmail code="111111" expiresInMinutes={1} />);
    expect(visibleText(html)).toContain('expires in 1 minute.');
  });

  it('renders a plain-text alternative', async () => {
    const text = await renderTemplateText(<OtpEmail code="428913" expiresInMinutes={1} />);

    expect(text).toContain('428913');
    expect(text).not.toContain('<');
  });
});
