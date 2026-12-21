import { indexFileDeclarations } from '../ast-impact-index';

describe('ast-impact-index: decorated exported class', () => {
  it('attaches a comment above the class decorators to the class', () => {
    const src = [
      '/**',
      ' * @usecase ClassUseCase@1.0.0',
      ' */',
      "@Controller('x')",
      'export class C {',
      '  m() {}',
      '}',
      '',
    ].join('\n');
    const decls = indexFileDeclarations('x.ts', src)!;
    const cls = decls.find((d) => d.kind === 'class_declaration')!;
    expect(cls.useCaseNames).toEqual(['ClassUseCase']);
  });
});

