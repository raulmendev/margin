// Which file types get coloured, and how. Pure data: the tokenizer reads these flags.

const words = (s: string): Set<string> => new Set(s.split(/\s+/).filter(Boolean));

export const PRIMITIVE_TYPES = words(
  'number string boolean any unknown never object bigint symbol int float double bool str char byte usize i32 i64 u8 u32 u64 f32 f64',
);
export const CONSTANTS = words('true false null undefined NaN Infinity None True False nil this self super');

const JS_KEYWORDS = words(`abstract as async await break case catch class const continue debugger declare default
  delete do else enum export extends finally for from function get if implements import in infer instanceof
  interface is keyof let namespace new of override private protected public readonly return satisfies set
  static switch throw try type typeof var void while with yield`);
const C_KEYWORDS = words(`abstract async await break case catch char class const continue default defer do double
  else enum extends final finally float for fn func go goto if impl implements import in int interface let
  long loop match mod mut namespace new override package private protected pub public return select short
  static struct switch throw throws trait try type typedef union unsafe use using var virtual void volatile
  when where while`);
const PY_KEYWORDS = words(`and as assert async await break class continue def del elif else except finally for
  from global if import in is lambda match case nonlocal not or pass raise return try while with yield`);
const SH_KEYWORDS = words(`if then else elif fi for while until do done case esac in function return export local
  readonly source exit FROM RUN CMD COPY ADD ENV ARG WORKDIR EXPOSE ENTRYPOINT USER LABEL VOLUME AS`);
const SQL_KEYWORDS = words(`select from where and or not in is null as join left right inner outer full cross on
  group by order having limit offset insert into values update set delete create table alter drop add
  column index unique primary key foreign references default constraint distinct union all case when then
  else end exists between like ilike asc desc returning with recursive coalesce count sum min max avg
  cast begin commit rollback transaction view trigger function returns language if replace`);

/** A programming or config language handled by the general-purpose code tokenizer. */
export interface CodeLang {
  kind: 'code';
  lineComment?: string;
  blockComment?: [open: string, close: string];
  /** Quote characters that open a single-line string. */
  quotes?: string;
  /** JS/TS template literals, with `${…}` expressions inside. */
  templates?: boolean;
  /** Python's """…""" and '''…''' strings. */
  tripleQuotes?: boolean;
  /** `@Decorator` (or CSS `@media`, coloured as a keyword). */
  atWords?: 'decorator' | 'keyword';
  keywords?: Set<string>;
  caseInsensitive?: boolean;
  /** Capitalised identifiers and primitive type names are coloured as types. */
  types?: boolean;
  /** `name(` is coloured as a function. */
  calls?: boolean;
  /** `"key":` / `key:` is coloured as a property (JSON, YAML). */
  keys?: boolean;
  /** CSS: property names at line start and #hex colours. */
  css?: boolean;
  /** YAML: keys may contain dashes and dots, and follow an optional list marker. */
  yaml?: boolean;
  /** Shell-style `#` only starts a comment at line start or after whitespace (not in `$#` or URLs). */
  commentNeedsSpace?: boolean;
}

export type Lang = CodeLang | { kind: 'markup'; blockComment: [string, string] } | { kind: 'markdown' };

// prettier-ignore
const C_LIKE: CodeLang = { kind: 'code', lineComment: '//', blockComment: ['/*', '*/'], quotes: `"'`, keywords: C_KEYWORDS, types: true, calls: true };

// prettier-ignore
const LANGS = {
  js: { kind: 'code', lineComment: '//', blockComment: ['/*', '*/'], quotes: `"'`, templates: true, atWords: 'decorator', keywords: JS_KEYWORDS, types: true, calls: true },
  json: { kind: 'code', quotes: '"', keys: true },
  jsonc: { kind: 'code', lineComment: '//', blockComment: ['/*', '*/'], quotes: '"', keys: true },
  css: { kind: 'code', blockComment: ['/*', '*/'], quotes: `"'`, atWords: 'keyword', css: true },
  scss: { kind: 'code', lineComment: '//', blockComment: ['/*', '*/'], quotes: `"'`, atWords: 'keyword', css: true },
  html: { kind: 'markup', blockComment: ['<!--', '-->'] },
  py: { kind: 'code', lineComment: '#', quotes: `"'`, tripleQuotes: true, atWords: 'decorator', keywords: PY_KEYWORDS, types: true, calls: true },
  c: C_LIKE,
  sql: { kind: 'code', lineComment: '--', blockComment: ['/*', '*/'], quotes: `'"`, keywords: SQL_KEYWORDS, caseInsensitive: true, calls: true },
  sh: { kind: 'code', lineComment: '#', quotes: `"'`, keywords: SH_KEYWORDS, commentNeedsSpace: true },
  yaml: { kind: 'code', lineComment: '#', quotes: `"'`, keys: true, yaml: true },
  md: { kind: 'markdown' },
} satisfies Record<string, Lang>;

type LangName = keyof typeof LANGS;

// prettier-ignore
const BY_EXTENSION: Record<string, LangName> = {
  js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js',
  json: 'json', jsonc: 'jsonc', json5: 'jsonc',
  css: 'css', scss: 'scss', less: 'scss', sass: 'scss',
  html: 'html', htm: 'html', vue: 'html', svelte: 'html', xml: 'html', svg: 'html',
  py: 'py', pyi: 'py',
  go: 'c', rs: 'c', java: 'c', kt: 'c', kts: 'c', swift: 'c', c: 'c', h: 'c', cc: 'c', cpp: 'c', hpp: 'c',
  cs: 'c', php: 'c', dart: 'c', scala: 'c', groovy: 'c', gradle: 'c',
  sql: 'sql', psql: 'sql',
  sh: 'sh', bash: 'sh', zsh: 'sh', env: 'sh', toml: 'sh', ini: 'sh', conf: 'sh', rb: 'sh', properties: 'sh',
  yml: 'yaml', yaml: 'yaml',
  md: 'md', mdx: 'md', markdown: 'md',
};
const SHELL_LIKE_NAMES = new Set(['makefile', '.gitignore', '.npmrc', '.editorconfig']);

/** The language for a path, or null to leave the file as plain text. */
export function langFor(path: string): Lang | null {
  const name = (path.split('/').pop() ?? '').toLowerCase();
  if (SHELL_LIKE_NAMES.has(name) || name.startsWith('.env') || name.startsWith('dockerfile')) return LANGS.sh;
  const ext = name.includes('.') ? name.split('.').pop()! : '';
  const lang = BY_EXTENSION[ext];
  return lang ? LANGS[lang] : null;
}
