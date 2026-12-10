# Design source
Live reference (components, previews): https://claude.ai/artifact/VtbFCtqW7KAJKALbt7AKFe
- `tokens.json` source of truth (themes dark|light, type, spacing, radius, shadow, duration, easing) → generate Tailwind theme + CSS vars in `packages/ui`.
- `tokens.css` compiled vars (`--accent`, `--surface`…), `data-theme` on `<html>`.
- `reference-components.css` reference styles of the 31 components (prefix `ab-`); port to React/shadcn, don't ship as is.
Rules: one accent (`accent`, text on it `on-accent`); status colors only with word/icon; Geist + Geist Mono; motion via `duration-*` / `ease-*`.
