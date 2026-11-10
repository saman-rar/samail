/** Turns a display name into a URL-safe slug: "Acme Corp." -> "acme-corp". */
export function slugify(value: string, fallback = 'project'): string {
  const slug = value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');

  return slug.length >= 2 ? slug : fallback;
}
