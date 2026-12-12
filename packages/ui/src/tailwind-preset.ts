import { tokens, cssVar } from './tokens';

type Scale = Record<string, string>;
const byName = (list: { name: string }[], strip = ''): Scale =>
  Object.fromEntries(list.map((t) => [t.name.replace(strip, ''), cssVar(t.name)]));

/**
 * Tailwind preset: colours, radii, shadows, motion resolve to token CSS variables, so themes switch via data-theme.
 * Spacing keeps Tailwind's 4px scale, which equals the space-* tokens (1 = 4px … 8 = 32px) and also covers sizes.
 */
export const preset = {
  darkMode: ['selector', '[data-theme="dark"]'] as ['selector', string],
  theme: {
    colors: { ...byName(tokens.color.tokens), transparent: 'transparent', current: 'currentColor' } as Scale,
    borderRadius: { none: '0', ...byName(tokens.radius.tokens, 'radius-') } as Scale,
    boxShadow: { none: 'none', ...byName(tokens.shadow.tokens, 'shadow-') } as Scale,
    fontFamily: Object.fromEntries(Object.keys(tokens.type.families).map((k) => [k, cssVar(`font-${k}`)])),
    extend: {
      width: { sidebar: cssVar('sidebar-width'), 'sidebar-collapsed': cssVar('sidebar-width-collapsed') },
      spacing: { sidebar: cssVar('sidebar-width'), 'sidebar-collapsed': cssVar('sidebar-width-collapsed') },
      transitionDuration: byName(tokens.duration.tokens, 'duration-'),
      transitionTimingFunction: byName(tokens.easing.tokens, 'ease-'),
    },
  },
};
export default preset;
