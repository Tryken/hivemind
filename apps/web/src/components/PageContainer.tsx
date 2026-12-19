import type { ReactNode } from 'react';

/** Eine Breiten-Regel für alle Seiten: schmal 720 px (Formulare), breit 1080 px (Listen/Tabellen). */
export const PAGE_WIDTH = { narrow: 'max-w-[720px]', wide: 'max-w-[1080px]' } as const;

export function PageContainer({
  width = 'narrow',
  className = '',
  children,
}: {
  width?: keyof typeof PAGE_WIDTH;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`mx-auto flex w-full min-w-0 ${PAGE_WIDTH[width]} flex-col ${/\bgap-/.test(className) ? '' : 'gap-4'} px-4 py-6 md:px-6 md:py-8 ${className}`}>{children}</div>
  );
}
