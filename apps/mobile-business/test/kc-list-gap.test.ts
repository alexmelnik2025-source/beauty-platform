import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const src = join(__dirname, '../src');
const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx'));

/** The container style of every list, with `styles.x` replaced by its definition in the file. */
function containers(text: string) {
  return [...text.matchAll(/<(?:FlatList|SectionList|VirtualizedList)\b/g)].map(({ index }) => {
    const list = text.slice(index);
    // The properties of the list end before its first nested element closes the tag.
    const style = /^\s*contentContainerStyle=\{(.+)\}$/m.exec(list.slice(0, 1500))?.[1] ?? '';
    return style.replace(/\b(?:styles|s)\.(\w+)/g, (_, name: string) => {
      const rule = new RegExp(`^  ${name}: \\{[^}]*\\}`, 'm').exec(text)?.[0];
      if (!rule) throw new Error('Unknown style: ' + name);
      return rule;
    });
  });
}

// A gap of the container belongs to no row: when the edge of the drawn part falls there,
// the list draws all its rows at once. See src/listGap.tsx.
it('keeps the space between the rows of every list inside the rows', () => {
  const found = files.flatMap((file) =>
    containers(readFileSync(join(src, file), 'utf8')).map((style) => ({ file, style })),
  );
  expect(found.length).toBeGreaterThan(10);
  expect(found.filter(({ style }) => /\b(?:gap|rowGap)\b/.test(style))).toEqual([]);
});
