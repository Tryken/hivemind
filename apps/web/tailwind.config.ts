import type { Config } from 'tailwindcss';
import { preset } from '@ab/ui/tailwind-preset';

export default {
  presets: [preset as Partial<Config>],
  content: ['index.html', 'src/**/*.{ts,tsx}'],
} satisfies Config;
