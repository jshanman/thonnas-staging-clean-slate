import { indexFileDeclarations, AstImpactIndex } from '../ast-impact-index';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';

describe('ast-impact-index', () => {
  describe('indexFileDeclarations', () => {
    it('extracts function/class/method declarations', () => {
      const src = `function foo() {}\nclass Bar {\n  method() {}\n}\n`;
      const decls = indexFileDeclarations('x.ts', src);
      expect(decls).not.toBeNull();
      expect(decls!.map((d) => d.kind).sort()).toEqual(
        ['class_declaration', 'function_declaration', 'method_definition'].sort(),
      );
    });

    it('attaches a leading @usecase annotation to a declaration', () => {
      const src = `// @usecase MyUseCase@1.0.0\nfunction foo() {}\n`;
      const decls = indexFileDeclarations('x.ts', src);
      expect(decls![0].useCaseNames).toEqual(['MyUseCase']);
    });

    it('attaches an annotation through an export_statement wrapper', () => {
      const src = `// @usecase MyUseCase@1.0.0\nexport function foo() {}\n`;
      const decls = indexFileDeclarations('x.ts', src);
      expect(decls![0].useCaseNames).toEqual(['MyUseCase']);
    });

    it('does not leak a preceding declaration\'s annotation onto the next declaration', () => {
      const src = `// @usecase FirstUseCase@1.0.0\nfunction first() {}\n\nfunction second() {}\n`;
      const decls = indexFileDeclarations('x.ts', src);
      const second = decls!.find((d) => d.startLine > 2);
      expect(second!.useCaseNames).toBeUndefined();
    });

    it('collects multiple @usecase tags from the same leading comment block (AC-17.2)', () => {
      const src = `/** @usecase FirstUseCase@1.0.0 @usecase SecondUseCase@2.0.0 */\nfunction foo() {}\n`;
      const decls = indexFileDeclarations('x.ts', src);
      expect(decls![0].useCaseNames).toEqual(['FirstUseCase', 'SecondUseCase']);
    });

    it('returns null for an unsupported language (e.g. Go)', () => {
      expect(indexFileDeclarations('x.go', 'func main() {}')).toBeNull();
    });

    it('returns null for an unsupported language (e.g. Dart)', () => {
      expect(indexFileDeclarations('x.dart', 'void main() {}')).toBeNull();
    });
  });

  describe('AstImpactIndex caching', () => {
    let tmpFile: string;

    beforeEach(async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ast-index-'));
      tmpFile = path.join(dir, 'x.ts');
      await fs.writeFile(tmpFile, 'function foo() {}\n', 'utf8');
    });

    it('serves the same cached result across calls when the file is unchanged', async () => {
      // @intent fs-extra's readFile is non-configurable in this environment (jest.spyOn fails
      // with "Cannot redefine property") — test real caching behavior via reference identity
      // instead of a call-count spy
      const index = new AstImpactIndex();
      const first = await index.getDeclarations(tmpFile);
      const second = await index.getDeclarations(tmpFile);
      expect(second).toBe(first);
    });

    it('re-indexes when the file changes', async () => {
      const index = new AstImpactIndex();
      const first = await index.getDeclarations(tmpFile);
      await new Promise((resolve) => setTimeout(resolve, 20));
      await fs.writeFile(tmpFile, 'function foo() {}\nfunction bar() {}\n', 'utf8');
      const second = await index.getDeclarations(tmpFile);
      expect(second).not.toBe(first);
      expect(second).toHaveLength(2);
    });

    it('intersects changed-line ranges against declaration ranges', async () => {
      const index = new AstImpactIndex();
      const touched = await index.touchedDeclarations(tmpFile, [{ start: 1, end: 1 }]);
      expect(touched).toHaveLength(1);
      const untouched = await index.touchedDeclarations(tmpFile, [{ start: 5, end: 5 }]);
      expect(untouched).toHaveLength(0);
    });

    it('returns null/empty for a nonexistent file', async () => {
      const index = new AstImpactIndex();
      expect(await index.getDeclarations('/does/not/exist.ts')).toBeNull();
      expect(await index.touchedDeclarations('/does/not/exist.ts', [{ start: 1, end: 1 }])).toEqual([]);
    });
  });
});

