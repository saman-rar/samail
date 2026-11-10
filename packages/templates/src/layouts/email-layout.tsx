import type * as React from 'react';
import type { ReactNode } from 'react';
import { Body, Container, Head, Hr, Html, Preview, Section, Text } from '@react-email/components';

export interface EmailLayoutProps {
  /** Inbox preview line. Hidden inside the rendered email body. */
  preview: string;
  /** Product name shown in the header and footer. */
  appName?: string;
  /** Optional footer note, e.g. "You are receiving this because ...". */
  footerNote?: string;
  children: ReactNode;
}

const main: React.CSSProperties = {
  backgroundColor: '#f4f4f5',
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  padding: '32px 12px',
};

const container: React.CSSProperties = {
  backgroundColor: '#ffffff',
  border: '1px solid #e4e4e7',
  borderRadius: '12px',
  margin: '0 auto',
  maxWidth: '520px',
  padding: '32px',
};

const brand: React.CSSProperties = {
  color: '#18181b',
  fontSize: '15px',
  fontWeight: 600,
  letterSpacing: '-0.01em',
  margin: '0 0 24px',
};

const footer: React.CSSProperties = {
  color: '#a1a1aa',
  fontSize: '12px',
  lineHeight: '18px',
  margin: '8px 0 0',
  textAlign: 'center' as const,
};

export function EmailLayout({
  preview,
  appName = 'Mailstack',
  footerNote,
  children,
}: EmailLayoutProps) {
  return (
    <Html lang="en">
      <Head>
        <meta name="color-scheme" content="light" />
        <meta name="supported-color-schemes" content="light" />
      </Head>
      <Preview>{preview}</Preview>
      <Body style={main}>
        <Container style={container}>
          <Text style={brand}>{appName}</Text>
          <Section>{children}</Section>
          <Hr style={{ borderColor: '#e4e4e7', margin: '28px 0 16px' }} />
          <Text style={footer}>
            {footerNote ??
              `Sent by ${appName}. If you were not expecting this email, you can ignore it.`}
          </Text>
        </Container>
      </Body>
    </Html>
  );
}
