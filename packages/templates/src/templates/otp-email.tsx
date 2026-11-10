import type * as React from 'react';
import { Section, Text } from '@react-email/components';

import { EmailLayout } from '../layouts/email-layout';

export interface OtpEmailProps {
  /** The numeric one-time code, or a `{{placeholder}}` when rendering a template. */
  code: string;
  /** Minutes until the code expires; a string allows `{{placeholder}}` rendering. */
  expiresInMinutes: number | string;
  /** Optional product name override. */
  appName?: string;
}

const heading: React.CSSProperties = {
  color: '#18181b',
  fontSize: '20px',
  fontWeight: 600,
  letterSpacing: '-0.02em',
  lineHeight: '28px',
  margin: '0 0 8px',
};

const paragraph: React.CSSProperties = {
  color: '#52525b',
  fontSize: '14px',
  lineHeight: '22px',
  margin: '0 0 20px',
};

const codeBox: React.CSSProperties = {
  backgroundColor: '#fafafa',
  border: '1px solid #e4e4e7',
  borderRadius: '10px',
  color: '#18181b',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  fontSize: '30px',
  fontWeight: 600,
  letterSpacing: '0.28em',
  margin: '0 0 20px',
  padding: '18px 0',
  textAlign: 'center' as const,
};

const hint: React.CSSProperties = {
  color: '#71717a',
  fontSize: '13px',
  lineHeight: '20px',
  margin: 0,
};

export function OtpEmail({ code, expiresInMinutes, appName }: OtpEmailProps) {
  const plural = expiresInMinutes === 1 || expiresInMinutes === '1' ? '' : 's';

  return (
    <EmailLayout
      preview={`${code} is your verification code`}
      appName={appName}
      footerNote="If you did not request this code, no action is needed — the code will expire on its own."
    >
      <Text style={heading}>Your verification code</Text>
      <Text style={paragraph}>
        Enter this code to continue. It expires in {expiresInMinutes} minute{plural}.
      </Text>
      <Section style={codeBox}>{code}</Section>
      <Text style={hint}>Never share this code with anyone, including support staff.</Text>
    </EmailLayout>
  );
}
