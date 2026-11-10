import { extractVariables, renderTemplateParts } from './template-renderer';

describe('renderTemplateParts', () => {
  it('substitutes variables in subject, html and text', () => {
    const result = renderTemplateParts({
      subject: 'Code {{code}}',
      html: '<p>{{code}}</p>',
      text: 'Code {{code}}',
      variables: { code: 428913 },
    });

    expect(result.subject).toBe('Code 428913');
    expect(result.html).toBe('<p>428913</p>');
    expect(result.text).toBe('Code 428913');
    expect(result.missingVariables).toEqual([]);
  });

  it('escapes HTML but not text or subject', () => {
    const result = renderTemplateParts({
      subject: 'Hi {{name}}',
      html: '<p>Hi {{name}}</p>',
      text: 'Hi {{name}}',
      variables: { name: '<script>alert(1)</script>' },
    });

    expect(result.html).toContain('&lt;script&gt;');
    expect(result.html).not.toContain('<script>');
    expect(result.text).toContain('<script>');
    expect(result.subject).toContain('<script>');
  });

  it('reports and blanks missing variables', () => {
    const result = renderTemplateParts({
      subject: '{{title}}',
      html: '<p>{{title}} {{missing}}</p>',
      variables: { title: 'Hello' },
    });

    expect(result.missingVariables).toEqual(['missing']);
    expect(result.html).toBe('<p>Hello </p>');
  });

  it('tolerates whitespace inside placeholders', () => {
    const result = renderTemplateParts({
      subject: 'x',
      html: '{{  code  }}',
      variables: { code: '1' },
    });
    expect(result.html).toBe('1');
  });

  it('keeps the text part null when the template has none', () => {
    const result = renderTemplateParts({ subject: 's', html: 'h', variables: {} });
    expect(result.text).toBeNull();
  });
});

describe('extractVariables', () => {
  it('collects unique placeholders across parts', () => {
    expect(extractVariables('{{a}} {{b}}', null, '{{a}}', undefined)).toEqual(['a', 'b']);
  });

  it('returns an empty list for plain content', () => {
    expect(extractVariables('no placeholders')).toEqual([]);
  });
});
