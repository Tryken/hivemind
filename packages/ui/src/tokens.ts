import raw from '../../../design/tokens.json';

/** Shape of design/tokens.json (Design System artifact export). */
export type ThemedValue = string | Record<string, string>;
export interface Token {
  name: string;
  value: ThemedValue;
  usage?: string;
}
export interface TypeStyle {
  name: string;
  fontSize: string;
  lineHeight: string;
  fontWeight: number;
  letterSpacing?: string;
}
export interface DesignTokens {
  name: string;
  color: { themes: { id: string; name: string }[]; tokens: Token[] };
  type: { families: Record<string, string>; groups: { name: string; family: string; styles: TypeStyle[] }[] };
  spacing: { tokens: Token[] };
  radius: { tokens: Token[] };
  shadow: { tokens: Token[] };
  duration: { tokens: Token[] };
  easing: { tokens: Token[] };
}

export const tokens = raw as DesignTokens;

/** Layout sizes not in design/tokens.json (Canvas „Hivemind Seiten“): sidebar widths. */
export const LAYOUT = { 'sidebar-width': '256px', 'sidebar-width-collapsed': '56px' } as const;
export const THEMES = tokens.color.themes.map((t) => t.id);
export type ThemeId = 'dark' | 'light';

/** CSS custom property reference for a token name. */
export const cssVar = (name: string): string => `var(--${name})`;

/** Value of a token for one theme; a missing theme falls back to the first theme. */
export function valueFor(token: Token, theme: string, fallbackTheme: string): string {
  if (typeof token.value === 'string') return token.value;
  return token.value[theme] ?? token.value[fallbackTheme] ?? '';
}
