import { type DesignTokens, LAYOUT, valueFor } from './tokens';

/** Compiles tokens.json into CSS custom properties: first theme on :root, others on [data-theme]. */
export function toCss(t: DesignTokens): string {
  const [first, ...rest] = t.color.themes.map((x) => x.id);
  if (!first) throw new Error('tokens.json defines no theme');
  const themed = [...t.color.tokens, ...t.shadow.tokens];
  const block = (selector: string, theme: string) =>
    [`${selector} {`, ...themed.map((tok) => `  --${tok.name}: ${valueFor(tok, theme, first)};`), '}'].join('\n');

  const flat = [...t.spacing.tokens, ...t.radius.tokens, ...t.duration.tokens, ...t.easing.tokens]
    .map((tok) => `  --${tok.name}: ${tok.value as string};`)
    .concat(Object.entries(t.type.families).map(([k, v]) => `  --font-${k}: ${v};`))
    .concat(Object.entries(LAYOUT).map(([k, v]) => `  --${k}: ${v};`));

  const styles = t.type.groups.flatMap((g) =>
    g.styles.map((s) => {
      const parts = [
        `font-family: var(--font-${g.family})`,
        `font-size: ${s.fontSize}`,
        `line-height: ${s.lineHeight}`,
        `font-weight: ${s.fontWeight}`,
      ];
      if (s.letterSpacing) parts.push(`letter-spacing: ${s.letterSpacing}`);
      return `.${s.name} { ${parts.join('; ')}; }`;
    }),
  );

  return [
    `/* ${t.name} — generated from design/tokens.json by packages/ui/scripts/gen-tokens.ts. Do not edit. */`,
    block(`:root, [data-theme="${first}"]`, first),
    ...rest.map((id) => block(`[data-theme="${id}"]`, id)),
    [':root {', ...flat, '}'].join('\n'),
    ...styles,
    '',
  ].join('\n');
}
