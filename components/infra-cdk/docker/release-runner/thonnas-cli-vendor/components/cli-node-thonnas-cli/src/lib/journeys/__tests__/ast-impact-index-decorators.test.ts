import { indexFileDeclarations } from '../ast-impact-index';

// FEAT-015: /derive-journeys places the tag comment above a member's decorators (the conventional position)
describe('ast-impact-index: comment above decorators', () => {
  it('attaches a leading @usecase comment to a decorated method', () => {
    const src = [
      "@Controller('x')",
      'export class C {',
      '  /**',
      '   * @intent Redeem points',
      '   * @usecase LoyaltyRedeem@1.0.0 [uuid] @action redeem',
      '   */',
      "  @Post(':id')",
      "  @UseGuards(G)",
      '  redeem() {}',
      '}',
      '',
    ].join('\n');
    const decls = indexFileDeclarations('x.ts', src)!;
    const method = decls.find((d) => d.kind === 'method_definition')!;
    expect(method.useCaseNames).toEqual(['LoyaltyRedeem']);
  });

  it('does not leak a tag from a previous method onto a decorated method that has none', () => {
    const src = [
      'export class C {',
      '  // @usecase First@1.0.0',
      '  first() {}',
      '',
      "  @Get('b')",
      '  second() {}',
      '}',
      '',
    ].join('\n');
    const decls = indexFileDeclarations('x.ts', src)!;
    const second = decls.filter((d) => d.kind === 'method_definition')[1];
    expect(second.useCaseNames).toBeUndefined();
  });

  it('still attaches a comment placed between the decorator and the method', () => {
    const src = ["export class C {", "  @Get('b')", '  // @usecase Between@1.0.0', '  m() {}', '}', ''].join('\n');
    const m = indexFileDeclarations('x.ts', src)!.find((d) => d.kind === 'method_definition')!;
    expect(m.useCaseNames).toEqual(['Between']);
  });
});

