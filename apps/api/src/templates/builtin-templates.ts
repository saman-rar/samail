import { builtInTemplates } from '@mailstack/templates';
import type { BuiltInTemplate } from '@mailstack/templates';

/**
 * Built-in templates seeded into every project.
 *
 * The HTML is generated from the react-email components in `@mailstack/templates`
 * (see `scripts/generate-builtins.mjs`), rendered once at authoring time with
 * `{{placeholder}}` values. That keeps a single design source for programmatic
 * mail and for the editable dashboard templates, without rendering React inside
 * the API request path.
 */
export async function buildBuiltInTemplates(): Promise<BuiltInTemplate[]> {
  return builtInTemplates.map((template) => ({
    ...template,
    variables: [...template.variables],
  }));
}

export const DEFAULT_VARIABLES: Record<string, string> = {
  appName: 'Mailstack',
  actionUrl: '#',
  actionLabel: 'Open',
};
