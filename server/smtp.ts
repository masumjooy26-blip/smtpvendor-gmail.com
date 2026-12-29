import { parse as parseCsvSync } from 'csv-parse/sync';
import dns from 'dns/promises';
import net from 'net';
import nodemailer from 'nodemailer';
import tls from 'tls';
import { addHistoryLog, addReport } from './store.ts';

export interface PortProbeResult {
  host: string;
  port: number;
  reachable: boolean;
  tlsVerified: boolean;
  latencyMs: number;
  banner?: string;
  error?: string;
}

export async function probeSmtpPort(host: string, port: number): Promise<PortProbeResult> {
  const start = Date.now();
  const timeoutMs = 4500;
  const bannerWaitMs = 800;

  return new Promise((resolve) => {
    let settled = false;
    let socket: net.Socket | tls.TLSSocket | null = null;
    let timer: NodeJS.Timeout | null = null;
    let bannerTimer: NodeJS.Timeout | null = null;

    const done = (result: PortProbeResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (bannerTimer) clearTimeout(bannerTimer);
      if (socket) {
        socket.destroy();
        socket = null;
      }
      resolve(result);
    };

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (bannerTimer) clearTimeout(bannerTimer);
      if (socket) {
        socket.destroy();
        socket = null;
      }
    };

    timer = setTimeout(() => {
      done({
        host,
        port,
        reachable: false,
        tlsVerified: false,
        latencyMs: Date.now() - start,
        error: 'Connection timed out',
      });
    }, timeoutMs);

    const onError = (err: Error) => {
      done({
        host,
        port,
        reachable: false,
        tlsVerified: false,
        latencyMs: Date.now() - start,
        error: err.message,
      });
    };

    try {
      if (port === 465) {
        socket = tls.connect(
          {
            host,
            port,
            servername: host,
            rejectUnauthorized: false, // allow inspection of authorized flag
          },
          () => {
            const latencyMs = Date.now() - start;
            const tlsSocket = socket as tls.TLSSocket;

            socket!.once('data', (chunk) => {
              const banner = chunk.toString('utf-8').trim().slice(0, 120);
              done({
                host,
                port,
                reachable: true,
                tlsVerified: tlsSocket.authorized === true,
                latencyMs,
                banner,
              });
            });

            bannerTimer = setTimeout(() => {
              done({
                host,
                port,
                reachable: true,
                tlsVerified: tlsSocket.authorized === true,
                latencyMs,
              });
            }, bannerWaitMs);
          }
        );

        socket.on('error', onError);
        socket.on('timeout', onError);
      } else {
        socket = new net.Socket();
        (socket as net.Socket).setTimeout(timeoutMs);
        socket.on('timeout', onError);
        socket.on('error', onError);

        socket.connect(port, host, () => {
          const latencyMs = Date.now() - start;

          socket!.once('data', (chunk) => {
            const banner = chunk.toString('utf-8').trim().slice(0, 120);
            done({
              host,
              port,
              reachable: true,
              tlsVerified: false,
              latencyMs,
              banner,
            });
          });

          bannerTimer = setTimeout(() => {
            done({
              host,
              port,
              reachable: true,
              tlsVerified: false,
              latencyMs,
            });
          }, bannerWaitMs);
        });
      }
    } catch (err) {
      cleanup();
      const message = err instanceof Error ? err.message : 'Unknown probe error';
      done({
        host,
        port,
        reachable: false,
        tlsVerified: false,
        latencyMs: Date.now() - start,
        error: message,
      });
    }
  });
}

export async function testSmtpAuthentication(params: {
  host: string;
  port: number;
  email: string;
  appPassword: string;
  skipHistoryLog?: boolean;
}) {
  const { host, port, email, appPassword, skipHistoryLog = false } = params;
  const start = Date.now();
  const cleanPassword = appPassword.replace(/\s+/g, '');

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port === 587,
    auth: {
      user: email,
      pass: cleanPassword,
    },
    connectionTimeout: 6000,
    greetingTimeout: 5000,
    socketTimeout: 6000,
    debug: false,
    logger: false,
  });

  try {
    await transporter.verify();
    const latencyMs = Date.now() - start;

    if (!skipHistoryLog) {
      addHistoryLog({
        category: 'smtp',
        action: `SMTP Auth Verified: ${email}`,
        detail: `${host}:${port} authenticated cleanly in ${latencyMs}ms`,
        status: 'success',
      });
    }

    return {
      authenticated: true,
      host,
      port,
      email,
      latencyMs,
      message: 'SMTP authentication and App Password verified successfully.',
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const errorMessage = err instanceof Error ? err.message : 'SMTP verification failed';
    const isAuthError = errorMessage.toLowerCase().includes('auth') || errorMessage.toLowerCase().includes('535');

    if (!skipHistoryLog) {
      addHistoryLog({
        category: 'smtp',
        action: `SMTP Auth Failed: ${email}`,
        detail: `${host}:${port} — ${errorMessage}`,
        status: 'error',
      });
    }

    return {
      authenticated: false,
      host,
      port,
      email,
      latencyMs,
      message: isAuthError ? 'Authentication failed (check App Password)' : errorMessage,
    };
  } finally {
    try {
      transporter.close();
    } catch (_) {
      // best effort
    }
  }
}

export interface CsvSmtpAuditRow {
  rowNumber: number;
  email: string;
  smtpHost: string;
  port: number;
  syntaxValid: boolean;
  mxValid: boolean;
  mxRecords: string[];
  appPasswordConfigured: boolean;
  duplicate: boolean;
  status: 'healthy' | 'warning' | 'error';
  issue?: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeTableCell(value: any): string {
  let str = String(value || '').trim();
  str = str.replace(/\|/g, '\\|');
  str = str.replace(/[\r\n]+/g, ' ');
  return str;
}

export async function auditSmtpCsv(csvText: string, sourceName = 'uploaded_accounts.csv') {
  if (typeof csvText !== 'string' || csvText.trim().length === 0) {
    throw new Error('CSV input must be a non-empty string.');
  }

  const cleaned = csvText.replace(/^\uFEFF/, '');
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error('CSV file has no readable lines after cleaning.');
  }

  if (lines.length > 5000) {
    throw new Error('CSV exceeds safe size limit (5000 rows).');
  }

  const sample = lines.slice(0, 10).join('\n');
  const delimCounts = [',', '\t', '|', ';'].map((d) => ({
    d,
    count: sample.split(d).length - 1,
  }));
  delimCounts.sort((a, b) => b.count - a.count);
  const delimiter =
    delimCounts[0].count > 2
      ? delimCounts[0].d
      : sample.includes(':') && !sample.includes('://')
      ? ':'
      : ',';

  let rawRecords: string[][] = [];
  try {
    rawRecords = parseCsvSync(cleaned, {
      delimiter,
      skip_empty_lines: true,
      relax_column_count: true,
      relax_quotes: true,
      trim: true,
    }) as string[][];
  } catch (parseErr) {
    const msg = parseErr instanceof Error ? parseErr.message : String(parseErr);
    throw new Error(`CSV parse failed with delimiter "${delimiter}": ${msg}. Check file formatting.`);
  }

  const firstRow = rawRecords[0] || [];
  const hasHeader =
    firstRow.length > 0 &&
    !firstRow.some((c) => EMAIL_REGEX.test(String(c).trim())) &&
    firstRow.some((c) => /email|mail|user|host|port|pass/i.test(String(c)));

  const headers = hasHeader
    ? firstRow.map((h) => String(h).trim().toLowerCase().replace(/[\s-]+/g, '_'))
    : [];
  const dataRows = hasHeader ? rawRecords.slice(1) : rawRecords;

  const seenEmails = new Set<string>();
  const domainMxCache = new Map<string, { valid: boolean; records: string[] }>();

  const results: CsvSmtpAuditRow[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    const cells = dataRows[i].map((c) => String(c || '').trim());
    const row: Record<string, string> = {};
    if (hasHeader) {
      headers.forEach((h, idx) => {
        if (h) row[h] = cells[idx] || '';
      });
    }

    let email = (
      row.email ||
      row.e_mail ||
      row.mail ||
      row.address ||
      row.user ||
      cells.find((c) => EMAIL_REGEX.test(c)) ||
      cells[0] ||
      ''
    ).trim();

    const smtpHost = (row.smtp_host || row.host || row.smtp || 'smtp.gmail.com').trim();
    const port = Number(row.port || row.smtp_port || 587) || 587;
    const appPwdFlag = String(
      row.app_password_set || row.app_password || row.password || row.pass || ''
    ).trim();
    const appPasswordConfigured =
      appPwdFlag.length > 0 && !['no', 'false', '0', 'none', ''].includes(appPwdFlag.toLowerCase());

    const syntaxValid = EMAIL_REGEX.test(email);
    const normalizedEmail = email.toLowerCase();
    const duplicate = normalizedEmail.length > 0 && seenEmails.has(normalizedEmail);
    if (normalizedEmail) seenEmails.add(normalizedEmail);

    let mxValid = false;
    let mxRecords: string[] = [];
    if (syntaxValid && normalizedEmail.includes('@')) {
      const domain = normalizedEmail.split('@')[1];
      if (!domain) {
        mxValid = false;
      } else {
        const cached = domainMxCache.get(domain);
        if (cached) {
          mxValid = cached.valid;
          mxRecords = cached.records;
        } else {
          try {
            const mx = await dns.resolveMx(domain);
            mxRecords = mx
              .sort((a, b) => a.priority - b.priority)
              .map((m) => m.exchange);
            mxValid = mxRecords.length > 0;
          } catch {
            mxValid = false;
            mxRecords = [];
          }
          domainMxCache.set(domain, { valid: mxValid, records: mxRecords });
        }
      }
    }

    const issues: string[] = [];
    let status: 'healthy' | 'warning' | 'error' = 'healthy';

    if (!syntaxValid) {
      status = 'error';
      issues.push('Invalid email syntax');
    } else if (!mxValid) {
      status = 'error';
      issues.push('No MX DNS records');
    }
    if (duplicate) {
      status = status === 'error' ? 'error' : 'warning';
      issues.push('Duplicate account entry');
    }
    if (!appPasswordConfigured) {
      status = status === 'error' ? 'error' : 'warning';
      issues.push('App Password missing');
    }

    const rowNumber = hasHeader ? i + 2 : i + 1;

    results.push({
      rowNumber,
      email: email || '(empty)',
      smtpHost,
      port,
      syntaxValid,
      mxValid,
      mxRecords: mxRecords.slice(0, 3),
      appPasswordConfigured,
      duplicate,
      status,
      issue: issues.length > 0 ? issues.join('; ') : undefined,
    });
  }

  const healthyCount = results.filter((r) => r.status === 'healthy').length;
  const warningCount = results.filter((r) => r.status === 'warning').length;
  const errorCount = results.filter((r) => r.status === 'error').length;

  const markdown = [
    `# SMTP Account Audit Report — ${sourceName}`,
    `Generated: ${new Date().toISOString()}`,
    `- Total Accounts: ${results.length}`,
    `- Healthy: ${healthyCount}`,
    `- Warnings: ${warningCount}`,
    `- Errors: ${errorCount}`,
    '',
    '| # | Email | Host:Port | MX Valid | App Password | Status | Notes |',
    '|---|---|---|---|---|---|---|',
    ...results.map(
      (r) =>
        `| ${r.rowNumber} | ${escapeTableCell(r.email)} | ${escapeTableCell(`${r.smtpHost}:${r.port}`)} | ${
          r.mxValid ? 'Yes' : 'No'
        } | ${r.appPasswordConfigured ? 'Configured' : 'Missing'} | ${r.status.toUpperCase()} | ${escapeTableCell(
          r.issue || 'OK'
        )} |`
    ),
  ].join('\n');

  let report;
  try {
    report = addReport({
      type: 'smtp_audit',
      title: `SMTP Audit: ${sourceName}`,
      summary: `Audited ${results.length} rows (${healthyCount} healthy, ${warningCount} warnings, ${errorCount} errors).`,
      metrics: [
        { label: 'Total Accounts', value: String(results.length) },
        { label: 'Healthy', value: String(healthyCount) },
        { label: 'Warnings', value: String(warningCount) },
        { label: 'Errors', value: String(errorCount) },
      ],
      markdown,
    });
  } catch (e) {
    console.error('Failed to create report object:', e);
    report = { id: 'report-failed' };
  }

  try {
    addHistoryLog({
      category: 'smtp',
      action: `CSV SMTP Audit Completed (${sourceName})`,
      detail: `${healthyCount}/${results.length} healthy rows`,
      status: errorCount > 0 ? 'warning' : 'success',
    });
  } catch (e) {
    console.error('History log failed:', e);
  }

  return {
    rows: results,
    summary: {
      total: results.length,
      healthyCount,
      warningCount,
      errorCount,
    },
    report,
  };
}

export async function generateFullSmtpHealthReport(params: {
  host: string;
  authCheckedEmail?: string;
  authSuccess?: boolean;
  csvSummary?: { total: number; healthyCount: number; warningCount: number; errorCount: number };
}) {
  const host = params.host?.trim() || 'smtp.gmail.com';
  const isGmail = host.toLowerCase().includes('gmail');

  const ports = await Promise.all([
    probeSmtpPort(host, 587),
    probeSmtpPort(host, 465),
    probeSmtpPort(host, 25),
  ]);

  let mxDomain = isGmail ? 'gmail.com' : host;
  if (!isGmail) {
    const parts = host.toLowerCase().split('.');
    if (parts.length >= 2) mxDomain = parts.slice(-2).join('.');
  }

  let mxRecords: string[] = [];
  try {
    const mx = await dns.resolveMx(mxDomain);
    mxRecords = mx
      .sort((a, b) => a.priority - b.priority)
      .map((m) => `${m.exchange} (prio ${m.priority})`);
  } catch {
    mxRecords = [];
  }

  const reachablePorts = ports.filter((p) => p.reachable).length;
  const reachableLatencies = ports.filter((p) => p.reachable).map((p) => p.latencyMs);
  const avgLatency =
    reachableLatencies.length > 0
      ? Math.round(reachableLatencies.reduce((sum, lat) => sum + lat, 0) / reachableLatencies.length)
      : 0;

  const lines = [
    `# ${isGmail ? 'Gmail' : host} SMTP Health Report`,
    `Generated: ${new Date().toISOString()}`,
    `Target Host: ${host}`,
    '',
    '## 1. Port & TLS Reachability',
    ...ports.map(
      (p) =>
        `- Port ${p.port}: ${p.reachable ? 'REACHABLE' : 'BLOCKED'} (${p.latencyMs} ms)${
          p.tlsVerified ? ' · TLS Verified' : ''
        }${p.banner ? ` · Banner: ${p.banner}` : ''}${p.error ? ` · Error: ${p.error}` : ''}`
    ),
    '',
    `## 2. ${mxDomain.toUpperCase()} MX DNS Records`,
    ...(mxRecords.length > 0
      ? mxRecords.map((m) => `- ${m}`)
      : ['- Unable to resolve MX records']),
    '',
    '## 3. Authentication & App Password Status',
    params.authCheckedEmail
      ? `- Account Tested: ${params.authCheckedEmail} · Result: ${
          params.authSuccess ? 'AUTHENTICATED' : 'FAILED'
        }`
      : '- No live App Password login tested in this report run.',
  ];

  if (params.csvSummary) {
    lines.push(
      '',
      '## 4. CSV Account Audit Summary',
      `- Total: ${params.csvSummary.total}, Healthy: ${params.csvSummary.healthyCount}, Warnings: ${params.csvSummary.warningCount}, Errors: ${params.csvSummary.errorCount}`
    );
  }

  let report;
  try {
    report = addReport({
      type: 'smtp_audit',
      title: `SMTP Health Report (${host})`,
      summary: `${reachablePorts}/3 ports reachable (${avgLatency}ms avg) · ${mxRecords.length} MX records`,
      metrics: [
        { label: 'Ports Open', value: `${reachablePorts}/3` },
        { label: 'Avg Latency', value: `${avgLatency} ms` },
        { label: 'MX Records', value: String(mxRecords.length) },
        {
          label: 'Auth Check',
          value: params.authCheckedEmail
            ? params.authSuccess
              ? 'Verified'
              : 'Failed'
            : 'Not Run',
        },
      ],
      markdown: lines.join('\n'),
    });
  } catch (e) {
    console.error('Report creation failed:', e);
    report = { id: 'report-failed' };
  }

  try {
    addHistoryLog({
      category: 'smtp',
      action: `Generated SMTP Health Report (${host})`,
      detail: `${reachablePorts}/3 ports open · ${mxRecords.length} MX records`,
      status: reachablePorts > 0 ? 'success' : 'warning',
    });
  } catch (e) {
    console.error('History log failed:', e);
  }

  return { ports, mxRecords, report };
}
