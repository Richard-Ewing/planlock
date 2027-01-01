import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { runCheck } from './check.mjs';
import { discoverRepository } from './discover.mjs';
import { approvePlan, readLockFile } from './lock.mjs';
import { readPlanFromRepo } from './plan.mjs';
import { generateReceipt } from './receipt.mjs';
import { ENGINEERING_PLAYBOOKS } from './strategy.mjs';
import { escapeHtml } from './utils.mjs';

const PLANLOCK_VERSION = JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')
).version;

function formatShortTime(iso) {
  if (!iso) return 'Not yet';
  try {
    const d = new Date(iso);
    return d.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function buildState(repoRoot) {
  const check = runCheck(repoRoot);
  const discovery = discoverRepository(repoRoot);
  const planRes = readPlanFromRepo(repoRoot);
  const lockRes = readLockFile(repoRoot);
  const { receipt, markdown } = generateReceipt(repoRoot, { checkResult: check });
  return {
    repoName: path.basename(path.resolve(repoRoot)),
    check,
    discovery,
    planText: planRes.exists ? planRes.plan.rawText : '',
    lockExists: lockRes.exists,
    activity: lockRes.exists && Array.isArray(lockRes.lock.activity) ? lockRes.lock.activity : [],
    receipt,
    receiptMarkdown: markdown,
  };
}

function renderFindingCard(f) {
  const isBlocked = f.severity === 'blocked';
  const isReopened = f.code === 'CHECKPOINT_REOPENED';
  const cardCls = isBlocked ? 'finding-err' : 'finding-warn';
  const pillCls = isBlocked ? 'pill-err' : 'pill-warn';
  const pillTxt = isBlocked ? 'Blocked' : isReopened ? 'Reopened' : 'Check needed';

  const directBlock =
    f.directFiles && f.directFiles.length > 0
      ? `<div class="f-meta"><strong>Direct plan files:</strong> <code>${escapeHtml(f.directFiles.join(', '))}</code></div>`
      : '';
  const inferredBlock =
    f.inferredFiles && f.inferredFiles.length > 0
      ? `<div class="f-meta"><strong>Connected imports (inferred):</strong> <code>${escapeHtml(f.inferredFiles.join(', '))}</code></div>`
      : '';

  return `
    <div class="finding-card ${cardCls}">
      <div class="finding-top">
        <strong>${escapeHtml(f.title)}</strong>
        <span class="status-pill ${pillCls}">${pillTxt}</span>
      </div>
      <div class="finding-detail">${escapeHtml(f.detail)}</div>
      ${directBlock}
      ${inferredBlock}
    </div>`;
}

function renderBoardHtml(state) {
  const { check, discovery, activity, receipt, receiptMarkdown, planText } = state;
  const isPass = check.status === 'PASS';
  const isWarn = check.status === 'WARN';
  const passPct = Math.round((check.passedChecks / Math.max(1, check.totalChecks)) * 100);
  const ringCircumference = 2 * Math.PI * 44;
  const ringOffset = ringCircumference * (1 - passPct / 100);
  const ringColor = isPass ? '#1E7A44' : isWarn ? '#D97706' : '#DC2626';

  const blockedFindings = (check.findings || []).filter((f) => f.severity === 'blocked');
  const reopenedFindings = (check.findings || []).filter((f) => f.code === 'CHECKPOINT_REOPENED');
  const driftFindings = (check.findings || []).filter(
    (f) => f.severity !== 'blocked' && f.code !== 'CHECKPOINT_REOPENED'
  );

  const statusPillClass = isPass ? 'pill-ok' : isWarn ? 'pill-warn' : 'pill-err';
  const statusPillText = isPass
    ? 'Verified'
    : isWarn
      ? `${check.warningCount} To Check`
      : `${check.blockedCount} Blocked`;

  const shipPillClass = isPass ? 'pill-ok' : isWarn ? 'pill-warn' : 'pill-err';
  const shipPillText = isPass ? 'Ready' : isWarn ? 'Review' : 'Hold';
  const shipSub = isPass
    ? 'Guardrails verified.'
    : isWarn
      ? `${check.warningCount} warning(s) to check.`
      : `Fix ${check.blockedCount} blocked item(s).`;

  const checkpoints = check.checkpoints || [];
  const passedCpCount = checkpoints.filter((c) => c.status === 'passed').length;
  const reopenedCpCount = checkpoints.filter((c) => c.status === 'reopened').length;

  const goalRows =
    check.goals.length > 0
      ? check.goals
          .map((g, idx) => {
            let badgeClass = 'pill-ok';
            let badgeLabel = 'On track';
            if (g.state === 'completed') {
              badgeClass = 'pill-ok';
              badgeLabel = 'Completed';
            } else if (g.state === 'check-needed') {
              badgeClass = 'pill-warn';
              badgeLabel = 'Check needed';
            } else if (g.state === 'blocked') {
              badgeClass = 'pill-err';
              badgeLabel = 'Blocked';
            }
            const filesNote =
              g.files.length > 0 ? `Linked to ${g.files.join(', ')}` : 'No code files linked yet';
            const typeTags = (g.engineeringTypes || [])
              .map((lbl) => `<span class="type-pill">${escapeHtml(lbl)}</span>`)
              .join('');
            const cpTotal = (g.checkpoints || []).length;
            const cpDone = (g.checkpoints || []).filter((c) => c.status === 'passed').length;
            const cpNote = cpTotal > 0 ? ` &middot; ${cpDone}/${cpTotal} checkpoints` : '';
            return `
              <div class="goal-row">
                <div class="goal-num">${idx + 1}</div>
                <div class="goal-body">
                  <div class="goal-title">${escapeHtml(g.title)}</div>
                  <div class="goal-sub">${escapeHtml(g.id)} &middot; ${escapeHtml(filesNote)}${cpNote}</div>
                  ${typeTags ? `<div class="type-row">${typeTags}</div>` : ''}
                </div>
                <span class="status-pill ${badgeClass}">${escapeHtml(badgeLabel)}</span>
              </div>`;
          })
          .join('')
      : `<div class="empty-note">No goals defined yet in roadmap/plan.md.</div>`;

  // Honest, explicit Evidence panel on PASS vs clearly separated Blocked & Reopened panels when issues exist
  const evidenceItemsHtml = [
    `Planlock SHA-256 baseline verified (${escapeHtml((check.planHash || '').slice(0, 10))})`,
    `Protected files unchanged (${check.protectedCount}/${check.protectedCount})`,
    `Test baselines intact (${check.testCount}/${check.testCount} sealed file${check.testCount === 1 ? '' : 's'})`,
    `Checkpoints verified (${passedCpCount}/${checkpoints.length} passed, ${reopenedCpCount} reopened)`,
    `Direct & connected plan drift: ${check.drift?.driftedGoals?.length || 0} goals drifted`,
  ]
    .map(
      (txt) => `
      <div class="chk-line">
        <span class="chk-dot ok">&#10003;</span>
        <span>${txt}</span>
      </div>`
    )
    .join('');

  const checkItemsHtml = check.checks
    .map(
      (c) => `
      <div class="chk-line">
        <span class="chk-dot ${c.passed ? 'ok' : 'bad'}">${c.passed ? '&#10003;' : '&times;'}</span>
        <span>${escapeHtml(c.label)}</span>
      </div>`
    )
    .join('');

  let resultsPanelHtml = '';
  if (check.findings.length === 0) {
    resultsPanelHtml = `
      <div class="pass-banner">
        <div class="pass-circle">&#10003;</div>
        <div>
          <div class="pass-heading">Guardrails verified (${check.passedChecks}/${check.totalChecks})</div>
          <div class="pass-sub">Verified in ${check.durationMs} ms with 0 LLM calls. Run your test runner (<code>npm test</code> / <code>pytest</code>) alongside Planlock for runtime proof.</div>
        </div>
      </div>
      <div class="chk-box">${evidenceItemsHtml}</div>`;
  } else {
    const blockedGroup =
      blockedFindings.length > 0
        ? `<div class="finding-group">
             <div class="fg-label fg-err">Blocked Actions (${blockedFindings.length}) &mdash; Stop and fix before shipping</div>
             ${blockedFindings.map(renderFindingCard).join('')}
           </div>`
        : '';
    const driftGroup =
      driftFindings.length > 0
        ? `<div class="finding-group">
             <div class="fg-label fg-warn">Plan Drift (${driftFindings.length}) &mdash; Review affected code</div>
             ${driftFindings.map(renderFindingCard).join('')}
           </div>`
        : '';
    const reopenedGroup =
      reopenedFindings.length > 0
        ? `<div class="finding-group">
             <div class="fg-label fg-reopen">Reopened Checkpoints (${reopenedFindings.length}) &mdash; Previously passed work invalidated by change</div>
             ${reopenedFindings.map(renderFindingCard).join('')}
           </div>`
        : '';
    resultsPanelHtml = `${blockedGroup}${driftGroup}${reopenedGroup}<div class="chk-box">${checkItemsHtml}</div>`;
  }

  // Replace HTML &mdash; entity with safe plain ASCII "--" for strict zero-unicode-dash consistency
  resultsPanelHtml = resultsPanelHtml.replace(/&mdash;/g, '--');

  const reworkRailHtml =
    check.findings.length > 0
      ? `
      <div class="card">
        <div class="card-head">
          <h2>What Happens Next (Closed-Loop Rework)</h2>
          <span class="status-pill pill-warn">Max 3 retries before human escalation</span>
        </div>
        <div class="rework-rail">
          <div class="rw-step"><strong>1. Detect</strong><span>Planlock flags blocked edits, drift, or reopened checks</span></div>
          <div class="rw-arr">&rarr;</div>
          <div class="rw-step"><strong>2. Revert Or Rework</strong><span>AI fixes root bug instead of weakening tests</span></div>
          <div class="rw-arr">&rarr;</div>
          <div class="rw-step"><strong>3. Retest</strong><span>Re-run <code>planlock check</code> and project test suite</span></div>
          <div class="rw-arr">&rarr;</div>
          <div class="rw-step"><strong>4. Verify &amp; Ship</strong><span>Run <code>planlock ship</code> for unified PR receipt</span></div>
        </div>
      </div>`
      : `
      <div class="card">
        <div class="card-head">
          <h2>Launch Receipt Evidence</h2>
          <button class="card-link" onclick="switchTab('receipt')">View Full Receipt &rarr;</button>
        </div>
        <div class="evidence-strip">
          <button class="ev-tile" onclick="switchTab('plan')"><strong>Plan &amp; Goals</strong><span>${check.goals.length} locked goals</span></button>
          <button class="ev-tile" onclick="switchTab('strategy')"><strong>Strategy</strong><span>Per-goal &amp; task rules</span></button>
          <button class="ev-tile" onclick="switchTab('strategy')"><strong>Checkpoints</strong><span>${passedCpCount}/${checkpoints.length} verified</span></button>
          <button class="ev-tile" onclick="switchTab('check')"><strong>Protected &amp; Tests</strong><span>${check.protectedCount} ${check.protectedCount === 1 ? 'file' : 'files'} &middot; ${check.testCount} ${check.testCount === 1 ? 'test' : 'tests'}</span></button>
          <button class="ev-tile" onclick="switchTab('receipt')"><strong>Receipt SHA-256</strong><span>${escapeHtml(receipt.receiptHash.slice(0, 12))}</span></button>
        </div>
      </div>`;

  const activityRows =
    activity.length > 0
      ? activity
          .slice(0, 4)
          .map((a) => {
            const dotCls = a.kind === 'blocked' ? 'bad' : a.kind === 'warn' ? 'warn' : 'ok';
            const sym = a.kind === 'blocked' ? '!' : a.kind === 'warn' ? '!' : '&#10003;';
            return `
              <div class="act-row">
                <span class="chk-dot ${dotCls}">${sym}</span>
                <div class="act-body">
                  <div class="act-title">${escapeHtml(a.label)}</div>
                  <div class="act-sub">${escapeHtml(a.detail)}</div>
                </div>
                <span class="act-time">${escapeHtml(formatShortTime(a.at).split(',').pop()?.trim() || '')}</span>
              </div>`;
          })
          .join('')
      : `<div class="empty-note">Run "planlock approve" or "planlock check" to record activity.</div>`;

  const protectedBadges =
    check.protectedFiles && check.protectedFiles.length > 0
      ? check.protectedFiles.map((f) => `<span class="file-chip">${escapeHtml(f)}</span>`).join('')
      : `<span class="empty-note">No protected files listed yet.</span>`;

  const stackBadges =
    discovery.stack && discovery.stack.length > 0
      ? discovery.stack.map((s) => `<span class="file-chip">${escapeHtml(s)}</span>`).join('')
      : `<span class="file-chip">Plain Git Repository (${discovery.sourceFileCount} source files)</span>`;

  // Master-Detail Strategy Tab (Panel 2): Left clickable goals list + Right explainable "Why" cards & expandable tasks/checkpoints
  const strategyById = new Map((check.strategy?.goals || []).map((sg) => [sg.id, sg]));
  const defaultSelectedGoalId =
    check.goals.find((g) => g.tasks && g.tasks.length > 1)?.id || check.goals[0]?.id || '';

  const goalSidebarHtml = check.goals
    .map((g) => {
      const activeCls = g.id === defaultSelectedGoalId ? 'active' : '';
      let bCls = 'pill-ok';
      let bTxt = 'On track';
      if (g.state === 'completed') {
        bCls = 'pill-ok';
        bTxt = 'Completed';
      } else if (g.state === 'check-needed') {
        bCls = 'pill-warn';
        bTxt = 'Check needed';
      } else if (g.state === 'blocked') {
        bCls = 'pill-err';
        bTxt = 'Blocked';
      }
      return `
        <button class="goal-pick ${activeCls}" data-goal="${escapeHtml(g.id)}">
          <div class="gp-top">
            <span class="gp-id">${escapeHtml(g.id)}</span>
            <span class="status-pill ${bCls}">${escapeHtml(bTxt)}</span>
          </div>
          <div class="gp-title">${escapeHtml(g.title)}</div>
          <div class="gp-meta">${(g.tasks || []).length} task(s) &middot; ${(g.checkpoints || []).length} checkpoint(s)</div>
        </button>`;
    })
    .join('');

  const goalDetailPanelsHtml = check.goals
    .map((g) => {
      const sg = strategyById.get(g.id);
      const activeCls = g.id === defaultSelectedGoalId ? 'active' : '';
      const pbIds = [
        ...new Set([
          ...(sg?.strategy?.playbookIds || []),
          ...(g.tasks || []).flatMap((t) => t.strategy?.playbookIds || []),
        ]),
      ];

      const whyCardsHtml = pbIds
        .map((id) => {
          const pb = ENGINEERING_PLAYBOOKS[id];
          if (!pb) return '';
          return `
            <div class="why-card">
              <div class="why-title">${escapeHtml(pb.label)}</div>
              <div class="why-body">${escapeHtml(pb.summary)}</div>
              <div class="why-risk"><strong>If skipped:</strong> ${escapeHtml(pb.riskIfSkipped)}</div>
              <div class="why-disc">${pb.disciplines.map((d) => `<span class="disc-chip">${escapeHtml(d)}</span>`).join('')}</div>
            </div>`;
        })
        .join('');

      const tasksAccordionHtml =
        g.tasks && g.tasks.length > 0
          ? g.tasks
              .map((t) => {
                const tLabels = (t.strategy?.labels || [])
                  .map((l) => `<span class="type-pill">${escapeHtml(l)}</span>`)
                  .join('');
                const tFiles =
                  t.files && t.files.length > 0 ? t.files.join(', ') : g.files.join(', ') || 'None mapped';
                const tWhy = (t.strategy?.rationale || []).join(' ');
                const tChecks = (t.strategy?.suggestedCheckpoints || [])
                  .map((sc) => `<li>${escapeHtml(sc.title)} (<code>${escapeHtml(sc.verify)}</code>)</li>`)
                  .join('');
                return `
                  <details class="plan-acc" open>
                    <summary>
                      <span class="acc-left"><strong>${escapeHtml(t.id)}</strong> ${escapeHtml(t.title)}</span>
                      <span class="type-row" style="margin-top:0">${tLabels}</span>
                    </summary>
                    <div class="acc-body">
                      <div><strong>Mapped files:</strong> <code>${escapeHtml(tFiles)}</code></div>
                      <div><strong>Why these checks apply:</strong> ${escapeHtml(tWhy)}</div>
                      ${tChecks ? `<div><strong>Definition of done:</strong><ul class="acc-ul">${tChecks}</ul></div>` : ''}
                    </div>
                  </details>`;
              })
              .join('')
          : `<div class="empty-note">No sub-tasks defined under ${escapeHtml(g.id)} yet. Add <code>- Task [${escapeHtml(g.id)}-T1]: ...</code> inside roadmap/plan.md.</div>`;

      const cpRowsHtml = (g.checkpoints || [])
        .map((cp) => {
          const cls =
            cp.status === 'passed'
              ? 'pill-ok'
              : cp.status === 'escalated'
                ? 'pill-err'
                : cp.status === 'reopened' || cp.status === 'rework'
                  ? 'pill-warn'
                  : 'pill-info';
          const reasonNote = cp.reopenReason
            ? `<div class="cp-reason">Reopened: ${escapeHtml(cp.reopenReason)}</div>`
            : cp.escalationReason
              ? `<div class="cp-reason err">Escalated: ${escapeHtml(cp.escalationReason)}</div>`
              : '';
          return `
            <div class="strat-cp-row">
              <div>
                <strong>${escapeHtml(cp.id)}</strong> ${escapeHtml(cp.title)} <code>${escapeHtml(cp.verify)}</code>
                ${reasonNote}
              </div>
              <span class="status-pill ${cls}">${escapeHtml(cp.status)} (${cp.retries || 0}/${cp.maxRetries || 3})</span>
            </div>`;
        })
        .join('');

      return `
        <div class="goal-detail ${activeCls}" id="detail-${escapeHtml(g.id)}">
          <div class="gd-head">
            <div>
              <div class="gd-id">${escapeHtml(g.id)} &middot; Linked files: ${escapeHtml(g.files.join(', ') || 'None')}</div>
              <h3>${escapeHtml(g.title)}</h3>
            </div>
            <span class="status-pill pill-info">${pbIds.length} engineering playbook(s)</span>
          </div>
          <div class="gd-sec-title">Selected Engineering Types (Plain-English "Why")</div>
          <div class="why-grid">${whyCardsHtml}</div>
          <div class="gd-sec-title">Per-Task Plan &amp; Definition of Done (Click to Expand)</div>
          <div class="acc-list">${tasksAccordionHtml}</div>
          <div class="gd-sec-title">Checkpoints &amp; Change-Impact Reopening</div>
          <div class="strat-cp-list">${cpRowsHtml || '<div class="empty-note">No checkpoints yet.</div>'}</div>
        </div>`;
    })
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Planlock -- Local Board</title>
<style>
  :root {
    --paper: #F7F5EF;
    --card: #FFFFFF;
    --soft: #FAF9F5;
    --border: #E5E0D5;
    --border-strong: #D6D0C2;
    --ink: #1B1A17;
    --muted: #5C574E;
    --subtle: #7B7569;
    --olive: #193124;
    --olive-hover: #244533;
    --sand-active: #F5DEC0;
    --ok-bg: #EAF8EE;
    --ok-text: #166534;
    --ok-border: #BCE5C8;
    --warn-bg: #FFF7EB;
    --warn-text: #9A4A0A;
    --warn-border: #FCD9A8;
    --err-bg: #FEF2F2;
    --err-text: #991B1B;
    --err-border: #FECACA;
    --info-bg: #EEF4FF;
    --info-text: #1D4ED8;
    --info-border: #C7DBFF;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: var(--paper);
    color: var(--ink);
    font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    -webkit-font-smoothing: antialiased;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }
  .shell { display: grid; grid-template-columns: 224px 1fr; flex: 1; min-height: calc(100vh - 38px); }
  .sidebar {
    background: linear-gradient(180deg, #193124 0%, #1D3A2A 72%, #294B37 100%);
    color: #DCE8DF;
    padding: 22px 16px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .brand {
    display: flex; align-items: center; gap: 11px; padding: 2px 8px 18px;
    font-size: 19px; font-weight: 800; color: #FFFFFF; letter-spacing: -0.02em;
  }
  .nav { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
  .nav-btn {
    border: 0; background: transparent; color: #D2E1D6; font-family: inherit;
    font-size: 14.5px; font-weight: 600; padding: 10px 13px; border-radius: 10px;
    display: flex; align-items: center; gap: 11px; cursor: pointer; text-align: left;
  }
  .nav-btn:hover { background: rgba(255,255,255,0.08); color: #FFFFFF; }
  .nav-btn.active { background: var(--sand-active); color: var(--ink); font-weight: 700; }
  .side-foot { border-top: 1px solid rgba(255,255,255,0.14); padding-top: 14px; font-size: 12.5px; line-height: 1.45; color: #C7D9CC; }
  .side-foot strong { color: #FFFFFF; display: block; margin-bottom: 2px; }

  .main { padding: 24px 30px 26px; display: flex; flex-direction: column; gap: 18px; max-width: 1280px; width: 100%; }
  .top-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
  .top-row h1 { font-size: 29px; font-weight: 800; letter-spacing: -0.03em; color: var(--ink); }
  .top-row p { font-size: 14px; color: var(--muted); margin-top: 4px; max-width: 680px; }
  .top-actions { display: flex; align-items: center; gap: 10px; }
  .btn {
    font-family: inherit; font-size: 13.5px; font-weight: 650; border-radius: 10px;
    padding: 9px 16px; cursor: pointer; display: inline-flex; align-items: center; gap: 7px; text-decoration: none;
  }
  .btn-secondary { background: #FFFFFF; color: var(--ink); border: 1px solid var(--border-strong); }
  .btn-secondary:hover { background: var(--soft); }
  .btn-primary { background: var(--olive); color: #FFFFFF; border: 1px solid var(--olive); }
  .btn-primary:hover { background: var(--olive-hover); }

  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; }
  .kpi {
    background: var(--card); border: 1px solid var(--border); border-radius: 14px;
    padding: 14px 16px; display: flex; flex-direction: column; gap: 5px;
  }
  .kpi-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .kpi-title { font-size: 14px; font-weight: 750; color: var(--ink); }
  .kpi-sub { font-size: 12.5px; color: var(--muted); line-height: 1.35; }
  .kpi-meta { font-size: 12px; color: var(--subtle); font-weight: 500; }

  .status-pill { font-size: 11.5px; font-weight: 700; padding: 3px 10px; border-radius: 999px; white-space: nowrap; }
  .pill-ok { background: var(--ok-bg); color: var(--ok-text); border: 1px solid var(--ok-border); }
  .pill-warn { background: var(--warn-bg); color: var(--warn-text); border: 1px solid var(--warn-border); }
  .pill-err { background: var(--err-bg); color: var(--err-text); border: 1px solid var(--err-border); }
  .pill-info { background: var(--info-bg); color: var(--info-text); border: 1px solid var(--info-border); }

  .mid-grid { display: grid; grid-template-columns: 0.92fr 1.08fr; gap: 18px; }
  .card {
    background: var(--card); border: 1px solid var(--border); border-radius: 16px;
    padding: 18px 20px; display: flex; flex-direction: column; gap: 13px;
  }
  .card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .card-head h2 { font-size: 16px; font-weight: 750; letter-spacing: -0.015em; }
  .card-link { font-size: 12.5px; font-weight: 650; color: var(--olive); background: none; border: 0; cursor: pointer; }

  .goal-list { display: flex; flex-direction: column; gap: 10px; }
  .goal-row {
    display: flex; align-items: flex-start; gap: 12px; padding: 11px 12px;
    border: 1px solid var(--border); border-radius: 12px; background: var(--soft);
  }
  .goal-num {
    width: 26px; height: 26px; border-radius: 999px; background: var(--ok-bg); color: var(--ok-text);
    border: 1px solid var(--ok-border); font-size: 12px; font-weight: 800;
    display: flex; align-items: center; justify-content: center; flex-shrink: 0; margin-top: 2px;
  }
  .goal-body { flex: 1; min-width: 0; }
  .goal-title { font-size: 14px; font-weight: 700; color: var(--ink); }
  .goal-sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
  .type-row { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
  .type-pill {
    font-size: 10.5px; font-weight: 700; color: var(--olive);
    background: #ECF3EE; border: 1px solid #C8DDD0; border-radius: 6px; padding: 2px 7px;
  }

  .check-split { display: grid; grid-template-columns: 1fr 148px; gap: 16px; align-items: start; }
  .pass-banner { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
  .pass-circle {
    width: 38px; height: 38px; border-radius: 999px; background: #16A34A; color: #FFFFFF;
    font-size: 19px; font-weight: 800; display: flex; align-items: center; justify-content: center; flex-shrink: 0;
  }
  .pass-heading { font-size: 17px; font-weight: 800; color: var(--ink); }
  .pass-sub { font-size: 12.2px; color: var(--muted); margin-top: 3px; line-height: 1.4; }
  .pass-sub code { background: #F1EEE6; padding: 1px 5px; border-radius: 4px; font-size: 11px; }

  .chk-box {
    background: var(--soft); border: 1px solid var(--border); border-radius: 12px;
    padding: 12px 14px; display: flex; flex-direction: column; gap: 8px;
  }
  .chk-line { display: flex; align-items: center; gap: 9px; font-size: 12.8px; color: var(--ink); font-weight: 500; }
  .chk-dot {
    width: 19px; height: 19px; border-radius: 999px; display: inline-flex; align-items: center;
    justify-content: center; font-size: 11px; font-weight: 800; flex-shrink: 0;
  }
  .chk-dot.ok { background: #16A34A; color: #FFFFFF; }
  .chk-dot.warn { background: #D97706; color: #FFFFFF; }
  .chk-dot.bad { background: #DC2626; color: #FFFFFF; }

  .ring-wrap {
    border-left: 1px solid var(--border); padding-left: 14px;
    display: flex; flex-direction: column; align-items: center; text-align: center; gap: 6px;
  }
  .ring-title { font-size: 13px; font-weight: 700; color: var(--ink); }
  .ring-sub { font-size: 12px; font-weight: 650; }

  .finding-group { display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; }
  .fg-label {
    font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em;
    padding: 4px 10px; border-radius: 7px;
  }
  .fg-err { background: var(--err-bg); color: var(--err-text); }
  .fg-warn { background: var(--warn-bg); color: var(--warn-text); }
  .fg-reopen { background: #FEF3C7; color: #92400E; }

  .finding-card {
    border-radius: 11px; padding: 11px 13px; border: 1px solid var(--border);
    display: flex; flex-direction: column; gap: 5px;
  }
  .finding-err { background: #FFF9F8; border-left: 4px solid #DC2626; }
  .finding-warn { background: #FFFDF7; border-left: 4px solid #D97706; }
  .finding-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13.2px; }
  .finding-detail { font-size: 12.2px; color: var(--muted); line-height: 1.42; }
  .f-meta { font-size: 11.8px; color: var(--ink); }
  .f-meta code { background: #F1EEE6; padding: 1px 6px; border-radius: 5px; font-size: 11.2px; }

  .rework-rail { display: grid; grid-template-columns: 1fr 18px 1fr 18px 1fr 18px 1fr; gap: 8px; align-items: center; }
  .rw-step {
    background: var(--soft); border: 1px solid var(--border); border-radius: 11px;
    padding: 11px 12px; display: flex; flex-direction: column; gap: 3px; height: 100%;
  }
  .rw-step strong { font-size: 12.5px; color: var(--olive); }
  .rw-step span { font-size: 11.8px; color: var(--muted); line-height: 1.35; }
  .rw-step code { background: #EAE6DC; padding: 0 4px; border-radius: 4px; font-size: 11px; }
  .rw-arr { text-align: center; color: var(--subtle); font-weight: 700; }

  .evidence-strip { display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; }
  .ev-tile {
    border: 1px solid var(--border); background: var(--soft); border-radius: 11px;
    padding: 11px 12px; text-align: left; cursor: pointer; font-family: inherit;
    display: flex; flex-direction: column; gap: 3px;
  }
  .ev-tile:hover { border-color: var(--olive); background: #FFFFFF; }
  .ev-tile strong { font-size: 12.5px; color: var(--ink); }
  .ev-tile span { font-size: 11.5px; color: var(--muted); }

  /* Strategy Master-Detail Tab */
  .strat-grid { display: grid; grid-template-columns: 310px 1fr; gap: 18px; align-items: start; }
  .goal-picker { display: flex; flex-direction: column; gap: 10px; }
  .goal-pick {
    border: 1px solid var(--border); background: #FFFFFF; border-radius: 13px;
    padding: 13px 14px; text-align: left; cursor: pointer; font-family: inherit;
    display: flex; flex-direction: column; gap: 6px;
  }
  .goal-pick:hover { border-color: var(--olive); }
  .goal-pick.active { border: 2px solid var(--olive); background: #FBF9F4; }
  .gp-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .gp-id { font-size: 11.5px; font-weight: 800; color: var(--olive); }
  .gp-title { font-size: 13.5px; font-weight: 700; color: var(--ink); line-height: 1.3; }
  .gp-meta { font-size: 11.5px; color: var(--muted); }

  .goal-detail { display: none; flex-direction: column; gap: 14px; }
  .goal-detail.active { display: flex; }
  .gd-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
  .gd-id { font-size: 12px; font-weight: 700; color: var(--olive); margin-bottom: 3px; }
  .gd-head h3 { font-size: 19px; font-weight: 800; letter-spacing: -0.02em; }
  .gd-sec-title { font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: var(--subtle); }

  .why-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 11px; }
  .why-card {
    background: var(--soft); border: 1px solid var(--border); border-radius: 12px;
    padding: 12px 14px; display: flex; flex-direction: column; gap: 6px;
  }
  .why-title { font-size: 13.5px; font-weight: 800; color: var(--olive); }
  .why-body { font-size: 12.3px; color: var(--ink); line-height: 1.4; }
  .why-risk { font-size: 11.8px; color: var(--warn-text); line-height: 1.35; }
  .why-disc { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 2px; }
  .disc-chip { font-size: 10.5px; font-weight: 650; background: #FFFFFF; border: 1px solid var(--border-strong); border-radius: 6px; padding: 2px 7px; color: var(--muted); }

  .acc-list { display: flex; flex-direction: column; gap: 8px; }
  .plan-acc {
    background: var(--soft); border: 1px solid var(--border); border-radius: 11px; padding: 10px 13px;
  }
  .plan-acc summary {
    cursor: pointer; list-style: none; display: flex; align-items: center; justify-content: space-between; gap: 10px;
    font-size: 13px;
  }
  .acc-body {
    margin-top: 9px; padding-top: 9px; border-top: 1px solid var(--border);
    font-size: 12.2px; color: var(--muted); display: flex; flex-direction: column; gap: 6px; line-height: 1.42;
  }
  .acc-body strong { color: var(--ink); }
  .acc-body code { background: #EAE6DC; color: var(--ink); padding: 1px 5px; border-radius: 4px; font-size: 11.2px; }
  .acc-ul { margin-left: 18px; display: flex; flex-direction: column; gap: 3px; }

  .strat-cp-list { display: flex; flex-direction: column; gap: 7px; }
  .strat-cp-row {
    background: var(--soft); border: 1px solid var(--border); border-radius: 10px;
    padding: 10px 12px; font-size: 12.5px; display: flex; align-items: center; justify-content: space-between; gap: 10px;
  }
  .strat-cp-row code { background: #EAE6DC; padding: 1px 6px; border-radius: 5px; font-size: 11px; margin-left: 6px; }
  .cp-reason { font-size: 11.5px; color: var(--warn-text); margin-top: 3px; }
  .cp-reason.err { color: var(--err-text); }

  .bot-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 18px; }
  .act-row { display: flex; align-items: center; gap: 10px; padding: 6px 0; border-bottom: 1px solid #F0ECE2; }
  .act-row:last-child { border-bottom: 0; }
  .act-body { flex: 1; min-width: 0; }
  .act-title { font-size: 13px; font-weight: 700; color: var(--ink); }
  .act-sub { font-size: 11.5px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .act-time { font-size: 11px; color: var(--subtle); white-space: nowrap; }

  .qa-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 9px; }
  .qa-btn {
    border: 1px solid var(--border); background: var(--soft); border-radius: 11px;
    padding: 12px 8px; font-family: inherit; font-size: 12.5px; font-weight: 700; color: var(--ink);
    cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 6px; text-align: center;
  }
  .qa-btn:hover { border-color: var(--olive); background: #FFFFFF; }
  .tip { font-size: 12px; color: var(--muted); margin-top: auto; }

  .file-chips { display: flex; flex-wrap: wrap; gap: 7px; }
  .file-chip {
    font-family: ui-monospace, "Cascadia Code", Consolas, monospace;
    font-size: 11.5px; background: var(--soft); border: 1px solid var(--border-strong);
    border-radius: 8px; padding: 4px 9px; color: var(--olive);
  }
  .empty-note { font-size: 12.5px; color: var(--subtle); }
  pre.code-view {
    background: #171B18; color: #E7ECE8; border-radius: 12px; padding: 16px;
    font-family: ui-monospace, "Cascadia Code", Consolas, monospace;
    font-size: 12.5px; line-height: 1.55; overflow-x: auto; white-space: pre-wrap;
  }
  .tab-panel { display: none; flex-direction: column; gap: 18px; }
  .tab-panel.active { display: flex; }

  .footer {
    height: 38px; padding: 0 22px; background: #FFFFFF; border-top: 1px solid var(--border);
    display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: var(--muted);
  }
  .dot-live { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #16A34A; margin-right: 6px; }
</style>
</head>
<body>
<div class="shell">
  <aside class="sidebar">
    <div>
      <div class="brand">
        <svg width="26" height="26" viewBox="0 0 40 40" fill="none">
          <path d="M20 4L35 11.5L20 19L5 11.5L20 4Z" fill="#DF7B38"/>
          <path d="M5 17.5L20 25L35 17.5V22L20 29.5L5 22V17.5Z" fill="#9AC284"/>
          <path d="M5 25L20 32.5L35 25V29.5L20 37L5 29.5V25Z" fill="#E3F1DC"/>
        </svg>
        Planlock
      </div>
      <nav class="nav">
        <button class="nav-btn active" data-tab="board">Board</button>
        <button class="nav-btn" data-tab="strategy">Strategy</button>
        <button class="nav-btn" data-tab="plan">Plan</button>
        <button class="nav-btn" data-tab="check">Check</button>
        <button class="nav-btn" data-tab="receipt">Receipt</button>
      </nav>
    </div>
    <div class="side-foot">
      <strong>Build with AI. Keep it on track.</strong>
      Loopback only (127.0.0.1). Zero cloud servers.
    </div>
  </aside>

  <main class="main">
    <div class="top-row">
      <div>
        <h1>${escapeHtml(check.planTitle)}</h1>
        <p>${escapeHtml(check.planSummary || 'Turn your idea into a real product with AI, without the chaos.')}</p>
      </div>
      <div class="top-actions">
        <button class="btn btn-secondary" onclick="runAction('/api/approve')">Approve Plan</button>
        <button class="btn btn-primary" onclick="runAction('/api/check')">Run Check</button>
      </div>
    </div>

    <!-- BOARD TAB -->
    <section class="tab-panel active" id="tab-board">
      <div class="kpi-grid">
        <div class="kpi">
          <div class="kpi-top">
            <div class="kpi-title">Plan Locked</div>
            <span class="status-pill ${state.lockExists ? 'pill-ok' : 'pill-err'}">${state.lockExists ? 'Locked' : 'Unlocked'}</span>
          </div>
          <div class="kpi-sub">Your plan is approved in Git.</div>
          <div class="kpi-meta">${escapeHtml(formatShortTime(check.approvedAt))}</div>
        </div>

        <div class="kpi">
          <div class="kpi-top">
            <div class="kpi-title">Files Protected</div>
            <span class="status-pill pill-info">Active</span>
          </div>
          <div class="kpi-sub">Critical code and tests sealed.</div>
          <div class="kpi-meta">${check.protectedCount} protected &middot; ${check.testCount} ${check.testCount === 1 ? 'test' : 'tests'}</div>
        </div>

        <div class="kpi">
          <div class="kpi-top">
            <div class="kpi-title">Last Check</div>
            <span class="status-pill ${statusPillClass}">${escapeHtml(statusPillText)}</span>
          </div>
          <div class="kpi-sub">${check.passedChecks} of ${check.totalChecks} guardrails verified.</div>
          <div class="kpi-meta">Checked in ${check.durationMs} ms (0 LLM calls)</div>
        </div>

        <div class="kpi">
          <div class="kpi-top">
            <div class="kpi-title">Ready to Ship</div>
            <span class="status-pill ${shipPillClass}">${escapeHtml(shipPillText)}</span>
          </div>
          <div class="kpi-sub">${escapeHtml(shipSub)}</div>
          <div class="kpi-meta">Receipt ${escapeHtml(receipt.receiptHash.slice(0, 10))}</div>
        </div>
      </div>

      <div class="mid-grid">
        <div class="card">
          <div class="card-head">
            <h2>Your Plan</h2>
            <button class="card-link" onclick="switchTab('strategy')">Open Strategy &rarr;</button>
          </div>
          <div class="goal-list">${goalRows}</div>
        </div>

        <div class="card">
          <div class="card-head">
            <h2>Verification &amp; Catch Results</h2>
            <button class="card-link" onclick="switchTab('check')">View JSON &rarr;</button>
          </div>
          <div class="check-split">
            <div>${resultsPanelHtml}</div>
            <div class="ring-wrap">
              <div class="ring-title">Guardrails</div>
              <svg width="108" height="108" viewBox="0 0 108 108">
                <circle cx="54" cy="54" r="44" fill="none" stroke="#EAE6DC" stroke-width="10" />
                <circle cx="54" cy="54" r="44" fill="none" stroke="${ringColor}" stroke-width="10"
                  stroke-dasharray="${ringCircumference.toFixed(1)}"
                  stroke-dashoffset="${ringOffset.toFixed(1)}"
                  stroke-linecap="round"
                  transform="rotate(-90 54 54)" />
                <text x="54" y="59" text-anchor="middle" font-size="22" font-weight="800" fill="#1B1A17">${check.passedChecks}/${check.totalChecks}</text>
              </svg>
              <div class="ring-sub" style="color:${ringColor}">${passPct}% verified</div>
            </div>
          </div>
        </div>
      </div>

      ${reworkRailHtml}

      <div class="bot-grid">
        <div class="card">
          <div class="card-head"><h2>Recent Activity</h2></div>
          <div>${activityRows}</div>
        </div>

        <div class="card">
          <div class="card-head"><h2>Quick Actions</h2></div>
          <div class="qa-grid">
            <button class="qa-btn" onclick="runAction('/api/check')">Run<br/>Check</button>
            <button class="qa-btn" onclick="switchTab('strategy')">View<br/>Strategy</button>
            <button class="qa-btn" onclick="runAction('/api/approve')">Approve<br/>Plan</button>
            <button class="qa-btn" onclick="switchTab('receipt')">Get<br/>Receipt</button>
          </div>
          <div class="tip">Tip: Run <code>planlock ship</code> before opening a pull request.</div>
        </div>

        <div class="card">
          <div class="card-head"><h2>Protected Files</h2></div>
          <div class="file-chips">${protectedBadges}</div>
          <div class="tip">Edits to these files require explicit re-approval in Git.</div>
        </div>
      </div>
    </section>

    <!-- STRATEGY TAB (Master-Detail: Goal Picker -> Plain-English "Why" Playbooks + Expandable Tasks & Checkpoints) -->
    <section class="tab-panel" id="tab-strategy">
      <div class="card">
        <div class="card-head">
          <h2>Repository Discovery (${discovery.sourceFileCount} source &middot; ${discovery.testFileCount} ${discovery.testFileCount === 1 ? 'test' : 'tests'})</h2>
          <span class="status-pill pill-info">Per-Goal &amp; Per-Task Engineering Intelligence</span>
        </div>
        <div class="file-chips">${stackBadges}</div>
      </div>

      <div class="strat-grid">
        <div class="goal-picker">
          ${goalSidebarHtml || '<div class="empty-note">No goals defined yet.</div>'}
        </div>
        <div class="card">
          ${goalDetailPanelsHtml || '<div class="empty-note">Add goals in roadmap/plan.md to see automatic engineering playbooks.</div>'}
        </div>
      </div>
    </section>

    <!-- PLAN TAB -->
    <section class="tab-panel" id="tab-plan">
      <div class="card">
        <div class="card-head">
          <h2>roadmap/plan.md</h2>
          <span class="status-pill pill-ok">SHA-256 ${escapeHtml((check.planHash || '').slice(0, 12))}</span>
        </div>
        <pre class="code-view">${escapeHtml(planText)}</pre>
      </div>
    </section>

    <!-- CHECK TAB -->
    <section class="tab-panel" id="tab-check">
      <div class="card">
        <div class="card-head">
          <h2>Machine-Readable Verification Output (--json)</h2>
          <span class="status-pill ${statusPillClass}">${escapeHtml(check.status)}</span>
        </div>
        <pre class="code-view">${escapeHtml(JSON.stringify(check, null, 2))}</pre>
      </div>
    </section>

    <!-- RECEIPT TAB -->
    <section class="tab-panel" id="tab-receipt">
      <div class="card">
        <div class="card-head">
          <h2>Verifiable PR Launch Receipt</h2>
          <span class="status-pill pill-info">SHA-256 ${escapeHtml(receipt.receiptHash.slice(0, 16))}</span>
        </div>
        <pre class="code-view">${escapeHtml(receiptMarkdown)}</pre>
      </div>
    </section>
  </main>
</div>

<footer class="footer">
  <div><span class="dot-live"></span>Planlock v${escapeHtml(PLANLOCK_VERSION)} &middot; ${escapeHtml(state.repoName)} &middot; localhost</div>
  <div>Open Source (MIT) &middot; Works with Claude Code, Cursor, Copilot, Codex, and Antigravity</div>
</footer>

<script>
function switchTab(id) {
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === id));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + id));
}
document.querySelectorAll('.nav-btn').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
document.querySelectorAll('.goal-pick').forEach((btn) => {
  btn.addEventListener('click', () => {
    const gid = btn.dataset.goal;
    document.querySelectorAll('.goal-pick').forEach((b) => b.classList.toggle('active', b.dataset.goal === gid));
    document.querySelectorAll('.goal-detail').forEach((d) => d.classList.toggle('active', d.id === 'detail-' + gid));
  });
});
async function runAction(url) {
  await fetch(url, { method: 'POST' });
  window.location.reload();
}
</script>
</body>
</html>`;
}

/**
 * Open a strictly loopback HTTP URL in the user's default browser without invoking a shell.
 */
export function openLoopbackUrl(url) {
  const m = String(url || '').match(/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/);
  const portNum = m ? Number(m[1]) : 0;
  if (!m || portNum < 1 || portNum > 65535) {
    throw new Error(`Refusing to open non-loopback URL: ${url}`);
  }
  if (process.env.CI) return false;
  try {
    let child;
    if (process.platform === 'win32') {
      child = spawn('rundll32', ['url.dll,FileProtocolHandler', url], {
        detached: true,
        stdio: 'ignore',
      });
    } else if (process.platform === 'darwin') {
      child = spawn('open', [url], { detached: true, stdio: 'ignore' });
    } else {
      child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
    }
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/**
 * Start the loopback-only (127.0.0.1) Planlock local board HTTP server.
 */
export function startBoardServer(repoRoot, options = {}) {
  const port = options.port === undefined ? 4173 : Number(options.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid port: ${options.port}`);
  }
  const host = '127.0.0.1';

  const server = http.createServer((req, res) => {
    const hostHeader = String(req.headers.host || '').split(':')[0].toLowerCase();
    if (hostHeader && hostHeader !== '127.0.0.1' && hostHeader !== 'localhost') {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden host');
      return;
    }

    const url = new URL(req.url || '/', `http://${host}:${port}`);

    try {
      if (req.method === 'GET' && url.pathname === '/api/state') {
        const state = buildState(repoRoot);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(state));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/check') {
        const check = runCheck(repoRoot, { recordActivity: true });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(check));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/approve') {
        const lockRes = approvePlan(repoRoot);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(lockRes));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/receipt') {
        const receiptRes = generateReceipt(repoRoot, { recordActivity: true });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(receiptRes));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/') {
        const state = buildState(repoRoot);
        const html = renderBoardHtml(state);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message || 'Internal error' }));
    }
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      resolve({
        server,
        url: `http://${host}:${addr.port}`,
        port: addr.port,
        close: () =>
          new Promise((resClose) => {
            server.close(() => resClose());
            server.closeAllConnections?.();
          }),
      });
    });
  });
}
