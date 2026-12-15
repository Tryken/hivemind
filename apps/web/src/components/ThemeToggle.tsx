import { useEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { applyTheme, readStoredMode, type ThemeMode } from '../theme';

const OPTIONS: { value: ThemeMode; label: string; icon: typeof Sun }[] = [
  { value: 'dark', label: 'Dunkel', icon: Moon },
  { value: 'light', label: 'Hell', icon: Sun },
  { value: 'system', label: 'System', icon: Monitor },
];

export function ThemeToggle() {
  const [mode, setMode] = useState<ThemeMode>(() => readStoredMode(globalThis.localStorage));
  useEffect(() => applyTheme(mode), [mode]);
  const index = OPTIONS.findIndex((o) => o.value === mode);

  return (
    <div
      role="radiogroup"
      aria-label="Design"
      className="relative inline-grid grid-cols-3 rounded-md border border-line bg-surface-sunken p-[3px]"
    >
      <span
        aria-hidden
        className="absolute inset-y-[3px] left-[3px] w-[calc((100%-6px)/3)] rounded-sm bg-surface-raised shadow-card transition-transform duration-base ease-spring"
        style={{ transform: `translateX(${index * 100}%)` }}
      />
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={mode === o.value}
          onClick={() => setMode(o.value)}
          aria-label={o.label}
          title={o.label}
          className="relative inline-flex h-7 items-center justify-center px-2 text-[13px] font-medium text-ink-muted transition-colors duration-fast hover:text-ink aria-checked:text-ink sm:px-3"
        >
          <o.icon size={14} className="sm:hidden" aria-hidden />
          <span className="hidden sm:inline">{o.label}</span>
        </button>
      ))}
    </div>
  );
}
