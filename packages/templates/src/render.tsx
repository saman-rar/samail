import type { ReactElement } from 'react';
import { render } from '@react-email/render';

/**
 * Renders a react-email element to an HTML string.
 *
 * Kept as a thin wrapper so the mail pipeline has a single seam for rendering
 * and so we can later add caching or MJML compilation without touching callers.
 */
export async function renderTemplate(element: ReactElement): Promise<string> {
  // `pretty: false` skips the lazy prettier import, which keeps rendering usable
  // in CommonJS test runners (Jest's VM cannot host the dynamic import).
  return render(element, { pretty: false });
}

/** Renders the plain-text alternative part for the same element. */
export async function renderTemplateText(element: ReactElement): Promise<string> {
  return render(element, { plainText: true, pretty: false });
}
