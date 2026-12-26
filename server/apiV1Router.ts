import express, { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import {
  DELIVERY_CHANNELS,
  DeliveryChannel,
  PersistentQueueJob,
  SuppressionType,
  addSuppressionEntry,
  appendJobLog,
  deleteSuppressionEntry,
  evaluateQuietHours,
  getDeliveryControlsSnapshot,
  getKillSwitchState,
  getPersistentJob,
  getQuietHoursConfig,
  listCircuitBreakers,
  listPersistentJobs,
  listSuppressionEntries,
  normalizeChannel,
  patchPersistentJob,
  resetCircuitBreaker,
  setKillSwitchState,
  tripCircuitBreaker,
  updateCircuitBreakerConfig,
  updateQuietHoursConfig,
  upsertPersistentJob,
} from './deliveryControlService';
import { isVaultKeyPersistent } from './vaultAndMonitorService';

export interface ApiV1RouterDeps {
  requireOperationsToken: (req: Request, res: Response, next: NextFunction) => void;
  requireAdminOrSuperAdminToken: (req: Request, res: Response, next: NextFunction) => void;
  broadcastEvent: (event: string, payload: unknown) => void;
  appendAuditLog: (entry: {
    actor: string;
    action: string;
    entity: string;
    details: string;
    ip?: string;
  }) => void;
  getSendersSnapshot: () => {
    userbots: any[];
    apiPool: any[];
    omnichannel: any[];
  };
  getWebhookSecuritySummary: () => {
    totalModules: number;
    hmacEnabledCount: number;
  };
  startCampaignJobById: (campaignId: string) => { ok: boolean; status?: string; error?: string };
  pauseCampaignJobById: (campaignId: string, reason?: string, resumeAt?: string | null) => { ok: boolean; status?: string; error?: string };
  resumeCampaignJobById: (campaignId: string) => { ok: boolean; status?: string; error?: string };
  stopCampaignJobById: (campaignId: string, reason?: string) => { ok: boolean; status?: string; error?: string };
  haltAllActiveJobs: (reason: string) => number;
}

function getActorName(req: Request): string {
  const user = (req as any).authUser;
  return String(user?.name || user?.email || user?.username || 'Admin').slice(0, 120);
}

function parseIsoOrNull(raw: unknown): string | null {
  if (!raw) return null;
  const d = new Date(String(raw));
  if (!Number.isFinite(d.getTime())) return null;
  return d.toISOString();
}

export function createApiV1Router(deps: ApiV1RouterDeps) {
  const router = express.Router();

  // Combined state for the UI Safeguards & Controls panel
  router.get('/controls/state', deps.requireOperationsToken, (_req: Request, res: Response) => {
    const snap = getDeliveryControlsSnapshot();
    const senders = deps.getSendersSnapshot();
    const webhookSec = deps.getWebhookSecuritySummary();
    res.json({
      success: true,
      ...snap,
      suppressionList: listSuppressionEntries().slice(0, 300),
      jobs: listPersistentJobs().slice(0, 100),
      security: {
        vaultKeyPersistent: isVaultKeyPersistent(),
        hmacDefaultEnabled: true,
        ...webhookSec,
      },
      sendersSummary: {
        telegramUserbots: senders.userbots.length,
        activeUserbots: senders.userbots.filter((u) => u.healthStatus === 'active').length,
        apiPoolSlots: senders.apiPool.length,
        omnichannelConnections: senders.omnichannel.length,
        activeOmnichannel: senders.omnichannel.filter((c) => c.status === 'active').length,
      },
    });
  });

  // Live metrics endpoint
  router.get('/dashboard/stats', deps.requireOperationsToken, (_req: Request, res: Response) => {
    const snap = getDeliveryControlsSnapshot();
    const jobs = listPersistentJobs();
    const senders = deps.getSendersSnapshot();
    const totalSent = jobs.reduce((acc, j) => acc + (j.sentCount || 0), 0);
    const totalFailed = jobs.reduce((acc, j) => acc + (j.failedCount || 0), 0);
    const totalSkipped = jobs.reduce((acc, j) => acc + (j.skippedCount || 0), 0);
    const totalQueued = jobs.reduce((acc, j) => {
      if (j.status === 'completed' || j.status === 'stopped') return acc;
      return acc + j.checkpoints.filter((c) => c.status === 'pending').length;
    }, 0);

    res.json({
      success: true,
      stats: {
        messages: {
          sent: totalSent,
          failed: totalFailed,
          skipped: totalSkipped,
          pending: totalQueued,
        },
        campaigns: snap.jobsSummary,
        senders: {
          total: senders.userbots.length + senders.omnichannel.length,
          telegramActive: senders.userbots.filter((u) => u.healthStatus === 'active').length,
          omnichannelActive: senders.omnichannel.filter((c) => c.status === 'active').length,
          apiPoolActive: senders.apiPool.filter((s) => s.enabled && s.status === 'active').length,
        },
        safeguards: {
          killSwitchEnabled: snap.killSwitch.enabled,
          quietHoursActive: snap.quietHoursEvaluation.isQuiet,
          openCircuitBreakers: snap.circuitBreakers.filter((b) => b.status === 'open').length,
          suppressionCount: snap.suppressionCount,
          deliveredLedgerCount: snap.deliveredLedgerCount,
        },
      },
    });
  });

  // Security hardening status
  router.get('/security/status', deps.requireOperationsToken, (_req: Request, res: Response) => {
    const webhookSec = deps.getWebhookSecuritySummary();
    res.json({
      success: true,
      vaultKeyPersistent: isVaultKeyPersistent(),
      hmacDefaultEnabled: true,
      killSwitch: getKillSwitchState(),
      ...webhookSec,
      guidance: isVaultKeyPersistent()
        ? 'VAULT_ENCRYPTION_KEY is configured persistently via environment secret.'
        : 'Set VAULT_ENCRYPTION_KEY in Settings -> Secrets so encrypted vault credentials survive server restarts.',
    });
  });

  // Global Kill Switch (admin only)
  router.post('/kill-switch', deps.requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
    const enabled = Boolean(req.body?.enabled);
    const reason = String(req.body?.reason || '').trim().slice(0, 300);
    const actor = getActorName(req);
    const state = setKillSwitchState({ enabled, reason, actor });
    let haltedCount = 0;
    if (enabled) {
      haltedCount = deps.haltAllActiveJobs(state.reason || 'Global Kill Switch activated');
    }
    deps.broadcastEvent('safeguards:kill_switch', { ...state, haltedJobs: haltedCount });
    deps.appendAuditLog({
      actor,
      action: enabled ? 'KILL_SWITCH_ON' : 'KILL_SWITCH_OFF',
      entity: 'global_safeguards',
      details: enabled
        ? `Emergency stop activated (${haltedCount} active job(s) paused). Reason: ${state.reason}`
        : 'Global Kill Switch disabled; campaigns eligible to resume.',
      ip: req.ip,
    });
    res.json({ success: true, killSwitch: state, haltedJobs: haltedCount });
  });

  // Quiet Hours & Time Zones
  router.get('/quiet-hours', deps.requireOperationsToken, (_req: Request, res: Response) => {
    res.json({
      success: true,
      quietHours: getQuietHoursConfig(),
      evaluation: evaluateQuietHours(),
    });
  });

  router.put('/quiet-hours', deps.requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
    const actor = getActorName(req);
    const updated = updateQuietHoursConfig(req.body || {});
    const evaluation = evaluateQuietHours();
    deps.broadcastEvent('safeguards:quiet_hours', { quietHours: updated, evaluation });
    deps.appendAuditLog({
      actor,
      action: 'QUIET_HOURS_UPDATED',
      entity: 'global_safeguards',
      details: `Quiet hours ${updated.enabled ? 'enabled' : 'disabled'} (${updated.timeZone} ${String(updated.startHour).padStart(2, '0')}:${String(updated.startMinute).padStart(2, '0')}–${String(updated.endHour).padStart(2, '0')}:${String(updated.endMinute).padStart(2, '0')}).`,
      ip: req.ip,
    });
    res.json({ success: true, quietHours: updated, evaluation });
  });

  // Unified Circuit Breakers (all 10 channels)
  router.get('/circuit-breakers', deps.requireOperationsToken, (_req: Request, res: Response) => {
    res.json({ success: true, circuitBreakers: listCircuitBreakers() });
  });

  router.patch('/circuit-breakers/:channel', deps.requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
    const raw = String(req.params.channel || '').toLowerCase();
    if (!(DELIVERY_CHANNELS as readonly string[]).includes(raw)) {
      return res.status(400).json({ success: false, error: 'Unsupported channel.' });
    }
    const updated = updateCircuitBreakerConfig(raw as DeliveryChannel, {
      errorThreshold: req.body?.errorThreshold,
      cooldownSeconds: req.body?.cooldownSeconds,
    });
    deps.broadcastEvent('safeguards:circuit_breaker', updated);
    res.json({ success: true, circuitBreaker: updated });
  });

  router.post('/circuit-breakers/:channel/reset', deps.requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
    const raw = String(req.params.channel || '').toLowerCase();
    if (!(DELIVERY_CHANNELS as readonly string[]).includes(raw)) {
      return res.status(400).json({ success: false, error: 'Unsupported channel.' });
    }
    const updated = resetCircuitBreaker(raw as DeliveryChannel);
    deps.broadcastEvent('safeguards:circuit_breaker', updated);
    deps.appendAuditLog({
      actor: getActorName(req),
      action: 'CIRCUIT_BREAKER_RESET',
      entity: `channel:${raw}`,
      details: `Circuit breaker reset to closed for ${raw.toUpperCase()}.`,
      ip: req.ip,
    });
    res.json({ success: true, circuitBreaker: updated });
  });

  router.post('/circuit-breakers/:channel/trip', deps.requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
    const raw = String(req.params.channel || '').toLowerCase();
    if (!(DELIVERY_CHANNELS as readonly string[]).includes(raw)) {
      return res.status(400).json({ success: false, error: 'Unsupported channel.' });
    }
    const reason = String(req.body?.reason || 'Manual outage pause').trim().slice(0, 240);
    const cooldownSeconds = req.body?.cooldownSeconds ? Number(req.body.cooldownSeconds) : undefined;
    const updated = tripCircuitBreaker(raw as DeliveryChannel, reason, cooldownSeconds);
    deps.broadcastEvent('safeguards:circuit_breaker', updated);
    deps.appendAuditLog({
      actor: getActorName(req),
      action: 'CIRCUIT_BREAKER_TRIPPED',
      entity: `channel:${raw}`,
      details: `Circuit breaker opened for ${raw.toUpperCase()}. Reason: ${reason}`,
      ip: req.ip,
    });
    res.json({ success: true, circuitBreaker: updated });
  });

  // Dedicated Suppression / Blocklist
  router.get('/suppression', deps.requireOperationsToken, (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const channel = String(req.query.channel || 'all').trim().toLowerCase();
    let entries = listSuppressionEntries();
    if (channel && channel !== 'all') {
      entries = entries.filter((e) => e.channel === channel || e.channel === 'all');
    }
    if (q) {
      entries = entries.filter(
        (e) =>
          e.value.toLowerCase().includes(q) ||
          e.reason.toLowerCase().includes(q) ||
          e.type.toLowerCase().includes(q)
      );
    }
    res.json({ success: true, entries, total: listSuppressionEntries().length });
  });

  router.post('/suppression', deps.requireOperationsToken, (req: Request, res: Response) => {
    try {
      const entry = addSuppressionEntry({
        value: String(req.body?.value || ''),
        type: (req.body?.type || 'phone') as SuppressionType,
        channel: req.body?.channel === 'all' ? 'all' : normalizeChannel(req.body?.channel),
        reason: req.body?.reason,
        source: req.body?.source || 'manual',
        createdBy: getActorName(req),
      });
      deps.broadcastEvent('safeguards:suppression_updated', { total: listSuppressionEntries().length });
      deps.appendAuditLog({
        actor: getActorName(req),
        action: 'SUPPRESSION_ADDED',
        entity: `suppression:${entry.type}`,
        details: `Blocked ${entry.value} on ${entry.channel.toUpperCase()} (${entry.reason}).`,
        ip: req.ip,
      });
      res.status(201).json({ success: true, entry });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || 'Could not add suppression entry.' });
    }
  });

  router.delete('/suppression/:id', deps.requireAdminOrSuperAdminToken, (req: Request, res: Response) => {
    const ok = deleteSuppressionEntry(String(req.params.id || ''));
    if (!ok) {
      return res.status(404).json({ success: false, error: 'Suppression entry not found.' });
    }
    deps.broadcastEvent('safeguards:suppression_updated', { total: listSuppressionEntries().length });
    deps.appendAuditLog({
      actor: getActorName(req),
      action: 'SUPPRESSION_REMOVED',
      entity: `suppression:${req.params.id}`,
      details: `Removed suppression entry ${req.params.id}.`,
      ip: req.ip,
    });
    res.json({ success: true });
  });

  // Senders
  router.get('/senders', deps.requireOperationsToken, (_req: Request, res: Response) => {
    const senders = deps.getSendersSnapshot();
    res.json({ success: true, ...senders });
  });

  router.get('/senders/health', deps.requireOperationsToken, (_req: Request, res: Response) => {
    const senders = deps.getSendersSnapshot();
    const breakers = listCircuitBreakers();
    res.json({
      success: true,
      killSwitch: getKillSwitchState(),
      circuitBreakers: breakers,
      senders: [
        ...senders.userbots.map((u) => ({
          id: u.id,
          channel: 'telegram',
          label: u.label,
          status: u.healthStatus,
          sentToday: u.messagesSentToday,
          dailyLimit: u.dailyLimit,
          cooldownUntil: u.floodWaitUntil || null,
        })),
        ...senders.omnichannel.map((c) => ({
          id: c.id,
          channel: c.platform,
          label: c.label,
          status: c.status,
          sentToday: c.sentToday || 0,
          dailyLimit: c.dailyLimit || null,
          lastError: c.lastError || null,
        })),
      ],
    });
  });

  // Persistent Campaigns API v1
  router.get('/campaigns', deps.requireOperationsToken, (_req: Request, res: Response) => {
    const jobs = listPersistentJobs().map(({ checkpoints, logs, ...rest }) => ({
      ...rest,
      pendingCount: checkpoints.filter((c) => c.status === 'pending').length,
      logCount: logs.length,
    }));
    res.json({ success: true, campaigns: jobs });
  });

  router.post('/campaigns', deps.requireOperationsToken, (req: Request, res: Response) => {
    const name = String(req.body?.name || req.body?.campaignName || '').trim().slice(0, 160);
    const messageText = String(req.body?.messageText || '').trim().slice(0, 4096);
    if (!name || !messageText) {
      return res.status(400).json({ success: false, error: 'name and messageText are required.' });
    }
    const channel = normalizeChannel(req.body?.channel || 'telegram');
    const recipients = Array.isArray(req.body?.recipients) ? req.body.recipients : [];
    const scheduledStartAt = parseIsoOrNull(req.body?.scheduledStartAt);
    const now = new Date().toISOString();
    const campaignId = String(req.body?.campaignId || `camp_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`)
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 80);

    const checkpoints = recipients.slice(0, 5000).map((r: any, idx: number) => ({
      contactId: String(r?.contactId || r?.id || `rec_${idx}`),
      name: String(r?.name || 'Contact').slice(0, 120),
      phoneNumber: String(r?.phoneNumber || '').slice(0, 40),
      telegramUsername: r?.telegramUsername ? String(r.telegramUsername).slice(0, 80) : undefined,
      telegramUid: r?.telegramUid ? String(r.telegramUid).slice(0, 80) : undefined,
      email: r?.email ? String(r.email).slice(0, 160) : undefined,
      optInStatus: r?.optInStatus || 'implicit_opt_in',
      status: 'pending',
    }));

    const job: PersistentQueueJob = {
      campaignId,
      campaignName: name,
      channel,
      status: scheduledStartAt ? 'scheduled' : 'queued',
      messageText,
      messageVariants: Array.isArray(req.body?.messageVariants) ? req.body.messageVariants.slice(0, 10) : undefined,
      sessionIds: Array.isArray(req.body?.sessionIds) ? req.body.sessionIds.map(String) : [],
      autoAppendOptOutFooter: req.body?.autoAppendOptOutFooter !== false,
      minDelaySec: Math.max(1, Math.min(300, Number(req.body?.minDelaySec) || 8)),
      maxDelaySec: Math.max(1, Math.min(600, Number(req.body?.maxDelaySec) || 18)),
      totalTargets: checkpoints.length,
      sentCount: 0,
      failedCount: 0,
      skippedCount: 0,
      pausedReason: null,
      resumeAt: scheduledStartAt,
      cooldownUntil: null,
      scheduledStartAt,
      lastProcessedJobId: null,
      consecutiveErrors: 0,
      flaggedSessionId: null,
      checkpoints,
      logs: [],
      createdAt: now,
      updatedAt: now,
    };
    upsertPersistentJob(job, true);
    deps.broadcastEvent('safeguards:job_updated', { campaignId, status: job.status, resumeAt: job.resumeAt });
    res.status(201).json({ success: true, campaign: job });
  });

  router.post('/campaigns/:id/start', deps.requireOperationsToken, (req: Request, res: Response) => {
    const out = deps.startCampaignJobById(String(req.params.id || ''));
    if (!out.ok) return res.status(400).json({ success: false, error: out.error });
    res.json({ success: true, status: out.status, campaignId: req.params.id });
  });

  router.post('/campaigns/:id/pause', deps.requireOperationsToken, (req: Request, res: Response) => {
    const resumeAt = parseIsoOrNull(req.body?.resumeAt);
    const reason = String(req.body?.reason || (resumeAt ? 'Paused with scheduled auto-resume' : 'Paused by admin'))
      .trim()
      .slice(0, 280);
    const out = deps.pauseCampaignJobById(String(req.params.id || ''), reason, resumeAt);
    if (!out.ok) return res.status(404).json({ success: false, error: out.error });
    appendJobLog(String(req.params.id), {
      recipient: '-',
      channel: getPersistentJob(String(req.params.id))?.channel || 'telegram',
      status: 'paused',
      detail: resumeAt ? `${reason} (resume at ${resumeAt})` : reason,
    });
    res.json({ success: true, status: out.status, resumeAt, campaignId: req.params.id });
  });

  router.post('/campaigns/:id/resume', deps.requireOperationsToken, (req: Request, res: Response) => {
    const out = deps.resumeCampaignJobById(String(req.params.id || ''));
    if (!out.ok) return res.status(400).json({ success: false, error: out.error });
    res.json({ success: true, status: out.status, campaignId: req.params.id });
  });

  router.post('/campaigns/:id/stop', deps.requireOperationsToken, (req: Request, res: Response) => {
    const reason = String(req.body?.reason || 'Stopped by administrator').trim().slice(0, 280);
    const out = deps.stopCampaignJobById(String(req.params.id || ''), reason);
    if (!out.ok) return res.status(404).json({ success: false, error: out.error });
    patchPersistentJob(String(req.params.id), { resumeAt: null, scheduledStartAt: null }, true);
    res.json({ success: true, status: 'stopped', campaignId: req.params.id });
  });

  router.get('/campaigns/:id/logs', deps.requireOperationsToken, (req: Request, res: Response) => {
    const job = getPersistentJob(String(req.params.id || ''));
    if (!job) {
      return res.status(404).json({ success: false, error: 'Campaign not found.' });
    }
    res.json({
      success: true,
      campaignId: job.campaignId,
      status: job.status,
      lastProcessedJobId: job.lastProcessedJobId,
      resumeAt: job.resumeAt,
      pausedReason: job.pausedReason,
      consecutiveErrors: job.consecutiveErrors,
      logs: job.logs,
    });
  });

  return router;
}
