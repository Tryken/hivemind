# Start-Prompt für die erste Claude-Code-Session

(In leerem Repo-Ordner, nachdem dieses Kit hineinkopiert wurde.)

```
Read CLAUDE.md. Then read docs/roadmap.md section M0 and docs/progress.md only.
Goal: complete M0 of the Agenten-Board (spec: docs/spec.md, IDs only on demand).
Constraints: token-lean. No exploration beyond what M0 needs. Plan ≤8 bullets, then build.
Use design/tokens.json to generate packages/ui (Tailwind theme + CSS vars, dark default, light via data-theme).
Verify with the test-runner subagent. When M0 DoD is met, tick items and run /wrap.
```

## Jede weitere Session

```
/next
```

Am Ende: `/wrap`. Neue Session statt langer Session, sobald ein Roadmap-Punkt fertig ist (`/clear`).

## Tipps zum Sparen

- Pro Session ein Roadmap-Punkt, dann `/clear`. Der Stand steht in `docs/progress.md`.
- Tests laufen im `test-runner` (Haiku), der nur Fehler meldet.
- CodeGraph ab M0 einrichten: `npm i -g @colbymchenry/codegraph`, `codegraph install`, `codegraph init`.
- Großes vorher planen lassen (Plan Mode), dann umsetzen.
