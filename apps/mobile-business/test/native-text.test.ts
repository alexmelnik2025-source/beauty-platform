import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

const sources = [join(__dirname, '../src'), join(__dirname, '../../mobile-client/src')].flatMap(
  (dir) =>
    readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx') && !file.endsWith('.web.tsx'))
      .map((file) => join(dir, file)),
);

/** Literal text, even one space, that has no Text element around it: an error on a phone. */
function strayText(name: string, code: string) {
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  function visit(node: ts.Node, inText: boolean) {
    if (ts.isJsxElement(node))
      inText ||= /Text|Heading|^style$/.test(node.openingElement.tagName.getText());
    if (!inText && (ts.isJsxElement(node) || ts.isJsxFragment(node)))
      for (const child of node.children) {
        const literal = ts.isJsxExpression(child) ? child.expression : undefined;
        if (
          (ts.isJsxText(child) && child.text.trim()) ||
          (literal && (ts.isStringLiteralLike(literal) || ts.isTemplateExpression(literal)))
        ) {
          const { line } = file.getLineAndCharacterOfPosition(child.getStart());
          found.push(`${name}:${line + 1}`);
        }
      }
    ts.forEachChild(node, (child) => visit(child, inText));
  }
  visit(file, false);
  return found;
}

it('recognises text outside a Text element', () => {
  expect(strayText('a.tsx', "const a = <>{' '}<View /></>;")).toEqual(['a.tsx:1']);
  expect(strayText('b.tsx', "const b = <View><Text>x{' '}</Text></View>;")).toEqual([]);
});

it('keeps all literal text of both apps inside Text elements', () => {
  expect(sources.length).toBeGreaterThan(100);
  expect(sources.flatMap((file) => strayText(file, readFileSync(file, 'utf8')))).toEqual([]);
}, 60_000);
