import { tokens, cssVar } from './tokens';

type Scale = Record<string, string>;
const byName = (list: { name: string }[], strip = ''): Scale =>
  Object.fromEntries(list.map((t) => [t.name.replace(strip, ''), cssVar(t.name)]));

/** Tailwind preset: every utility resolves to a token CSS variable, so themes switch via data-theme. */
export const preset = {
  darkMode: ['selector', '[data-theme="dark"]'],
  theme: {
    colors: { ...byName(tokens.color.tokens), transparent: 'transparent', current: 'currentColor' } as Scale,
    spacing: { 0: '0', px: '1px', ...byName(tokens.spacing.tokens, 'space-') } as Scale,
    borderRadius: { none: '0', ...byName(tokens.radius.tokens, 'radius-') } as Scale,
    boxShadow: { none: 'none', ...byName(tokens.shadow.tokens, 'shadow-') } as Scale,
    fontFamily: Object.fromEntries(Object.keys(tokens.type.families).map((k) => [k, cssVar(`font-${k}`)])),
    extend: {
      transitionDuration: byName(tokens.duration.tokens, 'duration-'),
      transitionTimingFunction: byName(tokens.easing.tokens, 'ease-'),
    },
  },
};
export default preset;
