import type * as React from 'react';
import { Button, Text } from '@react-email/components';

import { EmailLayout } from '../layouts/email-layout';

export interface NotificationEmailProps {
  title: string;
  /** Short message body, rendered as plain text. */
  message: string;
  /** Optional call to action. */
  action?: {
    label: string;
    url: string;
  };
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
  whiteSpace: 'pre-line' as const,
};

const button: React.CSSProperties = {
  backgroundColor: '#18181b',
  borderRadius: '8px',
  color: '#fafafa',
  display: 'inline-block',
  fontSize: '14px',
  fontWeight: 600,
  padding: '10px 18px',
  textDecoration: 'none',
};

export function NotificationEmail({ title, message, action, appName }: NotificationEmailProps) {
  return (
    <EmailLayout preview={title} appName={appName}>
      <Text style={heading}>{title}</Text>
      <Text style={paragraph}>{message}</Text>
      {action ? (
        <Button href={action.url} style={button}>
          {action.label}
        </Button>
      ) : null}
    </EmailLayout>
  );
}
