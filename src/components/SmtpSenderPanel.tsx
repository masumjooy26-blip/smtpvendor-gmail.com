import {
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  History,
  Paperclip,
  Play,
  Plus,
  Send,
  Server,
  Square,
  Trash2,
  Upload,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccountSecurityProfile,
  Lang,
  SenderCampaignRecord,
  SenderRecipient,
  SessionAccountSecrets,
  SmtpSenderAccount,
} from '../types';
import { authFetch } from '../utils/authFetch';

interface SmtpSenderPanelProps {
  lang: Lang;
  sessionSecrets: SessionAccountSecrets;
  accountProfiles?: AccountSecurityProfile[];
  canSendBulkMail: boolean;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

interface DeliveryLogItem {
  id: string;
  recipientEmail: string;
  senderEmail: string;
  status: 'sent' | 'failed';
  detail: string;
  latencyMs: number;
  timestamp: string;
}

interface LocalAttachment {
  filename: string;
  contentBase64: string;
  contentType: string;
  size: number;
}

const DEFAULT_HTML_TEMPLATE = `<div style="font-family: Arial, sans-serif; color: #1e293b; line-height: 1.6; max-width: 600px;">
  <h2 style="margin-bottom: 8px; color: #0f172a;">{Hello|Hi|Greetings} {{name}},</h2>
  <p>Hope you are doing great! We have fresh verified offers available for <strong>{{company}}</strong> from <strong>MHITSOLUTION</strong>.</p>
  <p>Reply directly to this email if you want pricing or sample delivery details.</p>
  <p style="margin-top: 18px; color: #475569; font-size: 13px;">Best regards,<br/>Abdulla Al Noman · MHITSOLUTION</p>
</div>`;

function buildPreviewHtml(rawHtml: string, recipient?: SenderRecipient): string {
  if (!recipient) return rawHtml;
  const email = recipient.email;
  const name = recipient.name || email.split('@')[0] || '';
  const firstName = name.split(/\s+/)[0] || name;
  return rawHtml
    .replace(/\{\{\s*email\s*\}\}/gi, email)
    .replace(/\{\{\s*name\s*\}\}/gi, name)
    .replace(/\{\{\s*first_name\s*\}\}/gi, firstName)
    .replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, k: string) => {
      return recipient.fields?.[k.toLowerCase()] ?? '';
    });
}

export function SmtpSenderPanel({
  lang,
  sessionSecrets,
  accountProfiles = [],
  canSendBulkMail,
  onNotify,
}: SmtpSenderPanelProps) {
  // SMTP Pool (kept in React RAM only)
  const [senders, setSenders] = useState<SmtpSenderAccount[]>([]);
  const [singleHost, setSingleHost] = useState('smtp.gmail.com');
  const [singlePort, setSinglePort] = useState(587);
  const [singleEmail, setSingleEmail] = useState('');
  const [singlePass, setSinglePass] = useState('');
  const [singleFromName, setSingleFromName] = useState('MHITSOLUTION');
  const [singleReplyTo, setSingleReplyTo] = useState('');
  const [bulkSmtpText, setBulkSmtpText] = useState('');
  const [showBulkSmtpBox, setShowBulkSmtpBox] = useState(false);

  // Recipients Data
  const [recipientText, setRecipientText] = useState('');
  const [recipients, setRecipients] = useState<SenderRecipient[]>([]);
  const [mergeColumns, setMergeColumns] = useState<string[]>(['email', 'name', 'company']);
  const recipientCsvRef = useRef<HTMLInputElement | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);

  // Composer
  const [campaignName, setCampaignName] = useState('Client Outreach Campaign');
  const [subject, setSubject] = useState('{Special Offer|Quick Update} for {{name}} — MHITSOLUTION');
  const [htmlBody, setHtmlBody] = useState(DEFAULT_HTML_TEMPLATE);
  const [unsubscribeHeader, setUnsubscribeHeader] = useState('');
  const [attachments, setAttachments] = useState<LocalAttachment[]>([]);
  const [showPreview, setShowPreview] = useState(false);

  // Pacing & Rotation
  const [delayMs, setDelayMs] = useState(1200);
  const [jitterMs, setJitterMs] = useState(400);
  const [rotateAfter, setRotateAfter] = useState(10);

  // Live Campaign Runner
  const [running, setRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const [liveState, setLiveState] = useState<{
    total: number;
    processed: number;
    sent: number;
    failed: number;
    currentRecipient: string;
    currentSender: string;
    finished: boolean;
    aborted: boolean;
  } | null>(null);
  const [logs, setLogs] = useState<DeliveryLogItem[]>([]);
  const [campaigns, setCampaigns] = useState<SenderCampaignRecord[]>([]);

  const loadCampaigns = useCallback(async () => {
    try {
      const res = await authFetch('/api/sender/campaigns');
      const data = (await res.json()) as { campaigns?: SenderCampaignRecord[] };
      if (res.ok && data.campaigns) {
        setCampaigns(data.campaigns);
      }
    } catch {
      // ignore initial history load fail
    }
  }, []);

  useEffect(() => {
    void loadCampaigns();
  }, [loadCampaigns]);

  const handleAddSingleSmtp = (e: FormEvent) => {
    e.preventDefault();
    const email = singleEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !singlePass.trim()) {
      onNotify(
        lang === 'bn'
          ? 'সঠিক SMTP ইমেইল ও App Password দিন।'
          : 'Valid SMTP email and App Password are required.',
        'error'
      );
      return;
    }
    const next: SmtpSenderAccount = {
      id: `smtp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      host: singleHost.trim() || 'smtp.gmail.com',
      port: singlePort === 465 ? 465 : 587,
      email,
      appPassword: singlePass.trim(),
      fromName: singleFromName.trim() || undefined,
      replyTo: singleReplyTo.trim() || undefined,
    };
    setSenders((prev) => [next, ...prev.filter((s) => s.email !== email)]);
    setSingleEmail('');
    setSinglePass('');
    onNotify(lang === 'bn' ? `${email} SMTP পুলে যোগ হয়েছে।` : `Added ${email} to SMTP pool.`);
  };

  const handleParseBulkSmtp = () => {
    const lines = bulkSmtpText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    const added: SmtpSenderAccount[] = [];
    for (const line of lines) {
      const delim = line.includes('|') ? '|' : line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
      const parts = line.split(delim).map((p) => p.trim());
      const email = (parts[0] || '').toLowerCase();
      const pass = parts[1] || '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !pass) continue;
      added.push({
        id: `smtp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        email,
        appPassword: pass,
        host: parts[2] || 'smtp.gmail.com',
        port: Number(parts[3]) === 465 ? 465 : 587,
        fromName: parts[4] || singleFromName.trim() || 'MHITSOLUTION',
      });
    }

    if (added.length === 0) {
      onNotify(
        lang === 'bn'
          ? 'সঠিক ফরম্যাটে email,app_password দিন।'
          : 'No valid email,app_password lines detected.',
        'error'
      );
      return;
    }

    setSenders((prev) => {
      const map = new Map(prev.map((s) => [s.email, s]));
      for (const item of added) map.set(item.email, item);
      return Array.from(map.values());
    });
    setBulkSmtpText('');
    setShowBulkSmtpBox(false);
    onNotify(
      lang === 'bn'
        ? `${added.length}টি SMTP অ্যাকাউন্ট পুলে লোড হয়েছে।`
        : `Loaded ${added.length} SMTP account(s) into sender pool.`
    );
  };

  const handleImportFromAccountsHub = () => {
    const imported: SmtpSenderAccount[] = [];
    for (const [accId, appPass] of Object.entries(sessionSecrets.appPasswords || {})) {
      if (!appPass) continue;
      const prof = accountProfiles.find((p) => p.id === accId);
      if (!prof) continue;
      imported.push({
        id: `smtp_${accId}`,
        email: prof.email,
        appPassword: appPass,
        host: prof.smtpHost || 'smtp.gmail.com',
        port: prof.smtpPort === 465 ? 465 : 587,
        fromName: singleFromName.trim() || prof.label || 'MHITSOLUTION',
        verified: prof.appPasswordVerified,
      });
    }
    if (imported.length === 0) {
      onNotify(
        lang === 'bn'
          ? 'অ্যাকাউন্টস কন্ট্রোল ট্যাবে ১৬-ডিজিট App Password সহ কোনো অ্যাকাউন্ট লোড করা নেই।'
          : 'No accounts with App Passwords found in memory from Accounts Hub.',
        'error'
      );
      return;
    }
    setSenders((prev) => {
      const map = new Map(prev.map((s) => [s.email, s]));
      for (const item of imported) map.set(item.email, item);
      return Array.from(map.values());
    });
    onNotify(
      lang === 'bn'
        ? `অ্যাকাউন্টস হাব থেকে ${imported.length}টি SMTP অ্যাকাউন্ট ইমপোর্ট হয়েছে।`
        : `Imported ${imported.length} SMTP account(s) from Accounts Hub.`
    );
  };

  const handleVerifySmtp = async (sender: SmtpSenderAccount) => {
    try {
      const res = await authFetch('/api/sender/verify-smtp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sender),
      });
      const data = (await res.json()) as { ok?: boolean; detail?: string; error?: string };
      if (!res.ok) throw new Error(data.error || 'Verify failed');
      setSenders((prev) =>
        prev.map((s) =>
          s.id === sender.id
            ? { ...s, verified: Boolean(data.ok), statusNote: data.detail }
            : s
        )
      );
      onNotify(data.detail || 'Checked SMTP', data.ok ? 'info' : 'error');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'SMTP check failed', 'error');
    }
  };

  const parseRecipientsRaw = async (rawText: string) => {
    try {
      const res = await authFetch('/api/sender/parse-recipients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText }),
      });
      const data = (await res.json()) as {
        recipients?: SenderRecipient[];
        columns?: string[];
        skippedCount?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Parse failed');
      setRecipients(data.recipients || []);
      if (data.columns?.length) setMergeColumns(data.columns);
      onNotify(
        lang === 'bn'
          ? `${data.recipients?.length || 0}টি রিসিপিয়েন্ট লোড হয়েছে (${data.skippedCount || 0}টি ডুপ্লিকেট/অকার্যকর বাদ)।`
          : `Loaded ${data.recipients?.length || 0} unique recipients (${data.skippedCount || 0} skipped).`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to parse recipients', 'error');
    }
  };

  const handleRecipientFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    setRecipientText(text);
    await parseRecipientsRaw(text);
  };

  const handleAutoGenerate100 = async () => {
    const firstNames = ['Karim', 'Nadia', 'Rahim', 'Tanvir', 'Sumaiya', 'Arif', 'Farhan', 'Nusrat', 'Sakib', 'Sadia', 'Imran', 'Puja', 'Juel', 'Mahi', 'Zubair', 'Ripa'];
    const lastNames = ['Ahmed', 'Islam', 'Hossain', 'Chowdhury', 'Rahman', 'Talukdar', 'Sarker', 'Akter', 'Uddin', 'Khan'];
    const companies = ['Global Tech Ltd', 'Blue Sky Traders', 'Apex Solutions', 'Delta Holdings', 'NextGen Soft', 'Alpha Corp', 'Zenith Enterprises', 'Prime Logistics'];
    const domains = ['gmail.com', 'yahoo.com', 'outlook.com', 'corporate.net', 'mhitsolution.org'];

    const lines = ['email,name,company'];
    for (let i = 1; i <= 100; i++) {
      const fn = firstNames[Math.floor(Math.random() * firstNames.length)];
      const ln = lastNames[Math.floor(Math.random() * lastNames.length)];
      const dom = domains[Math.floor(Math.random() * domains.length)];
      const comp = companies[Math.floor(Math.random() * companies.length)];
      const email = `${fn.toLowerCase()}.${ln.toLowerCase()}${i}@${dom}`;
      lines.push(`${email},${fn} ${ln},${comp}`);
    }
    const csv = lines.join('\n');
    setRecipientText(csv);
    await parseRecipientsRaw(csv);
    onNotify(lang === 'bn' ? '১০০টি অটো জেনারেটেড টেস্ট লিড ও ট্যাগ লোড হয়েছে।' : 'Auto-generated 100 test leads & tags successfully.');
  };

  const handleAttachmentUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 3);
    e.target.value = '';
    if (files.length === 0) return;

    const loaded: LocalAttachment[] = [];
    for (const file of files) {
      if (file.size > 4 * 1024 * 1024) {
        onNotify(`${file.name} exceeds 4 MB limit.`, 'error');
        continue;
      }
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const idx = result.indexOf(',');
          resolve(idx >= 0 ? result.slice(idx + 1) : result);
        };
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });
      loaded.push({
        filename: file.name,
        contentBase64: base64,
        contentType: file.type || 'application/octet-stream',
        size: file.size,
      });
    }
    setAttachments((prev) => [...prev, ...loaded].slice(0, 3));
  };

  const handleStartCampaign = async () => {
    if (!canSendBulkMail) {
      onNotify(
        lang === 'bn'
          ? 'Master Admin আপনার ওয়ার্কার অ্যাকাউন্টের জন্য বাল্ক মেইল সেন্ড বন্ধ রেখেছে।'
          : 'Bulk mail sending is disabled for your Worker account.',
        'error'
      );
      return;
    }
    if (senders.length === 0) {
      onNotify(
        lang === 'bn' ? 'প্রথমে কমপক্ষে ১টি SMTP অ্যাকাউন্ট পুলে যোগ করুন।' : 'Add at least 1 SMTP account first.',
        'error'
      );
      return;
    }
    if (recipients.length === 0) {
      onNotify(
        lang === 'bn' ? 'প্রথমে রিসিপিয়েন্ট ইমেইল লিস্ট লোড করুন।' : 'Load recipient emails first.',
        'error'
      );
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setLogs([]);
    setLiveState({
      total: recipients.length,
      processed: 0,
      sent: 0,
      failed: 0,
      currentRecipient: '',
      currentSender: '',
      finished: false,
      aborted: false,
    });

    try {
      const res = await authFetch('/api/sender/send-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          campaignName,
          senders,
          recipients,
          subject,
          htmlBody,
          unsubscribeHeader: unsubscribeHeader.trim() || undefined,
          delayMs,
          jitterMs,
          rotateAfter,
          attachments: attachments.map((a) => ({
            filename: a.filename,
            contentBase64: a.contentBase64,
            contentType: a.contentType,
          })),
        }),
      });

      if (!res.ok) {
        const errData = (await res.json()) as { error?: string };
        throw new Error(errData.error || 'Campaign start failed');
      }

      const reader = res.body?.getReader();
      if (!reader) throw new Error('Streaming unavailable');

      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const clean = line.trim();
          if (!clean) continue;
          const evt = JSON.parse(clean) as {
            type: string;
            total?: number;
            recipientEmail?: string;
            senderEmail?: string;
            sentCount?: number;
            failedCount?: number;
            messageId?: string;
            latencyMs?: number;
            error?: string;
            aborted?: boolean;
          };

          if (evt.type === 'sending') {
            setLiveState((prev) =>
              prev
                ? {
                    ...prev,
                    currentRecipient: evt.recipientEmail || '',
                    currentSender: evt.senderEmail || '',
                  }
                : prev
            );
          } else if (evt.type === 'sent' || evt.type === 'failed') {
            setLiveState((prev) =>
              prev
                ? {
                    ...prev,
                    processed: (evt.sentCount || 0) + (evt.failedCount || 0),
                    sent: evt.sentCount || 0,
                    failed: evt.failedCount || 0,
                  }
                : prev
            );
            setLogs((prev) => [
              {
                id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                recipientEmail: evt.recipientEmail || '',
                senderEmail: evt.senderEmail || '',
                status: evt.type === 'sent' ? 'sent' : 'failed',
                detail:
                  evt.type === 'sent'
                    ? `Sent (${evt.messageId || 'OK'})`
                    : evt.error || 'Failed',
                latencyMs: evt.latencyMs || 0,
                timestamp: new Date().toLocaleTimeString(),
              },
              ...prev,
            ]);
          } else if (evt.type === 'complete') {
            setLiveState((prev) =>
              prev
                ? {
                    ...prev,
                    finished: true,
                    aborted: Boolean(evt.aborted),
                    sent: evt.sentCount ?? prev.sent,
                    failed: evt.failedCount ?? prev.failed,
                    processed: (evt.sentCount ?? prev.sent) + (evt.failedCount ?? prev.failed),
                  }
                : prev
            );
            void loadCampaigns();
          } else if (evt.type === 'error') {
            onNotify(evt.error || 'Campaign error', 'error');
          }
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        setLiveState((prev) => (prev ? { ...prev, finished: true, aborted: true } : prev));
        onNotify(lang === 'bn' ? 'ক্যাম্পেইন থামানো হয়েছে।' : 'Campaign stopped.');
      } else {
        onNotify(err instanceof Error ? err.message : 'Campaign failed', 'error');
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  };

  const handleExportLogs = () => {
    if (logs.length === 0) return;
    const rows = [
      ['Timestamp', 'Recipient', 'SMTP Sender', 'Status', 'Latency (ms)', 'Detail'].join(','),
      ...logs.map((l) =>
        [l.timestamp, l.recipientEmail, l.senderEmail, l.status, l.latencyMs, l.detail]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(',')
      ),
    ];
    const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MHITSOLUTION_SMTP_Delivery_Report.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const previewHtml = useMemo(
    () => buildPreviewHtml(htmlBody, recipients[0]),
    [htmlBody, recipients]
  );

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
            <Send className="w-5 h-5 text-amber-500" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {lang === 'bn'
                ? 'Advance SMTP ডাটা সেন্ডার — মার্কেটিং ও ক্লায়েন্ট আউটরিচ'
                : 'Advance SMTP Data Sender — Multi-SMTP Marketing Console'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {lang === 'bn'
                ? 'মাল্টিপল SMTP রোটেট করে CSV ক্লায়েন্ট ডাটায় ডাইনামিক নাম ({{name}}) ও স্পিনট্যাক্স {Hi|Hello} সহ লাইভ ইমেইল ক্যাম্পেইন চালান।'
                : 'Rotate multiple verified SMTP accounts, personalize CSV recipient data with {{merge_tags}} & {Spintax}, and stream live delivery logs.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono">
          <span className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            SMTP Pool: <strong>{senders.length}</strong>
          </span>
          <span className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            Recipients: <strong>{recipients.length}</strong>
          </span>
        </div>
      </section>

      {/* Top Grid: SMTP Pool + Recipient CSV Data */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        {/* 1. SMTP Sender Pool */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Server className="w-4 h-4 text-amber-500" />
              <span>{lang === 'bn' ? '১. SMTP সেন্ডার পুল (রোটেশন)' : '1. SMTP Sender Pool (Rotation)'}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleImportFromAccountsHub}
                className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-emerald-600 text-white hover:bg-emerald-500 whitespace-nowrap"
              >
                {lang === 'bn' ? 'Accounts হাব থেকে আনুন' : 'Import from Accounts Hub'}
              </button>
              <button
                type="button"
                onClick={() => setShowBulkSmtpBox((v) => !v)}
                className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                {lang === 'bn' ? 'Bulk SMTP পেস্ট' : 'Bulk Paste'}
              </button>
            </div>
          </div>

          {showBulkSmtpBox && (
            <div className="rounded-lg border border-amber-500/30 bg-slate-50 dark:bg-slate-950 p-3 space-y-2">
              <textarea
                rows={4}
                value={bulkSmtpText}
                onChange={(e) => setBulkSmtpText(e.target.value)}
                placeholder="sender1@gmail.com,xxxx xxxx xxxx xxxx,smtp.gmail.com,587,MHITSOLUTION"
                className="w-full px-3 py-2 rounded-md text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={handleParseBulkSmtp}
                className="px-3 py-1.5 rounded-md text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400"
              >
                {lang === 'bn' ? 'SMTP পুলে লোড করুন' : 'Load into Pool'}
              </button>
            </div>
          )}

          <form onSubmit={(e) => void handleAddSingleSmtp(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="email"
              value={singleEmail}
              onChange={(e) => setSingleEmail(e.target.value)}
              placeholder="sender@gmail.com"
              className="px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
            <input
              type="password"
              value={singlePass}
              onChange={(e) => setSinglePass(e.target.value)}
              placeholder="16-char App Password / SMTP Pass"
              className="px-3 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
            <input
              type="text"
              value={singleHost}
              onChange={(e) => setSingleHost(e.target.value)}
              placeholder="smtp.gmail.com"
              className="px-3 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
            <div className="flex gap-2">
              <select
                value={singlePort}
                onChange={(e) => setSinglePort(Number(e.target.value))}
                className="w-24 px-2 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              >
                <option value={587}>587</option>
                <option value={465}>465</option>
              </select>
              <input
                type="text"
                value={singleFromName}
                onChange={(e) => setSingleFromName(e.target.value)}
                placeholder="From Name"
                className="flex-1 min-w-0 px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <input
              type="email"
              value={singleReplyTo}
              onChange={(e) => setSingleReplyTo(e.target.value)}
              placeholder="Reply-To (Optional)"
              className="px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'SMTP যোগ করুন' : 'Add SMTP'}</span>
            </button>
          </form>

          <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
            {senders.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-500">
                {lang === 'bn'
                  ? 'এখনো কোনো SMTP যোগ করা হয়নি।'
                  : 'No SMTP senders in pool yet.'}
              </div>
            ) : (
              senders.map((s) => (
                <div key={s.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                      {s.email}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      {s.host}:{s.port} {s.fromName ? `· ${s.fromName}` : ''}
                      {s.verified === true && (
                        <span className="text-emerald-600 dark:text-emerald-400"> · Verified</span>
                      )}
                      {s.verified === false && (
                        <span className="text-red-500"> · Failed</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleVerifySmtp(s)}
                      className="px-2 py-1 rounded text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700"
                    >
                      Verify
                    </button>
                    <button
                      type="button"
                      onClick={() => setSenders((prev) => prev.filter((item) => item.id !== s.id))}
                      className="p-1 text-slate-400 hover:text-red-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* 2. Recipient / Client CSV Data */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Users className="w-4 h-4 text-amber-500" />
              <span>{lang === 'bn' ? '২. ক্লায়েন্ট / রিসিপিয়েন্ট ডাটা (CSV)' : '2. Recipient Data Loader (CSV)'}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                ref={recipientCsvRef}
                type="file"
                accept=".csv,.txt,.tsv"
                onChange={(e) => void handleRecipientFileUpload(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => void handleAutoGenerate100()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400"
              >
                <span>⚡ {lang === 'bn' ? 'অটো ১০০ টেস্ট লিড' : 'Auto 100 Leads'}</span>
              </button>
              <button
                type="button"
                onClick={() => recipientCsvRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-emerald-600 text-white hover:bg-emerald-500"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'CSV আপলোড' : 'Upload CSV'}</span>
              </button>
              {recipients.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setRecipients([]);
                    setRecipientText('');
                  }}
                  className="px-2 py-1 rounded-md text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <textarea
            rows={4}
            value={recipientText}
            onChange={(e) => setRecipientText(e.target.value)}
            placeholder={
              'email,name,company\nclient1@gmail.com,Karim,Karim Traders\nclient2@yahoo.com,Nadia,Blue Sky Ltd'
            }
            className="w-full px-3 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1 text-[11px] text-slate-500">
              <span>{lang === 'bn' ? 'ট্যাগ:' : 'Tags:'}</span>
              {mergeColumns.slice(0, 5).map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => setHtmlBody((b) => `${b} {{${col}}}`)}
                  className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-amber-600 dark:text-amber-400 hover:bg-amber-500/20"
                >
                  {`{{${col}}}`}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void parseRecipientsRaw(recipientText)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'ডাটা পার্স করুন' : 'Parse Recipients'}</span>
            </button>
          </div>

          <div className="max-h-40 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {recipients.length === 0 ? (
              <div className="p-4 text-center text-slate-500">
                {lang === 'bn'
                  ? 'CSV আপলোড বা ইমেইল লিস্ট পেস্ট করে "ডাটা পার্স করুন" চাপুন।'
                  : 'Upload CSV or paste emails and click Parse Recipients.'}
              </div>
            ) : (
              recipients.slice(0, 30).map((r) => (
                <div key={r.email} className="px-3 py-1.5 flex items-center justify-between gap-2">
                  <span className="font-mono text-slate-900 dark:text-slate-100">{r.email}</span>
                  <span className="text-slate-500 truncate">{r.name || ''}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      {/* 3. Message Composer & Sandboxed Preview */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <Send className="w-4 h-4 text-amber-500" />
            <span>{lang === 'bn' ? '৩. ক্যাম্পেইন টেমপ্লেট ও মার্কেটিং মেসেজ' : '3. Marketing Composer & Pacing'}</span>
          </div>
          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
          >
            <Eye className="w-3.5 h-3.5 text-amber-500" />
            <span>{showPreview ? (lang === 'bn' ? 'প্রিভিউ বন্ধ' : 'Hide Preview') : lang === 'bn' ? 'লাইভ প্রিভিউ' : 'Live Preview'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              {lang === 'bn' ? 'ক্যাম্পেইনের নাম' : 'Campaign Name'}
            </label>
            <input
              type="text"
              value={campaignName}
              onChange={(e) => setCampaignName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              {lang === 'bn' ? 'ইমেইল সাবজেক্ট (Spintax ও {{name}} সাপোর্টেড)' : 'Email Subject (Spintax & {{name}})'}
            </label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className={`grid grid-cols-1 ${showPreview ? 'xl:grid-cols-2' : ''} gap-4`}>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              {lang === 'bn' ? 'HTML / টেক্সট মেসেজ বডি' : 'HTML / Text Message Body'}
            </label>
            <textarea
              rows={8}
              value={htmlBody}
              onChange={(e) => setHtmlBody(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>

          {showPreview && (
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                {lang === 'bn' ? 'স্যাম্পল প্রিভিউ (Sandboxed)' : 'Recipient Preview (Sandboxed)'}
              </label>
              <iframe
                sandbox=""
                title="Email HTML Preview"
                srcDoc={previewHtml}
                className="w-full h-48 rounded-lg border border-slate-200 dark:border-slate-800 bg-white"
              />
            </div>
          )}
        </div>

        {/* Pacing, Rotation, Attachments, Unsubscribe */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              {lang === 'bn' ? 'বিরতি Delay (ms)' : 'Delay (ms)'}
            </label>
            <input
              type="number"
              min={200}
              max={60000}
              value={delayMs}
              onChange={(e) => setDelayMs(Number(e.target.value) || 1200)}
              className="w-full px-3 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              {lang === 'bn' ? 'র‍্যান্ডম জিতার (ms)' : 'Random Jitter (ms)'}
            </label>
            <input
              type="number"
              min={0}
              max={15000}
              value={jitterMs}
              onChange={(e) => setJitterMs(Number(e.target.value) || 0)}
              className="w-full px-3 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              {lang === 'bn' ? 'SMTP রোটেট (প্রতি X মেইলে)' : 'Rotate SMTP Every'}
            </label>
            <input
              type="number"
              min={1}
              max={500}
              value={rotateAfter}
              onChange={(e) => setRotateAfter(Number(e.target.value) || 10)}
              className="w-full px-3 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              Unsubscribe Mail/URL
            </label>
            <input
              type="text"
              value={unsubscribeHeader}
              onChange={(e) => setUnsubscribeHeader(e.target.value)}
              placeholder="mailto:stop@yourdomain.com"
              className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="flex gap-2">
            <input
              ref={attachmentInputRef}
              type="file"
              multiple
              onChange={(e) => void handleAttachmentUpload(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => attachmentInputRef.current?.click()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
            >
              <Paperclip className="w-3.5 h-3.5" />
              <span>Attach ({attachments.length})</span>
            </button>
          </div>
        </div>

        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 text-xs">
            {attachments.map((att, idx) => (
              <span
                key={`${att.filename}_${idx}`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800"
              >
                <span>{att.filename}</span>
                <button
                  type="button"
                  onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-slate-400 hover:text-red-500"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800">
          {!canSendBulkMail ? (
            <div className="text-xs text-red-500 font-medium">
              {lang === 'bn'
                ? 'Master Admin আপনার জন্য বাল্ক ইমেইল পাঠানো বন্ধ রেখেছে।'
                : 'Bulk mail sending is disabled by Master Admin.'}
            </div>
          ) : (
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'bn'
                ? `প্রস্তুত: ${recipients.length}টি রিসিপিয়েন্ট · ${senders.length}টি SMTP রোটেট হবে`
                : `Ready: ${recipients.length} recipient(s) across ${senders.length} SMTP sender(s)`}
            </div>
          )}

          <div className="flex items-center gap-2">
            {running ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-500"
              >
                <Square className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'ক্যাম্পেইন থামান' : 'Stop Campaign'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!canSendBulkMail || senders.length === 0 || recipients.length === 0}
                onClick={() => void handleStartCampaign()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'লাইভ SMTP ক্যাম্পেইন শুরু' : 'Start Live SMTP Campaign'}</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* 4. Live Campaign Monitor + Delivery Log */}
      {liveState && (
        <section className="rounded-xl border border-amber-500/40 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  running ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                }`}
              />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {running
                  ? lang === 'bn'
                    ? 'লাইভ SMTP ডাটা সেন্ডিং চলছে...'
                    : 'Live SMTP Data Sending...'
                  : liveState.aborted
                  ? lang === 'bn'
                    ? 'ক্যাম্পেইন থামানো হয়েছে'
                    : 'Campaign Stopped'
                  : lang === 'bn'
                  ? 'ক্যাম্পেইন সম্পন্ন হয়েছে'
                  : 'Campaign Complete'}
              </h2>
            </div>

            <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
              <span className="text-emerald-600 dark:text-emerald-400">
                Sent: {liveState.sent}
              </span>
              <span className="text-red-500">Failed: {liveState.failed}</span>
              <span className="text-slate-500">
                {liveState.processed} / {liveState.total}
              </span>
              {logs.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportLogs}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                >
                  <Download className="w-3 h-3" />
                  <span>Report CSV</span>
                </button>
              )}
            </div>
          </div>

          <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-300"
              style={{
                width: `${
                  liveState.total > 0
                    ? Math.round((liveState.processed / liveState.total) * 100)
                    : 0
                }%`,
              }}
            />
          </div>

          {running && liveState.currentRecipient && (
            <div className="text-xs font-mono text-slate-600 dark:text-slate-400">
              Sending to <strong className="text-slate-900 dark:text-slate-100">{liveState.currentRecipient}</strong>{' '}
              via <strong>{liveState.currentSender}</strong>
            </div>
          )}

          <div className="max-h-60 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {logs.map((l) => (
              <div key={l.id} className="px-3 py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {l.status === 'sent' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                  )}
                  <span className="font-mono text-slate-900 dark:text-slate-100 truncate">
                    {l.recipientEmail}
                  </span>
                  <span className="text-slate-500 font-mono text-[11px] truncate">
                    via {l.senderEmail}
                  </span>
                </div>
                <div className="flex items-center gap-3 shrink-0 text-[11px] font-mono text-slate-500">
                  <span className="max-w-[220px] truncate">{l.detail}</span>
                  <span>{l.latencyMs}ms</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Campaign History Summary */}
      {campaigns.length > 0 && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <History className="w-4 h-4 text-amber-500" />
            <span>{lang === 'bn' ? 'পূর্ববর্তী ক্যাম্পেইন হিস্ট্রি' : 'Recent Campaigns'}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 pr-3">Campaign</th>
                  <th className="py-2 px-3">Operator</th>
                  <th className="py-2 px-3 text-right">Sent / Failed</th>
                  <th className="py-2 pl-3 text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {campaigns.slice(0, 10).map((c) => (
                  <tr key={c.id}>
                    <td className="py-2 pr-3 font-medium text-slate-900 dark:text-slate-100">
                      {c.name}
                    </td>
                    <td className="py-2 px-3 text-slate-500">
                      {c.operatorName} ({c.operatorRole})
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      <span className="text-emerald-600 dark:text-emerald-400">{c.sentCount}</span> /{' '}
                      <span className="text-red-500">{c.failedCount}</span>
                    </td>
                    <td className="py-2 pl-3 text-right font-mono text-slate-500">
                      {new Date(c.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
