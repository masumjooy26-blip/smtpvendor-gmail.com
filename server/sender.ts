import { parse as parseCsvSync } from 'csv-parse/sync';
import dns from 'dns/promises';
import net from 'net';
import nodemailer, { type Transporter } from 'nodemailer';
import { type ResolvedAuthContext, recordWorkerAuditAction } from './auth.ts';
import { type SenderCampaignRecord, addHistoryLog, loadState, saveState } from './store.ts';

export interface SmtpSenderInput {
  id: string;
  host: string;
  port: number;
  email: string;
  appPassword: string;
  fromName?: string;
  replyTo?: string;
}

export interface SenderRecipientInput {
  email: string;
  name?: string;
  fields?: Record<string, string>;
}

export interface SenderAttachmentInput {
  filename: string;
  contentBase64: string;
  contentType?: string;
}

export interface CampaignStreamEvent {
  type: 'start' | 'sending' | 'sent' | 'failed' | 'complete' | 'error';
  campaignId?: string;
  index?: number;
  total?: number;
  recipientEmail?: string;
  senderEmail?: string;
  messageId?: string;
  latencyMs?: number;
  sentCount?: number;
  failedCount?: number;
  error?: string;
  aborted?: boolean;
  elapsedMs?: number;
  campaign?: SenderCampaignRecord;
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  if (!clean) return true;
  if (
    clean === '::' ||
    clean === '::0' ||
    clean === '::1' ||
    clean === '0:0:0:0:0:0:0:0' ||
    clean === '0:0:0:0:0:0:0:1' ||
    clean.startsWith('fc') ||
    clean.startsWith('fd') ||
    clean.startsWith('fe80:')
  ) {
    return true;
  }
  const v4 = clean.startsWith('::ffff:') ? clean.slice(7) : clean;
  const parts = v4.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export async function assertPublicSmtpHost(hostInput: string): Promise<string> {
  const host = String(hostInput || '').trim().toLowerCase();
  if (!host || host.length > 200) {
    throw new Error('Valid SMTP host is required.');
  }
  if (
    host === 'localhost' ||
    host === 'localhost.localdomain' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error(`SMTP host "${host}" is blocked for security.`);
  }
  if (net.isIP(host)) {
    if (isPrivateOrLoopbackIp(host)) {
      throw new Error(`Private/loopback SMTP IP "${host}" is blocked.`);
    }
    return host;
  }
  try {
    const records = await dns.lookup(host, { all: true });
    for (const resolved of records) {
      if (resolved?.address && isPrivateOrLoopbackIp(resolved.address)) {
        throw new Error(`SMTP host "${host}" resolved to restricted internal IP.`);
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('restricted internal')) {
      throw err;
    }
    // DNS failures will surface clearly during transporter verify/send
  }
  return host;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeEmailHtml(html: string): string {
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, 'blocked:');
}

export function resolveSpintax(input: string): string {
  let out = input;
  for (let pass = 0; pass < 4; pass++) {
    if (!/\{[^{}]+\}/.test(out)) break;
    const next = out.replace(/\{([^{}]+)\}/g, (_match, group: string) => {
      const options = group.split('|');
      if (options.length <= 1) return _match;
      return options[Math.floor(Math.random() * options.length)] ?? options[0];
    });
    if (next === out) break;
    out = next;
  }
  return out;
}

export function applyMergeTags(
  template: string,
  recipient: SenderRecipientInput,
  escapeValuesForHtml: boolean
): string {
  const email = String(recipient.email || '').trim();
  const fullName = String(recipient.name || recipient.fields?.name || email.split('@')[0] || '').trim();
  const firstName = fullName.split(/\s+/)[0] || fullName;

  const lookup = new Map<string, string>();
  if (recipient.fields) {
    for (const [k, v] of Object.entries(recipient.fields)) {
      lookup.set(k.trim().toLowerCase(), String(v ?? ''));
    }
  }
  lookup.set('email', email);
  lookup.set('name', fullName);
  lookup.set('first_name', firstName);

  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, key: string) => {
    const raw = lookup.get(key.toLowerCase()) ?? '';
    return escapeValuesForHtml ? escapeHtml(raw) : raw;
  });
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseRecipientsBulk(rawText: string): {
  recipients: SenderRecipientInput[];
  columns: string[];
  skippedCount: number;
} {
  const cleaned = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    throw new Error('Paste or upload recipient emails / CSV data first.');
  }

  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const firstLine = lines[0] || '';
  let delimiter = ',';
  for (const cand of ['\t', '|', ';', ',']) {
    if (firstLine.includes(cand)) {
      delimiter = cand;
      break;
    }
  }

  const rows: string[][] = parseCsvSync(cleaned, {
    delimiter,
    skip_empty_lines: true,
    relax_column_count: true,
    relax_quotes: true,
    trim: true,
  });

  if (rows.length === 0) {
    throw new Error('No recipient rows found.');
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const firstRowJoined = rows[0].join(' ').toLowerCase();
  const hasHeader =
    !rows[0].some((c) => emailRegex.test(c.trim())) &&
    /(email|mail|recipient|client|name|phone|company)/i.test(firstRowJoined);

  const headers = hasHeader
    ? rows[0].map((h, i) =>
        String(h || `col_${i + 1}`)
          .trim()
          .toLowerCase()
          .replace(/\s+/g, '_')
      )
    : ['email', 'name', 'company', 'note'];

  const dataRows = hasHeader ? rows.slice(1) : rows;
  const seen = new Set<string>();
  const recipients: SenderRecipientInput[] = [];
  let skippedCount = 0;

  for (const cols of dataRows) {
    let email = '';
    const fields: Record<string, string> = {};

    const emailColIdx = headers.findIndex((h) => h === 'email' || h === 'e-mail' || h.includes('email') || h.includes('mail'));
    if (emailColIdx >= 0 && cols[emailColIdx] && emailRegex.test(cols[emailColIdx].trim())) {
      email = cols[emailColIdx].trim().toLowerCase();
    } else {
      const found = cols.find((c) => emailRegex.test(String(c || '').trim()));
      if (found) email = String(found).trim().toLowerCase();
    }

    if (!email || seen.has(email)) {
      skippedCount++;
      continue;
    }
    seen.add(email);

    cols.forEach((val, idx) => {
      const colName = headers[idx] || `col_${idx + 1}`;
      fields[colName] = String(val ?? '').trim();
    });
    fields.email = email;

    const nameVal =
      fields.name ||
      fields.full_name ||
      fields.client_name ||
      fields.first_name ||
      email.split('@')[0];
    fields.name = nameVal;

    recipients.push({
      email,
      name: nameVal,
      fields,
    });
  }

  return {
    recipients,
    columns: Array.from(new Set(['email', 'name', ...headers])),
    skippedCount,
  };
}

export async function verifySenderAccount(sender: SmtpSenderInput): Promise<{
  ok: boolean;
  latencyMs: number;
  detail: string;
}> {
  const started = Date.now();
  const host = await assertPublicSmtpHost(sender.host || 'smtp.gmail.com');
  const port = Number(sender.port) === 465 ? 465 : 587;
  const email = String(sender.email || '').trim();
  const pass = String(sender.appPassword || '').replace(/\s+/g, '');

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, latencyMs: 0, detail: 'Valid SMTP email is required.' };
  }
  if (!pass) {
    return { ok: false, latencyMs: 0, detail: 'SMTP password / App Password is required.' };
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user: email, pass },
    connectionTimeout: 9000,
    greetingTimeout: 7000,
    socketTimeout: 10000,
  });

  try {
    await transporter.verify();
    return {
      ok: true,
      latencyMs: Date.now() - started,
      detail: `Verified ${email} on ${host}:${port}`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      detail: err instanceof Error ? err.message : 'SMTP verification failed',
    };
  } finally {
    transporter.close();
  }
}

export async function runSmtpCampaignStream(params: {
  campaignName?: string;
  senders: SmtpSenderInput[];
  recipients: SenderRecipientInput[];
  subject: string;
  htmlBody: string;
  textBody?: string;
  unsubscribeHeader?: string;
  delayMs?: number;
  jitterMs?: number;
  rotateAfter?: number;
  attachments?: SenderAttachmentInput[];
  auth?: ResolvedAuthContext;
  signal?: AbortSignal;
  onEvent: (event: CampaignStreamEvent) => void;
}) {
  const startedAt = Date.now();
  const senders = (params.senders || []).filter(
    (s) => s && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s.email || '').trim()) && String(s.appPassword || '').trim()
  );
  if (senders.length === 0) {
    throw new Error('Add at least one valid SMTP sender account with App Password / SMTP Password.');
  }

  // Validate all SMTP hosts up front (SSRF guard)
  const validatedSenders: Array<SmtpSenderInput & { cleanHost: string; cleanPort: number; cleanPass: string }> = [];
  for (const s of senders) {
    const cleanHost = await assertPublicSmtpHost(s.host || 'smtp.gmail.com');
    const cleanPort = Number(s.port) === 465 ? 465 : Number(s.port) === 25 ? 25 : 587;
    const cleanPass =
      cleanHost.includes('gmail.com') || s.appPassword.replace(/\s+/g, '').length === 16
        ? s.appPassword.replace(/\s+/g, '')
        : s.appPassword;
    validatedSenders.push({
      ...s,
      email: s.email.trim(),
      cleanHost,
      cleanPort,
      cleanPass,
    });
  }

  const recipients = (params.recipients || []).filter((r) =>
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(r?.email || '').trim())
  );
  if (recipients.length === 0) {
    throw new Error('Provide at least one valid recipient email.');
  }

  const subjectTpl = String(params.subject || '').trim();
  const htmlTpl = String(params.htmlBody || '').trim();
  const textTpl = String(params.textBody || '').trim();
  if (!subjectTpl) throw new Error('Email subject is required.');
  if (!htmlTpl && !textTpl) throw new Error('Email body content is required.');

  // Enforce Worker Permissions & Daily Send Limit
  const todayStr = new Date().toISOString().slice(0, 10);
  if (params.auth?.role === 'worker') {
    if (!params.auth.permissions.canSendBulkMail) {
      throw new Error('Permission denied: Master Admin disabled Bulk Mail Sending for your worker account.');
    }
    const state = loadState();
    const w = state.workers.find((item) => item.id === params.auth?.workerId);
    if (!w || !w.enabled) {
      throw new Error('Worker account is suspended or missing.');
    }
    const sentToday = w.lastSentDate === todayStr ? w.emailsSentToday || 0 : 0;
    const remaining = Math.max(0, w.permissions.dailySendLimit - sentToday);
    if (recipients.length > remaining) {
      throw new Error(
        `Daily worker send quota exceeded: ${remaining} email(s) remaining today (limit ${w.permissions.dailySendLimit}).`
      );
    }
  }

  // Validate attachments (max 3 files, 5 MB decoded total)
  const mailAttachments: Array<{ filename: string; content: Buffer; contentType?: string }> = [];
  let totalAttachBytes = 0;
  for (const att of (params.attachments || []).slice(0, 3)) {
    if (!att?.filename || !att?.contentBase64) continue;
    const buf = Buffer.from(String(att.contentBase64), 'base64');
    totalAttachBytes += buf.length;
    if (totalAttachBytes > 5 * 1024 * 1024) {
      throw new Error('Total attachment size exceeds 5 MB limit.');
    }
    mailAttachments.push({
      filename: String(att.filename).replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 100),
      content: buf,
      contentType: att.contentType ? String(att.contentType) : undefined,
    });
  }

  const delayMs = Math.max(150, Math.min(60000, Number(params.delayMs ?? 1200) || 1200));
  const jitterMs = Math.max(0, Math.min(15000, Number(params.jitterMs ?? 400) || 0));
  const rotateAfter = Math.max(1, Math.min(500, Math.floor(Number(params.rotateAfter ?? 10) || 10)));
  const campaignId = `cmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const campaignName =
    String(params.campaignName || '').trim() || `Campaign ${new Date().toLocaleDateString('en-US')}`;

  params.onEvent({
    type: 'start',
    campaignId,
    total: recipients.length,
    sentCount: 0,
    failedCount: 0,
  });

  // Create reusable transporters lazily per sender
  const transporters = new Map<string, Transporter>();
  const brokenSenders = new Set<string>();

  const getTransporter = (s: (typeof validatedSenders)[number]) => {
    let tr = transporters.get(s.id);
    if (!tr) {
      tr = nodemailer.createTransport({
        host: s.cleanHost,
        port: s.cleanPort,
        secure: s.cleanPort === 465,
        pool: true,
        maxConnections: 2,
        auth: { user: s.email, pass: s.cleanPass },
        connectionTimeout: 10000,
        greetingTimeout: 8000,
        socketTimeout: 12000,
      });
      transporters.set(s.id, tr);
    }
    return tr;
  };

  let sentCount = 0;
  let failedCount = 0;
  let aborted = false;
  let senderCursor = 0;
  let usedOnCurrentSender = 0;

  const pickNextHealthySender = () => {
    for (let offset = 0; offset < validatedSenders.length; offset++) {
      const idx = (senderCursor + offset) % validatedSenders.length;
      const cand = validatedSenders[idx];
      if (!brokenSenders.has(cand.id)) {
        if (offset > 0) {
          senderCursor = idx;
          usedOnCurrentSender = 0;
        }
        return cand;
      }
    }
    return null;
  };

  try {
    for (let i = 0; i < recipients.length; i++) {
      if (params.signal?.aborted) {
        aborted = true;
        break;
      }

      if (usedOnCurrentSender >= rotateAfter && validatedSenders.length > 1) {
        senderCursor = (senderCursor + 1) % validatedSenders.length;
        usedOnCurrentSender = 0;
      }

      const activeSender = pickNextHealthySender();
      if (!activeSender) {
        failedCount += recipients.length - i;
        params.onEvent({
          type: 'failed',
          campaignId,
          index: i,
          total: recipients.length,
          recipientEmail: recipients[i].email,
          senderEmail: 'None',
          error: 'All SMTP senders failed authentication or were disabled.',
          sentCount,
          failedCount,
        });
        break;
      }

      const rec = recipients[i];
      params.onEvent({
        type: 'sending',
        campaignId,
        index: i,
        total: recipients.length,
        recipientEmail: rec.email,
        senderEmail: activeSender.email,
        sentCount,
        failedCount,
      });

      const resolvedSubject = applyMergeTags(resolveSpintax(subjectTpl), rec, false);
      const resolvedHtml = htmlTpl
        ? sanitizeEmailHtml(applyMergeTags(resolveSpintax(htmlTpl), rec, true))
        : '';
      const resolvedText = textTpl
        ? applyMergeTags(resolveSpintax(textTpl), rec, false)
        : stripHtmlTags(resolvedHtml);

      const fromHeader = activeSender.fromName?.trim()
        ? `"${activeSender.fromName.replace(/"/g, '')}" <${activeSender.email}>`
        : activeSender.email;

      const sendStart = Date.now();
      try {
        const transporter = getTransporter(activeSender);
        const info = await transporter.sendMail({
          from: fromHeader,
          to: rec.email,
          replyTo: activeSender.replyTo?.trim() || undefined,
          subject: resolvedSubject,
          text: resolvedText,
          html: resolvedHtml || undefined,
          attachments: mailAttachments.length > 0 ? mailAttachments : undefined,
          headers: params.unsubscribeHeader?.trim()
            ? { 'List-Unsubscribe': `<${params.unsubscribeHeader.trim()}>` }
            : undefined,
        });

        sentCount++;
        usedOnCurrentSender++;

        params.onEvent({
          type: 'sent',
          campaignId,
          index: i,
          total: recipients.length,
          recipientEmail: rec.email,
          senderEmail: activeSender.email,
          messageId: info.messageId,
          latencyMs: Date.now() - sendStart,
          sentCount,
          failedCount,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'SMTP send failed';
        if (/535|Invalid login|Username and Password not accepted|EAUTH/i.test(msg)) {
          brokenSenders.add(activeSender.id);
        }
        failedCount++;
        usedOnCurrentSender++;

        params.onEvent({
          type: 'failed',
          campaignId,
          index: i,
          total: recipients.length,
          recipientEmail: rec.email,
          senderEmail: activeSender.email,
          error: msg.slice(0, 180),
          latencyMs: Date.now() - sendStart,
          sentCount,
          failedCount,
        });
      }

      if (i < recipients.length - 1 && !params.signal?.aborted) {
        const wait = delayMs + (jitterMs > 0 ? Math.floor(Math.random() * jitterMs) : 0);
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  } finally {
    for (const tr of transporters.values()) {
      try {
        tr.close();
      } catch {
        // ignore close errors
      }
    }
  }

  const campaignRecord: SenderCampaignRecord = {
    id: campaignId,
    name: campaignName,
    subject: subjectTpl.slice(0, 140),
    totalRecipients: recipients.length,
    sentCount,
    failedCount,
    senderPoolCount: validatedSenders.length,
    operatorRole: params.auth?.role === 'worker' ? 'worker' : 'master',
    operatorName: params.auth?.displayName || 'Master Admin',
    createdAt: new Date().toISOString(),
  };

  // Persist campaign summary metadata + worker send quota counters (NO SMTP passwords stored)
  const state = loadState();
  state.senderCampaigns = [campaignRecord, ...(state.senderCampaigns || [])].slice(0, 40);
  if (params.auth?.role === 'worker' && params.auth.workerId && sentCount > 0) {
    const wIdx = state.workers.findIndex((w) => w.id === params.auth?.workerId);
    if (wIdx !== -1) {
      const w = state.workers[wIdx];
      const baseToday = w.lastSentDate === todayStr ? w.emailsSentToday || 0 : 0;
      state.workers[wIdx] = {
        ...w,
        emailsSentToday: baseToday + sentCount,
        emailsSentTotal: (w.emailsSentTotal || 0) + sentCount,
        lastSentDate: todayStr,
        lastActionAt: new Date().toISOString(),
      };
    }
  }
  saveState(state);

  addHistoryLog({
    category: 'smtp',
    action: `SMTP Data Sender Campaign: ${campaignName}`,
    detail: `Sent: ${sentCount} · Failed: ${failedCount} · Pool: ${validatedSenders.length} SMTP(s) · Operator: ${campaignRecord.operatorName}`,
    status: failedCount === 0 && sentCount > 0 ? 'success' : sentCount > 0 ? 'warning' : 'error',
  });

  if (params.auth?.role === 'worker') {
    recordWorkerAuditAction(
      params.auth,
      `SMTP Campaign: ${campaignName}`,
      `Sent ${sentCount}/${recipients.length} emails (${failedCount} failed)`
    );
  }

  params.onEvent({
    type: 'complete',
    campaignId,
    sentCount,
    failedCount,
    aborted,
    elapsedMs: Date.now() - startedAt,
    campaign: campaignRecord,
  });
}
