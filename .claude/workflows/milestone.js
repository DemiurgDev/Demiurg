export const meta = {
  name: 'milestone',
  description: 'Implement one Demiurg roadmap milestone: build from its brief, verify adversarially, review, fix',
  whenToUse: 'Pass a milestone id from docs/ROADMAP.md as args, e.g. "M3" or {"id":"M3","notes":"owner approved the Electron download"}',
  phases: [
    { title: 'Build', detail: 'one agent implements the brief' },
    { title: 'Verify', detail: 'independent verification against the brief, plus a read-only review' },
    { title: 'Fix', detail: 'repair confirmed findings, then re-check' },
  ],
}

// Ein Meilenstein = eine Brief-Datei unter docs/milestones/. Der Workflow liest sie nicht selbst
// (kein Dateizugriff im Skript); die Agenten bekommen nur den Pfad.
const a = typeof args === 'string' ? { id: args } : args || {}
const id = String(a.id || '').trim().toUpperCase()
if (!/^M\d+$/.test(id)) throw new Error('milestone workflow: pass a milestone id such as "M3"')
const brief = `docs/milestones/${id}.md`
const notes = a.notes ? `\nAdditional instructions from the owner for this run:\n${a.notes}\n` : ''

const RULES = `The project rules are in AGENTS.md (already loaded for you). The ones that matter most here: never touch the owner's Obsidian vault; never change calibrated model constants; work cheaply (code map and model CLI instead of reading whole files, "npm run -s check -- --fast" after edits); do not commit, stash, reset or otherwise change git state; do not download large binaries or datasets. If the brief needs an owner approval that the additional instructions do not grant, stop and report instead of proceeding.`

const FINDINGS = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['pass', 'fail'] },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['blocker', 'major', 'minor', 'nit'] },
          file: { type: 'string', description: 'path:line, or "-" when not tied to a file' },
          summary: { type: 'string' },
          evidence: { type: 'string', description: 'what you ran or read, and what happened' },
        },
        required: ['severity', 'file', 'summary', 'evidence'],
      },
    },
    notes: { type: 'string', description: 'at most 5 lines: measured times, sizes, anything the owner must know' },
  },
  required: ['verdict', 'findings'],
}

phase('Build')
const build = await agent(
  `Implement milestone ${id} of the Demiurg roadmap. Your brief is ${brief}: read it first (only this milestone file, plus the sections of docs/ARCHITECTURE.md it relies on). ${RULES}${notes}
Work in small steps and keep the app working. Stay inside the brief: what it does not ask for is out of scope; note it instead of doing it. When the deliverable is complete, run the brief's verification yourself and then "npm run -s check -- --full".
Your final message is your return value (at most 20 lines): what you built (files), how each verification item was proven (command and result), deviations from the brief and why, known gaps.`,
  { label: `build:${id}`, phase: 'Build' },
)
if (!build) throw new Error(`milestone ${id}: the build agent returned nothing`)

phase('Verify')
const [verify, review] = await parallel([
  () =>
    agent(
      `You are the independent verifier for milestone ${id} of the Demiurg roadmap. You did not build it. Be adversarial: your goal is to find what is broken, missing or misleading, not to confirm. ${RULES}
Brief: ${brief} (read it). The builder's report, which you must not trust:
---
${build}
---
Do this: (1) run "npm run -s check -- --full"; (2) re-run every item under "Verification" in the brief yourself; (3) try to break it: edge cases, failure paths, the limits named in the brief; (4) "git status --short" and "git diff --stat": did anything change that the brief does not cover, are temp files left behind? Do not fix anything; temporary probe files are allowed only if you delete them again. Report every defect as a finding with evidence.`,
      { label: `verify:${id}`, phase: 'Verify', schema: FINDINGS },
    ),
  () =>
    agent(
      `You are reviewing the code changes of milestone ${id} of the Demiurg roadmap ("git diff" plus the untracked files shown by "git status --short") against its brief ${brief} and docs/ARCHITECTURE.md. Read-only: do not edit files and do not run the build or the smoke test (another agent is running them right now); unit tests and the model CLI are fine.
Look for: correctness bugs; physics or numerics errors and silent changes to calibrated behaviour; violations of the module boundaries; user-visible text that bypasses the language rule in AGENTS.md; missing or misleading statements of assumptions and limits; code that will be expensive for the next agent (files over about 300 lines, no contract header, dead code); tests that cannot fail. Report only findings you confirmed in the code, each with path:line and a concrete failure scenario as evidence. No style nits unless they hide a defect.`,
      { label: `review:${id}`, phase: 'Verify', schema: FINDINGS },
    ),
])

const findings = [...((verify && verify.findings) || []), ...((review && review.findings) || [])].filter(
  (f) => f.severity !== 'nit',
)
log(`${id}: verifier ${verify ? verify.verdict : 'no verdict'}, review ${review ? review.verdict : 'no verdict'}, ${findings.length} findings to fix`)

let fix = null
if (findings.length) {
  phase('Fix')
  fix = await agent(
    `Milestone ${id} of the Demiurg roadmap (brief: ${brief}) was built and then checked by two independent agents. Handle each finding below: confirm it first; fix it if it is real; if it is wrong, say why instead of changing code. Then run the brief's verification again and "npm run -s check -- --full". ${RULES}${notes}
Findings:
${JSON.stringify(findings, null, 1)}
Your final message is your return value (at most 15 lines): per finding "fixed" or "rejected: reason", then the result of the final check.`,
    { label: `fix:${id}`, phase: 'Fix' },
  )
}

return {
  id,
  build,
  verdict: verify ? verify.verdict : 'no verdict',
  verifierNotes: verify && verify.notes,
  findings,
  fix,
}
