import { describe, expect, it } from 'vitest';
import { langFor } from './languages.ts';
import { highlightLine, type Stack } from './tokenizer.ts';

/** Highlight consecutive lines of one file, carrying state between them. */
function run(path: string, ...lines: string[]) {
  let stack: Stack = [];
  return lines.map((text) => {
    const r = highlightLine(text, stack, langFor(path));
    stack = r.stack;
    return r;
  });
}

const has = (html: string, cls: string, text: string) => html.includes(`<span class="sx-${cls}">${text}</span>`);

describe('highlightLine', () => {
  it('colours TypeScript keywords, strings, types, calls and decorators', () => {
    const [a, b] = run('x.ts', "import { A } from './a';", '@Injectable() export class Svc { find(id: number) {} }');
    expect(has(a!.html, 'kw', 'import')).toBe(true);
    expect(has(a!.html, 'str', "'./a'")).toBe(true);
    expect(has(b!.html, 'deco', '@Injectable')).toBe(true);
    expect(has(b!.html, 'type', 'Svc')).toBe(true);
    expect(has(b!.html, 'fn', 'find')).toBe(true);
    expect(has(b!.html, 'type', 'number')).toBe(true);
  });

  it('keeps a template literal open across lines and colours ${} as code', () => {
    const [first, second] = run('q.ts', 'const sql = `SELECT ${col}', 'FROM t`;');
    expect(first!.stack).toEqual(['template']);
    expect(has(first!.html, 'punct', '${')).toBe(true);
    expect(has(second!.html, 'str', 'FROM t')).toBe(true);
    expect(second!.stack).toEqual([]);
  });

  it('keeps a block comment open across lines', () => {
    const [first, second] = run('c.ts', '/* start', ' end */ const x = 1;');
    expect(first!.stack).toEqual(['block']);
    expect(has(second!.html, 'com', ' end */')).toBe(true);
    expect(has(second!.html, 'num', '1')).toBe(true);
  });

  it('escapes HTML in the source', () => {
    const [line] = run('x.ts', 'a < b && c > "<d>"');
    expect(line!.html).not.toContain('<d>');
    expect(line!.html).toContain('&lt;d&gt;');
  });

  it('handles SQL keywords in any case, YAML keys, shell comments and markup', () => {
    expect(has(run('q.sql', 'select id FROM t')[0]!.html, 'kw', 'FROM')).toBe(true);
    expect(has(run('ci.yml', '  image-name: node')[0]!.html, 'prop', 'image-name')).toBe(true);
    expect(run('run.sh', 'echo $# done')[0]!.html).not.toContain('sx-com');
    const [tag] = run('page.html', '<div class="a">hi</div>');
    expect(has(tag!.html, 'tag', '&lt;div')).toBe(true);
    expect(has(tag!.html, 'attr', 'class')).toBe(true);
  });

  it('leaves unknown file types and very long lines as plain escaped text', () => {
    expect(run('data.bin', 'const <x>')[0]!.html).toBe('const &lt;x&gt;');
    expect(run('min.ts', 'x'.repeat(3000))[0]!.html).not.toContain('<span');
  });
});
