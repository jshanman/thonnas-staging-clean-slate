import { indexFileDeclarations } from '../ast-impact-index';

const kinds = (src: string, extra = true) => indexFileDeclarations('x.ts', src, { extraKinds: extra })!.map((d) => [d.kind, d.useCaseNames]);

describe('ast-impact-index extraKinds (journeys coverage only)', () => {
  it('is off by default: arrow functions are not declarations', () => {
    const src = '// @usecase A@1.0.0\nexport const h = () => 1;\n';
    expect(indexFileDeclarations('x.ts', src)).toEqual([]);
    expect(indexFileDeclarations('x.ts', src, { extraKinds: false })).toEqual([]);
  });

  it('default output is identical with and without an empty options object', () => {
    const src = '// @usecase A@1.0.0\nexport function f() {}\nclass C { m() {} }\n';
    expect(indexFileDeclarations('x.ts', src)).toEqual(indexFileDeclarations('x.ts', src, {}));
  });

  it('indexes const/export const/var arrow and function expressions with their leading tag', () => {
    const src = [
      '// @usecase A@1.0.0',
      'const a = () => 1;',
      '// @usecase B@1.0.0',
      'export const b = async () => 2;',
      '// @usecase C@1.0.0',
      'var c = function () { return 3; };',
      'const d = () => 4;',
      '',
    ].join('\n');
    expect(kinds(src)).toEqual([
      ['function_binding', ['A']],
      ['function_binding', ['B']],
      ['function_binding', ['C']],
      ['function_binding', undefined],
    ]);
  });

  it('indexes a class property arrow, with a tag above its decorators', () => {
    const src = ['class K {', '  // @usecase P@1.0.0', "  @Input()", '  handler = () => 1;', '  plain = 5;', '}', ''].join('\n');
    const result = kinds(src);
    expect(result).toContainEqual(['field_function', ['P']]);
    expect(result.filter((r) => r[0] === 'field_function')).toHaveLength(1);
  });

  it('does not leak a previous declaration tag onto the next binding', () => {
    const src = ['// @usecase First@1.0.0', 'const first = () => 1;', '', 'const second = () => 2;', ''].join('\n');
    expect(kinds(src)).toEqual([
      ['function_binding', ['First']],
      ['function_binding', undefined],
    ]);
  });

  it('a multi-declarator statement shares one declaration; non-function bindings are ignored', () => {
    const src = ['// @usecase M@1.0.0', 'const x = 1, y = () => 2;', 'const z = 3;', ''].join('\n');
    expect(kinds(src)).toEqual([['function_binding', ['M']]]);
  });

  it('keeps existing kinds alongside the extra ones', () => {
    const src = 'function f() {}\nconst g = () => 1;\nclass C { m() {} }\n';
    expect(kinds(src).map((k) => k[0]).sort()).toEqual(['class_declaration', 'function_binding', 'function_declaration', 'method_definition']);
  });
});

