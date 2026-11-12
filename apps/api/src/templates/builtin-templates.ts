import { builtInTemplates } from '@samail/templates';
import type { BuiltInTemplate } from '@samail/templates';

/**
 * Built-in templates seeded into every project.
 *
 * The HTML is generated from the react-email components in `@samail/templates`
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
  appName: 'Samail',
  actionUrl: '#',
  actionLabel: 'Open',
};
