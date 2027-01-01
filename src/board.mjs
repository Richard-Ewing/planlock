import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { runCheck } from './check.mjs';
import { discoverRepository } from './discover.mjs';
import { approvePlan, readLockFile } from './lock.mjs';
import { readPlanFromRepo } from './plan.mjs';
import { generateReceipt } from './receipt.mjs';
import { escapeHtml } from './utils.mjs';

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

function renderBoardHtml(state) {
  const { check, discovery, activity, receipt, receiptMarkdown, planText } = state;
  const isPass = check.status === 'PASS';
  const isWarn = check.status === 'WARN';
  const passPct = Math.round((check.passedChecks / Math.max(1, check.totalChecks)) * 100);
  const ringCircumference = 2 * Math.PI * 44;
  const ringOffset = ringCircumference * (1 - passPct / 100);
  const ringColor = isPass ? '#1E7A44' : isWarn ? '#D97706' : '#DC2626';

  const statusPillClass = isPass ? 'pill-ok' : isWarn ? 'pill-warn' : 'pill-err';
  const statusPillText = isPass ? 'Passed' : isWarn ? 'Needs check' : `${check.blockedCount} Blocked`;

  const shipPillClass = isPass ? 'pill-ok' : isWarn ? 'pill-warn' : 'pill-err';
  const shipPillText = isPass ? 'Ready' : isWarn ? 'Review' : 'Hold';
  const shipSub = isPass
    ? 'All guardrails passed.'
    : isWarn
      ? `${check.warningCount} warning to review.`
      : `Fix ${check.blockedCount} blocked check(s).`;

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
              g.files.length > 0
                ? `Linked to ${g.files.join(', ')}`
                : 'No code files linked yet';
            const typeTags = (g.engineeringTypes || [])
              .map((lbl) => `<span class="type-pill">${escapeHtml(lbl)}</span>`)
              .join('');
            return `
              <div class="goal-row">
                <div class="goal-num">${idx + 1}</div>
                <div class="goal-body">
                  <div class="goal-title">${escapeHtml(g.title)}</div>
                  <div class="goal-sub">${escapeHtml(g.id)} &middot; ${escapeHtml(filesNote)}</div>
                  ${typeTags ? `<div class="type-row">${typeTags}</div>` : ''}
                </div>
                <span class="status-pill ${badgeClass}">${escapeHtml(badgeLabel)}</span>
              </div>`;
          })
          .join('')
      : `<div class="empty-note">No goals defined yet in roadmap/plan.md.</div>`;

  const checkItemsHtml = check.checks
    .map(
      (c) => `
      <div class="chk-line">
        <span class="chk-dot ${c.passed ? 'ok' : 'bad'}">${c.passed ? '&#10003;' : '&times;'}</span>
        <span>${escapeHtml(c.label)}</span>
      </div>`
    )
    .join('');

  const findingsHtml =
    check.findings.length > 0
      ? check.findings
          .map((f) => {
            const sevClass = f.severity === 'blocked' ? 'finding-err' : 'finding-warn';
            const sevLabel = f.severity === 'blocked' ? 'Blocked' : 'Check needed';
            const directBlock =
              f.directFiles && f.directFiles.length > 0
                ? `<div class="f-meta"><strong>Direct plan files:</strong> <code>${escapeHtml(f.directFiles.join(', '))}</code></div>`
                : '';
            const inferredBlock =
              f.inferredFiles && f.inferredFiles.length > 0
                ? `<div class="f-meta"><strong>Connected imports (inferred):</strong> <code>${escapeHtml(f.inferredFiles.join(', '))}</code></div>`
                : '';
            return `
              <div class="finding-card ${sevClass}">
                <div class="finding-top">
                  <strong>${escapeHtml(f.title)}</strong>
                  <span class="status-pill ${f.severity === 'blocked' ? 'pill-err' : 'pill-warn'}">${sevLabel}</span>
                </div>
                <div class="finding-detail">${escapeHtml(f.detail)}</div>
                ${directBlock}
                ${inferredBlock}
              </div>`;
          })
          .join('')
      : `<div class="pass-banner">
           <div class="pass-circle">&#10003;</div>
           <div>
             <div class="pass-heading">All checks passed!</div>
             <div class="pass-sub">Your code, tests, and protected files match your approved plan (${check.durationMs} ms, 0 LLM calls).</div>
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
      : `<span class="empty-note">No stack manifests detected yet.</span>`;

  const strategyCardsHtml =
    check.goals.length > 0
      ? check.goals
          .map((g) => {
            const engTags = (g.engineeringTypes || [])
              .map((lbl) => `<span class="type-pill">${escapeHtml(lbl)}</span>`)
              .join('');
            const taskHtml =
              g.tasks && g.tasks.length > 0
                ? `<div class="strat-sub-list">${g.tasks
                    .map(
                      (t) => `
                    <div class="strat-sub-row">
                      <span><strong>${escapeHtml(t.id)}</strong> ${escapeHtml(t.title)}</span>
                      <span class="type-row">${(t.strategy?.labels || [])
                        .map((lbl) => `<span class="type-pill">${escapeHtml(lbl)}</span>`)
                        .join('')}</span>
                    </div>`
                    )
                    .join('')}</div>`
                : '';
            const cpHtml =
              g.checkpoints && g.checkpoints.length > 0
                ? `<div class="strat-cp-list">${g.checkpoints
                    .map((cp) => {
                      const cls =
                        cp.status === 'passed'
                          ? 'pill-ok'
                          : cp.status === 'escalated'
                            ? 'pill-err'
                            : cp.status === 'reopened' || cp.status === 'rework'
                              ? 'pill-warn'
                              : 'pill-info';
                      return `
                        <div class="strat-cp-row">
                          <span><strong>${escapeHtml(cp.id)}</strong> ${escapeHtml(cp.title)} <code>${escapeHtml(cp.verify)}</code></span>
                          <span class="status-pill ${cls}">${escapeHtml(cp.status)} (${cp.retries || 0}/${cp.maxRetries || 3})</span>
                        </div>`;
                    })
                    .join('')}</div>`
                : '';
            return `
              <div class="strat-goal-card">
                <div class="card-head">
                  <div>
                    <strong>${escapeHtml(g.id)} &middot; ${escapeHtml(g.title)}</strong>
                    <div class="type-row" style="margin-top:6px">${engTags}</div>
                  </div>
                </div>
                ${taskHtml}
                ${cpHtml}
              </div>`;
          })
          .join('')
      : `<div class="empty-note">Define goals in roadmap/plan.md to generate automatic engineering strategies and checkpoints.</div>`;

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
  .shell {
    display: grid;
    grid-template-columns: 224px 1fr;
    flex: 1;
    min-height: calc(100vh - 38px);
  }
  .sidebar {
    background: linear-gradient(180deg, #193124 0%, #1D3A2A 72%, #294B37 100%);
    color: #DCE8DF;
    padding: 22px 16px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 11px;
    padding: 2px 8px 18px;
    font-size: 19px;
    font-weight: 800;
    color: #FFFFFF;
    letter-spacing: -0.02em;
  }
  .nav { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
  .nav-btn {
    border: 0;
    background: transparent;
    color: #D2E1D6;
    font-family: inherit;
    font-size: 14.5px;
    font-weight: 600;
    padding: 10px 13px;
    border-radius: 10px;
    display: flex;
    align-items: center;
    gap: 11px;
    cursor: pointer;
    text-align: left;
  }
  .nav-btn:hover { background: rgba(255,255,255,0.08); color: #FFFFFF; }
  .nav-btn.active { background: var(--sand-active); color: var(--ink); font-weight: 700; }
  .side-foot {
    border-top: 1px solid rgba(255,255,255,0.14);
    padding-top: 14px;
    font-size: 12.5px;
    line-height: 1.45;
    color: #C7D9CC;
  }
  .side-foot strong { color: #FFFFFF; display: block; margin-bottom: 2px; }

  .main { padding: 26px 32px 28px; display: flex; flex-direction: column; gap: 20px; max-width: 1260px; width: 100%; }
  .top-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
  .top-row h1 { font-size: 30px; font-weight: 800; letter-spacing: -0.03em; color: var(--ink); }
  .top-row p { font-size: 14.5px; color: var(--muted); margin-top: 4px; max-width: 660px; }
  .top-actions { display: flex; align-items: center; gap: 10px; }
  .btn {
    font-family: inherit;
    font-size: 13.5px;
    font-weight: 650;
    border-radius: 10px;
    padding: 9px 16px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    text-decoration: none;
  }
  .btn-secondary { background: #FFFFFF; color: var(--ink); border: 1px solid var(--border-strong); }
  .btn-secondary:hover { background: var(--soft); }
  .btn-primary { background: var(--olive); color: #FFFFFF; border: 1px solid var(--olive); }
  .btn-primary:hover { background: var(--olive-hover); }

  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; }
  .kpi {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 15px 16px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .kpi-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .kpi-title { font-size: 14.5px; font-weight: 750; color: var(--ink); }
  .kpi-sub { font-size: 12.5px; color: var(--muted); line-height: 1.35; }
  .kpi-meta { font-size: 12px; color: var(--subtle); font-weight: 500; }

  .status-pill {
    font-size: 11.5px;
    font-weight: 700;
    padding: 3px 10px;
    border-radius: 999px;
    white-space: nowrap;
  }
  .pill-ok { background: var(--ok-bg); color: var(--ok-text); border: 1px solid var(--ok-border); }
  .pill-warn { background: var(--warn-bg); color: var(--warn-text); border: 1px solid var(--warn-border); }
  .pill-err { background: var(--err-bg); color: var(--err-text); border: 1px solid var(--err-border); }
  .pill-info { background: var(--info-bg); color: var(--info-text); border: 1px solid var(--info-border); }

  .mid-grid { display: grid; grid-template-columns: 0.96fr 1.04fr; gap: 18px; }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .card-head h2 { font-size: 16.5px; font-weight: 750; letter-spacing: -0.015em; }
  .card-link { font-size: 12.5px; font-weight: 650; color: var(--olive); background: none; border: 0; cursor: pointer; }

  .goal-list { display: flex; flex-direction: column; gap: 10px; }
  .goal-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 11px 12px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--soft);
  }
  .goal-num {
    width: 26px;
    height: 26px;
    border-radius: 999px;
    background: var(--ok-bg);
    color: var(--ok-text);
    border: 1px solid var(--ok-border);
    font-size: 12px;
    font-weight: 800;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .goal-body { flex: 1; min-width: 0; }
  .goal-title { font-size: 14px; font-weight: 700; color: var(--ink); }
  .goal-sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
  .type-row { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
  .type-pill {
    font-size: 10.5px;
    font-weight: 700;
    color: var(--olive);
    background: #ECF3EE;
    border: 1px solid #C8DDD0;
    border-radius: 6px;
    padding: 2px 7px;
  }
  .strat-goal-card {
    background: var(--soft);
    border: 1px solid var(--border);
    border-radius: 13px;
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .strat-sub-list, .strat-cp-list { display: flex; flex-direction: column; gap: 6px; }
  .strat-sub-row, .strat-cp-row {
    background: #FFFFFF;
    border: 1px solid var(--border);
    border-radius: 9px;
    padding: 8px 11px;
    font-size: 12.5px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .strat-cp-row code { background: #F1EEE6; padding: 1px 6px; border-radius: 5px; font-size: 11px; margin-left: 6px; }

  .check-split { display: grid; grid-template-columns: 1fr 156px; gap: 16px; align-items: center; }
  .pass-banner { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
  .pass-circle {
    width: 40px;
    height: 40px;
    border-radius: 999px;
    background: #16A34A;
    color: #FFFFFF;
    font-size: 20px;
    font-weight: 800;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .pass-heading { font-size: 18px; font-weight: 800; color: var(--ink); }
  .pass-sub { font-size: 12.5px; color: var(--muted); margin-top: 2px; }

  .chk-box {
    background: var(--soft);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .chk-line { display: flex; align-items: center; gap: 9px; font-size: 13px; color: var(--ink); font-weight: 500; }
  .chk-dot {
    width: 19px;
    height: 19px;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 11px;
    font-weight: 800;
    flex-shrink: 0;
  }
  .chk-dot.ok { background: #16A34A; color: #FFFFFF; }
  .chk-dot.warn { background: #D97706; color: #FFFFFF; }
  .chk-dot.bad { background: #DC2626; color: #FFFFFF; }

  .ring-wrap {
    border-left: 1px solid var(--border);
    padding-left: 16px;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 6px;
  }
  .ring-title { font-size: 13px; font-weight: 700; color: var(--ink); }
  .ring-sub { font-size: 12px; font-weight: 600; color: var(--ok-text); }

  .finding-card {
    border-radius: 12px;
    padding: 12px 14px;
    border: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 10px;
  }
  .finding-err { background: #FFF9F8; border-left: 4px solid #DC2626; }
  .finding-warn { background: #FFFDF7; border-left: 4px solid #D97706; }
  .finding-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13.5px; }
  .finding-detail { font-size: 12.5px; color: var(--muted); line-height: 1.45; }
  .f-meta { font-size: 12px; color: var(--ink); }
  .f-meta code { background: #F1EEE6; padding: 1px 6px; border-radius: 5px; font-size: 11.5px; }

  .bot-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 18px; }
  .act-row { display: flex; align-items: center; gap: 10px; padding: 6px 0; border-bottom: 1px solid #F0ECE2; }
  .act-row:last-child { border-bottom: 0; }
  .act-body { flex: 1; min-width: 0; }
  .act-title { font-size: 13px; font-weight: 700; color: var(--ink); }
  .act-sub { font-size: 11.5px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .act-time { font-size: 11px; color: var(--subtle); white-space: nowrap; }

  .qa-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 9px; }
  .qa-btn {
    border: 1px solid var(--border);
    background: var(--soft);
    border-radius: 11px;
    padding: 13px 8px;
    font-family: inherit;
    font-size: 12.5px;
    font-weight: 700;
    color: var(--ink);
    cursor: pointer;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    text-align: center;
  }
  .qa-btn:hover { border-color: var(--olive); background: #FFFFFF; }
  .tip { font-size: 12px; color: var(--muted); margin-top: auto; }

  .file-chips { display: flex; flex-wrap: wrap; gap: 7px; }
  .file-chip {
    font-family: ui-monospace, "Cascadia Code", Consolas, monospace;
    font-size: 11.5px;
    background: var(--soft);
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    padding: 4px 9px;
    color: var(--olive);
  }
  .empty-note { font-size: 12.5px; color: var(--subtle); }
  pre.code-view {
    background: #171B18;
    color: #E7ECE8;
    border-radius: 12px;
    padding: 16px;
    font-family: ui-monospace, "Cascadia Code", Consolas, monospace;
    font-size: 12.5px;
    line-height: 1.55;
    overflow-x: auto;
    white-space: pre-wrap;
  }
  .tab-panel { display: none; flex-direction: column; gap: 18px; }
  .tab-panel.active { display: flex; }

  .footer {
    height: 38px;
    padding: 0 22px;
    background: #FFFFFF;
    border-top: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    color: var(--muted);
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
          <div class="kpi-sub">${check.passedChecks} of ${check.totalChecks} guardrails passed.</div>
          <div class="kpi-meta">Verified in ${check.durationMs} ms (0 LLM calls)</div>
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
            <button class="card-link" onclick="switchTab('plan')">View Full Plan &rarr;</button>
          </div>
          <div class="goal-list">${goalRows}</div>
        </div>

        <div class="card">
          <div class="card-head">
            <h2>Check Results</h2>
            <button class="card-link" onclick="switchTab('check')">View Details &rarr;</button>
          </div>
          <div class="check-split">
            <div>
              ${findingsHtml}
              <div class="chk-box">${checkItemsHtml}</div>
            </div>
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
              <div class="ring-sub" style="color:${ringColor}">${passPct}% passed</div>
            </div>
          </div>
        </div>
      </div>

      <div class="bot-grid">
        <div class="card">
          <div class="card-head"><h2>Recent Activity</h2></div>
          <div>${activityRows}</div>
        </div>

        <div class="card">
          <div class="card-head"><h2>Quick Actions</h2></div>
          <div class="qa-grid">
            <button class="qa-btn" onclick="runAction('/api/check')">Run<br/>Check</button>
            <button class="qa-btn" onclick="switchTab('plan')">View<br/>Plan</button>
            <button class="qa-btn" onclick="runAction('/api/approve')">Approve<br/>Plan</button>
            <button class="qa-btn" onclick="switchTab('receipt')">Get<br/>Receipt</button>
          </div>
          <div class="tip">Tip: Run <code>planlock check</code> before opening a pull request.</div>
        </div>

        <div class="card">
          <div class="card-head"><h2>Protected Files</h2></div>
          <div class="file-chips">${protectedBadges}</div>
          <div class="tip">Edits to these files require explicit re-approval in Git.</div>
        </div>
      </div>
    </section>

    <!-- STRATEGY TAB (Roadmap -> Engineering Types & Checkpoints) -->
    <section class="tab-panel" id="tab-strategy">
      <div class="card">
        <div class="card-head">
          <h2>Repository Discovery (${discovery.sourceFileCount} source &middot; ${discovery.testFileCount} tests)</h2>
          <span class="status-pill pill-info">Zero LLM calls</span>
        </div>
        <div class="file-chips">${stackBadges}</div>
      </div>
      <div class="card">
        <div class="card-head">
          <h2>Per-Goal &amp; Per-Task Engineering Strategy + Checkpoints</h2>
          <span class="status-pill pill-ok">${check.checkpoints ? check.checkpoints.length : 0} checkpoints</span>
        </div>
        ${strategyCardsHtml}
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
  <div><span class="dot-live"></span>Planlock v1.2.0 &middot; ${escapeHtml(state.repoName)} &middot; localhost</div>
  <div>Open Source (MIT) &middot; Works with Claude Code, Cursor, Copilot, Codex, and Antigravity</div>
</footer>

<script>
function switchTab(id) {
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === id));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + id));
}
document.querySelectorAll('.nav-btn').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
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
    // Reject DNS rebinding attempts from non-localhost Host headers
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
