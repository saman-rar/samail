export type TemplateVariables = Record<string, string | number | boolean | undefined | null>;

export interface RenderedTemplate {
  subject: string;
  html: string;
  text: string | null;
  missingVariables: string[];
}

const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stringify(value: TemplateVariables[string]): string {
  if (value === undefined || value === null) return '';
  return String(value);
}

function substitute(
  template: string,
  variables: TemplateVariables,
  mode: 'html' | 'text',
  missing: Set<string>,
): string {
  return template.replace(PLACEHOLDER, (_match, rawName: string) => {
    const name = rawName.trim();
    if (!(name in variables) || variables[name] === undefined || variables[name] === null) {
      missing.add(name);
      return '';
    }
    const value = stringify(variables[name]);
    return mode === 'html' ? escapeHtml(value) : value;
  });
}

/**
 * Renders `{{variable}}` placeholders. HTML values are escaped; subject and text
 * are substituted verbatim. Unknown placeholders render as an empty string and
 * are reported back so the dashboard can warn before sending.
 */
export function renderTemplateParts(input: {
  subject: string;
  html: string;
  text?: string | null;
  variables: TemplateVariables;
}): RenderedTemplate {
  const missing = new Set<string>();

  const subject = substitute(input.subject, input.variables, 'text', missing);
  const html = substitute(input.html, input.variables, 'html', missing);
  const text = input.text ? substitute(input.text, input.variables, 'text', missing) : null;

  return { subject, html, text, missingVariables: [...missing] };
}

/** Extracts the placeholders present in a template body. */
export function extractVariables(...parts: Array<string | null | undefined>): string[] {
  const found = new Set<string>();
  for (const part of parts) {
    if (!part) continue;
    for (const match of part.matchAll(PLACEHOLDER)) {
      const name = match[1]?.trim();
      if (name) found.add(name);
    }
  }
  return [...found];
}
