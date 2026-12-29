import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileSearch,
  FileSpreadsheet,
  Film,
  KeyRound,
  MailCheck,
  Mic,
  Monitor,
  Radio,
  Send,
  ShieldAlert,
  Smartphone,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseHandsFreeCommand, useWebSpeech } from '../hooks/useWebSpeech';
import { COPY, formatBytes } from '../i18n';
import {
  AccountSecurityProfile,
  ChatMessageRecord,
  Lang,
  NavSection,
  OverviewResponse,
} from '../types';
import { JarvisCoreAperture, JarvisCoreState, RadialArcGauge } from './JarvisCoreVisual';
import { PromoVideoStudioModal } from './PromoVideoStudioModal';
import { authFetch } from '../utils/authFetch';

function getOverviewExcelStatus(acc: AccountSecurityProfile): string {
  if (acc.shortStatus?.trim()) return acc.shortStatus.trim();
  if (acc.lastStatus === 'login_verified' || acc.loginVerified) {
    return acc.twoFaVerified ? 'GOOD (2FA OK)' : 'GOOD (LOGIN OK)';
  }
  if (acc.challengeFlag || acc.lastStatus === 'challenge_required') return 'CHALLENGE FLAG';
  if (acc.lastStatus === 'smtp_verified' || acc.appPasswordVerified) return 'SMTP VERIFIED';
  if (acc.lastStatus === 'ready_for_login') return 'LOGIN READY';
  if (acc.lastStatus === 'failed' || acc.accountHealth === 'bad') return 'FAILED';
  return 'UNTESTED';
}

function getOverviewBadgeClass(label: string): string {
  const u = label.toUpperCase();
  if (u.startsWith('GOOD') || u.startsWith('2026') || u.includes('SMTP VERIFIED')) {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  }
  if (
    u.includes('WRONG') ||
    u.includes('NOT FOUND') ||
    u.includes('DISABLED') ||
    u.includes('FAILED') ||
    u.includes('BAD')
  ) {
    return 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30';
  }
  if (u === 'UNTESTED' || u === 'LOGIN READY') {
    return 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300/60 dark:border-slate-700';
  }
  return 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30';
}

interface Props {
  lang: Lang;
  overview: OverviewResponse;
  onRefresh: () => Promise<void>;
  onNavigate: (tab: NavSection) => void;
  onSetTheme: (dark: boolean) => void;
  onSetLang: (lang: Lang) => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

const SAMPLE_PROMPTS: Record<Lang, string[]> = {
  bn: [
    'সব Gmail অ্যাকাউন্টের লাইভ এক্সেল রিপোর্ট দেখাও ও কোনটায় সমস্যা বলো',
    'করিম ভাইয়ের ৫টা Gmail বিক্রি ৫০০ টাকায় বাকি হিসেবে বিজনেস হিসাবে লেখো',
    'Today Worker নামে ১টা ওয়ার্কার শীট লিংক বানাও পাসওয়ার্ড 1234 দিয়ে',
    'মনে রেখো আমার প্রতিটি Gmail অ্যাকাউন্টের স্ট্যান্ডার্ড রেট ১০০ টাকা',
  ],
  en: [
    'Show live Gmail Excel health report and list accounts with issues',
    'Record a Business Hisab sale for Karim: 5 Gmail accounts at 100 BDT each',
    'Create a Custom Worker Sheet link titled Today Sheet with password 1234',
    'Remember permanently that my standard Gmail rate is 100 BDT per account',
  ],
};

export const OverviewCommandPanel: React.FC<Props> = ({
  lang,
  overview,
  onRefresh,
  onNavigate,
  onSetTheme,
  onSetLang,
  onNotify,
}) => {
  const t = COPY[lang];
  const [command, setCommand] = useState('');
  const [loading, setLoading] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [isFallbackRecording, setIsFallbackRecording] = useState(false);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [localOptimisticMsg, setLocalOptimisticMsg] = useState<ChatMessageRecord | null>(null);
  const [busyApprovalId, setBusyApprovalId] = useState<string | null>(null);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [overviewExcelFilter, setOverviewExcelFilter] = useState<string>('all');
  const [showPromoStudio, setShowPromoStudio] = useState(false);

  const accountExcelReport = useMemo(() => {
    const profiles = overview.state.accountProfiles || [];
    const counts = new Map<string, number>();
    let goodCount = 0;
    let issueCount = 0;
    let untestedCount = 0;

    for (const acc of profiles) {
      const label = getOverviewExcelStatus(acc);
      counts.set(label, (counts.get(label) || 0) + 1);
      const u = label.toUpperCase();
      if (u.startsWith('GOOD') || u.startsWith('2026') || u.includes('SMTP VERIFIED')) {
        goodCount++;
      } else if (u === 'UNTESTED' || u === 'LOGIN READY') {
        untestedCount++;
      } else {
        issueCount++;
      }
    }

    const breakdown = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    const filtered =
      overviewExcelFilter === 'all'
        ? profiles
        : profiles.filter((p) => getOverviewExcelStatus(p) === overviewExcelFilter);
    const checkedFirst =
      overviewExcelFilter === 'all'
        ? [...filtered].sort((a, b) => {
            const aUntested = getOverviewExcelStatus(a) === 'UNTESTED' ? 1 : 0;
            const bUntested = getOverviewExcelStatus(b) === 'UNTESTED' ? 1 : 0;
            return aUntested - bUntested;
          })
        : filtered;

    return {
      total: profiles.length,
      goodCount,
      issueCount,
      untestedCount,
      breakdown,
      filteredCount: checkedFirst.length,
      previewRows: checkedFirst.slice(0, 12),
      allFiltered: checkedFirst,
    };
  }, [overview.state.accountProfiles, overviewExcelFilter]);

  function copyTextToClipboard(text: string, label: string) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(text).catch(() => {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      });
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    onNotify(lang === 'bn' ? `${label} কপি করা হয়েছে।` : `${label} copied.`);
  }

  function handleCopyOverviewExcel(summaryOnly = false) {
    if (accountExcelReport.total === 0) {
      onNotify(lang === 'bn' ? 'কপি করার মতো কোনো অ্যাকাউন্ট নেই।' : 'No accounts to copy.', 'error');
      return;
    }
    if (summaryOnly) {
      const lines = [
        'MHITSOLUTION · GMAIL LIVE EXCEL REPORT',
        `Total: ${accountExcelReport.total} | Good: ${accountExcelReport.goodCount} | Issues: ${accountExcelReport.issueCount} | Untested: ${accountExcelReport.untestedCount}`,
        '----------------------------------------',
        ...accountExcelReport.breakdown.map(([label, count]) => `${label}: ${count}`),
      ];
      copyTextToClipboard(lines.join('\n'), 'Summary Report');
      return;
    }
    const header = 'Email\tRecovery Mail\tStatus\tNotes';
    const rowsText = accountExcelReport.allFiltered.map((acc) => {
      const rec = (acc.recoveryEmail || '').replace(/[\t\r\n]+/g, ' ');
      const st = getOverviewExcelStatus(acc).replace(/[\t\r\n]+/g, ' ');
      const note = (acc.notes || acc.lastDetail || '').replace(/[\t\r\n]+/g, ' ');
      return `${acc.email}\t${rec}\t${st}\t${note}`;
    });
    copyTextToClipboard(
      [header, ...rowsText].join('\n'),
      `${accountExcelReport.allFiltered.length} Excel Rows`
    );
  }

  async function handleDownloadProjectZip() {
    setDownloadingZip(true);
    try {
      const res = await authFetch('/api/system/export-project-zip');
      if (!res.ok) throw new Error('ZIP download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'mIT_Assistant_Project.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify(
        lang === 'bn'
          ? 'mIT_Assistant_Project.zip ডাউনলোড শুরু হয়েছে (PC ও Android APK বিল্ড সহ)।'
          : 'mIT_Assistant_Project.zip download started (includes PC & Android APK scripts).'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'ZIP download failed', 'error');
    } finally {
      setDownloadingZip(false);
    }
  }

  const inputRef = useRef<HTMLInputElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  const recognitionLang = lang === 'bn' ? 'bn-BD' : 'en-US';
  const pendingApprovals = overview.state.approvals.filter((a) => a.status === 'pending');
  const persistedMessages = overview.state.chatMessages || [];
  const displayedMessages = localOptimisticMsg
    ? [...persistedMessages, localOptimisticMsg]
    : persistedMessages;

  // Auto-scroll chat feed when new messages arrive
  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [displayedMessages.length, loading]);

  const speakWithGeminiOrBrowser = useCallback(
    async (
      entryId: string,
      text: string,
      preferBrowserFast: boolean,
      browserSpeakFn: (txt: string, code: 'bn-BD' | 'en-US') => Promise<void>
    ) => {
      if (speakingId === entryId && audioElRef.current) {
        audioElRef.current.pause();
        setSpeakingId(null);
        return;
      }

      setSpeakingId(entryId);
      if (preferBrowserFast) {
        await browserSpeakFn(text, recognitionLang);
        setSpeakingId(null);
        return;
      }

      try {
        const res = await authFetch('/api/ai/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'TTS failed');

        const audio = new Audio(`data:${data.mimeType};base64,${data.audioBase64}`);
        audioElRef.current = audio;
        audio.onended = () => setSpeakingId(null);
        audio.onerror = () => setSpeakingId(null);
        await audio.play();
      } catch {
        await browserSpeakFn(text, recognitionLang);
        setSpeakingId(null);
      }
    },
    [recognitionLang, speakingId]
  );

  const handleSpeechTranscriptRef = useRef<(transcript: string) => void>(() => {});

  const {
    supported: speechSupported,
    isListening: speechListening,
    continuousMode,
    interimTranscript,
    startListening,
    stopListening,
    speakWithBrowser,
  } = useWebSpeech({
    recognitionLang,
    onFinalTranscript: (transcript) => {
      handleSpeechTranscriptRef.current(transcript);
    },
    onError: (errCode) => {
      if (errCode === 'not-allowed') {
        onNotify(
          lang === 'bn'
            ? 'মাইক্রোফোন অনুমতি দেওয়া হয়নি।'
            : 'Microphone permission denied for Web Speech.',
          'error'
        );
      } else if (errCode === 'network') {
        onNotify(
          lang === 'bn'
            ? 'Web Speech নেটওয়ার্ক পাওয়া যায়নি; অডিও রেকর্ডিং মোড ব্যবহার করুন।'
            : 'Browser Speech network unavailable; use manual mic recording.',
          'error'
        );
      }
    },
  });

  const executeAgenticCommand = useCallback(
    async (textToRun: string, viaVoice = false) => {
      const trimmed = textToRun.trim();
      if (!trimmed || loading) return;

      setLoading(true);
      setCommand('');
      setLocalOptimisticMsg({
        id: `pending_${Date.now()}`,
        role: 'user',
        text: trimmed,
        timestamp: new Date().toISOString(),
        viaVoice,
      });

      try {
        const res = await authFetch('/api/ai/command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: trimmed, lang, viaVoice }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Agentic command failed');
        }

        setLocalOptimisticMsg(null);
        await onRefresh();

        if (data.navigateToTab && data.navigateToTab !== 'overview') {
          onNavigate(data.navigateToTab as NavSection);
        }

        if (autoSpeak && data.reply) {
          await speakWithGeminiOrBrowser(
            data.assistantMessage?.id || `spk_${Date.now()}`,
            data.reply,
            viaVoice,
            speakWithBrowser
          );
        }
      } catch (err) {
        setLocalOptimisticMsg(null);
        onNotify(err instanceof Error ? err.message : 'Command error', 'error');
      } finally {
        setLoading(false);
      }
    },
    [
      autoSpeak,
      lang,
      loading,
      onNavigate,
      onNotify,
      onRefresh,
      speakWithBrowser,
      speakWithGeminiOrBrowser,
    ]
  );

  const handleHandsFreeTranscript = useCallback(
    async (transcript: string) => {
      const task = parseHandsFreeCommand(transcript);
      switch (task.type) {
        case 'stop_listening': {
          stopListening();
          const msg =
            lang === 'bn'
              ? 'হ্যান্ডস-ফ্রি ভয়েস লিসেনিং বন্ধ করা হয়েছে।'
              : 'Hands-free voice listening paused.';
          onNotify(msg);
          if (autoSpeak) await speakWithBrowser(msg, recognitionLang);
          return;
        }
        case 'set_theme': {
          onSetTheme(task.dark);
          return;
        }
        case 'set_lang': {
          onSetLang(task.lang);
          return;
        }
        case 'navigate': {
          onNavigate(task.tab);
          return;
        }
        case 'refresh': {
          await onRefresh();
          return;
        }
        default: {
          // Route all functional tasks & natural-language commands through Agentic Gemini AI with memory
          await executeAgenticCommand(
            task.type === 'ai_command' ? task.cleanedText : transcript,
            true
          );
        }
      }
    },
    [
      autoSpeak,
      executeAgenticCommand,
      lang,
      onNavigate,
      onNotify,
      onRefresh,
      onSetLang,
      onSetTheme,
      recognitionLang,
      speakWithBrowser,
      stopListening,
    ]
  );

  useEffect(() => {
    handleSpeechTranscriptRef.current = (txt) => {
      handleHandsFreeTranscript(txt);
    };
  }, [handleHandsFreeTranscript]);

  // Keyboard shortcut "/" to focus command bar
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const attachMicWaveform = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const node = ctx.createAnalyser();
      node.fftSize = 64;
      source.connect(node);
      audioCtxRef.current = ctx;
      setAnalyser(node);
      return stream;
    } catch {
      return null;
    }
  }, []);

  const detachMicWaveform = useCallback((stream?: MediaStream | null) => {
    if (stream) {
      stream.getTracks().forEach((tr) => tr.stop());
    }
    setAnalyser(null);
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }, []);

  const waveformStreamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (!speechListening && !isFallbackRecording && waveformStreamRef.current) {
      detachMicWaveform(waveformStreamRef.current);
      waveformStreamRef.current = null;
    }
  }, [detachMicWaveform, isFallbackRecording, speechListening]);

  async function toggleHandsFreeContinuous() {
    if (!speechSupported) {
      onNotify(
        lang === 'bn'
          ? 'এই ব্রাউজারে Web Speech API নেই; নিচের ম্যানুয়াল ভয়েস রেকর্ড ব্যবহার করুন।'
          : 'Web Speech API not supported in this browser; using Gemini audio recording.',
        'error'
      );
      return;
    }

    if (continuousMode && speechListening) {
      stopListening();
      return;
    }

    const stream = await attachMicWaveform();
    waveformStreamRef.current = stream;
    startListening(true);
  }

  async function toggleSingleVoiceCommand() {
    if (speechSupported) {
      if (speechListening) {
        stopListening();
        return;
      }
      const stream = await attachMicWaveform();
      waveformStreamRef.current = stream;
      startListening(false);
      return;
    }

    if (isFallbackRecording) {
      mediaRecorderRef.current?.stop();
      setIsFallbackRecording(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      waveformStreamRef.current = stream;
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const node = ctx.createAnalyser();
      node.fftSize = 64;
      source.connect(node);
      audioCtxRef.current = ctx;
      setAnalyser(node);

      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        detachMicWaveform(stream);
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (blob.size < 200) return;

        setLoading(true);
        try {
          const reader = new FileReader();
          const base64: string = await new Promise((resolve, reject) => {
            reader.onloadend = () => {
              const res = String(reader.result || '');
              resolve(res.split(',')[1] || '');
            };
            reader.onerror = () => reject(new Error('Failed to read audio'));
            reader.readAsDataURL(blob);
          });

          const trRes = await authFetch('/api/ai/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64: base64, mimeType }),
          });
          const trData = await trRes.json();
          if (!trRes.ok) throw new Error(trData.error || 'Transcription failed');
          if (trData.transcript) {
            await executeAgenticCommand(trData.transcript, true);
          } else {
            onNotify(
              lang === 'bn'
                ? 'অডিও থেকে কোনো কথা পাওয়া যায়নি।'
                : 'No speech detected in recording.',
              'error'
            );
            setLoading(false);
          }
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Voice processing failed', 'error');
          setLoading(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsFallbackRecording(true);
    } catch {
      onNotify(
        lang === 'bn'
          ? 'মাইক্রোফোন অনুমতি পাওয়া যায়নি। ব্রাউজার সেটিংস দেখুন।'
          : 'Microphone access denied. Check browser permissions.',
        'error'
      );
    }
  }

  async function clearMemory() {
    try {
      const res = await authFetch('/api/ai/history', { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to clear memory');
      await onRefresh();
      onNotify(lang === 'bn' ? 'চ্যাট মেমোরি পরিষ্কার করা হয়েছে।' : 'Agent chat memory cleared.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Clear failed', 'error');
    }
  }

  async function resolveApprovalInline(id: string, decision: 'approve' | 'reject') {
    setBusyApprovalId(id);
    try {
      const res = await authFetch(`/api/approvals/${id}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Decision failed');
      await onRefresh();
      onNotify(
        decision === 'approve'
          ? lang === 'bn'
            ? 'অনুমোদন সম্পন্ন ও কার্যকর হয়েছে।'
            : 'Approved and executed.'
          : lang === 'bn'
            ? 'কাজটি বাতিল করা হয়েছে।'
            : 'Rejected.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Decision error', 'error');
    } finally {
      setBusyApprovalId(null);
    }
  }

  const isAnyListening = speechListening || isFallbackRecording;
  const coreState: JarvisCoreState = isAnyListening
    ? 'listening'
    : loading
      ? 'processing'
      : speakingId
        ? 'speaking'
        : 'idle';

  const architectureMatrix = [
    {
      module: lang === 'bn' ? 'Agentic Gemini AI কোর' : 'Agentic Gemini AI Core',
      mode: lang === 'bn' ? 'সক্রিয় · ২৬টি টুল, বিজনেস ও স্থায়ী মেমোরি' : 'Active · 26 Tools & Long-Term Memory',
      tab: 'overview' as NavSection,
    },
    {
      module: lang === 'bn' ? 'Web Speech হ্যান্ডস-ফ্রি ভয়েস' : 'Web Speech Hands-Free Voice',
      mode: speechSupported
        ? lang === 'bn'
          ? 'সক্রিয় · বাংলা ও ইংরেজি'
          : 'Active · Continuous & TTS'
        : lang === 'bn'
          ? 'ফলব্যাক · Gemini STT'
          : 'Fallback · Gemini STT',
      tab: 'overview' as NavSection,
    },
    {
      module: lang === 'bn' ? 'ডেস্কটপ ও PC ম্যানেজার' : 'Desktop & PC Control',
      mode: lang === 'bn' ? 'টেলিমেট্রি + Windows Bridge' : 'Telemetry + Win11 Bridge',
      tab: 'desktop' as NavSection,
    },
    {
      module: lang === 'bn' ? 'ফাইল অপটিমাইজেশন ও ব্যাকআপ' : 'File Optimizer & Auto-Backup',
      mode: lang === 'bn' ? 'সক্রিয় · SHA-256 স্ক্যান' : 'Active · SHA-256 Engine',
      tab: 'files' as NavSection,
    },
    {
      module: lang === 'bn' ? 'Gmail SMTP ডায়াগনস্টিকস' : 'Gmail SMTP Diagnostics',
      mode: lang === 'bn' ? 'সক্রিয় · TCP/TLS ও MX' : 'Active · TCP/TLS & MX',
      tab: 'smtp' as NavSection,
    },
    {
      module: lang === 'bn' ? 'লগইন, 2FA ও পাসওয়ার্ড হাব' : 'Login, 2FA & Password Hub',
      mode: lang === 'bn' ? 'সক্রিয় · CSV ও লাইভ TOTP' : 'Active · CSV & Live TOTP',
      tab: 'accounts' as NavSection,
    },
    {
      module: lang === 'bn' ? 'মোবাইল ও LAN এনক্রিপ্টেড শেয়ার' : 'Mobile & LAN Encrypted Mesh',
      mode: lang === 'bn' ? 'সক্রিয় · AES-256-GCM P2P' : 'Active · AES-256-GCM P2P',
      tab: 'mesh' as NavSection,
    },
    {
      module: lang === 'bn' ? 'রিপোর্ট ও অনুমোদন কেন্দ্র' : 'Report & Approval Center',
      mode: lang === 'bn' ? 'সক্রিয় · অডিট লগ' : 'Active · Audit Trail',
      tab: 'reports' as NavSection,
    },
  ];

  return (
    <div className="space-y-6">
      {/* MHITSOLUTION Worker-Sheet Style Live Gmail Excel Report on Main Dashboard */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/40">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileSpreadsheet className="w-5 h-5 text-amber-500 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                MHITSOLUTION · {lang === 'bn' ? 'লাইভ Gmail এক্সেল রিপোর্ট' : 'Live Gmail Excel Report'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {lang === 'bn'
                  ? 'Worker Sheet-এর মতো পরিষ্কার স্ট্যাটাস সারাংশ ও সরাসরি Excel ফরম্যাটে কপি করুন'
                  : 'Worker-Sheet formatted health breakdown and instant Excel report table'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={accountExcelReport.total === 0}
              onClick={() => handleCopyOverviewExcel(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-amber-500 disabled:opacity-40 whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5 text-amber-500" />
              <span>{lang === 'bn' ? 'সামারি কপি' : 'Copy Summary'}</span>
            </button>
            <button
              type="button"
              disabled={accountExcelReport.allFiltered.length === 0}
              onClick={() => handleCopyOverviewExcel(false)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 hover:bg-emerald-500/20 disabled:opacity-40 whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'Copy Excel' : 'Copy Excel'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowPromoStudio(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-slate-900 dark:bg-slate-800 text-white hover:bg-slate-800 dark:hover:bg-slate-700 border border-slate-700 whitespace-nowrap"
            >
              <Film className="w-3.5 h-3.5 text-amber-400" />
              <span>{lang === 'bn' ? 'অ্যাপ প্রোমো ভিডিও' : 'Promo Video'}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('accounts')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'পূর্ণ এক্সেল ড্যাশবোর্ড' : 'Open Excel Hub'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* 4 Clean Summary Strip Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 text-xs font-mono">
          <div className="p-3.5 flex items-center justify-between">
            <span className="font-sans text-slate-500 dark:text-slate-400">
              {lang === 'bn' ? 'মোট অ্যাকাউন্ট' : 'Total Accounts'}
            </span>
            <span className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {accountExcelReport.total}
            </span>
          </div>
          <div className="p-3.5 flex items-center justify-between">
            <span className="font-sans text-slate-500 dark:text-slate-400">Good</span>
            <span className="text-lg font-bold text-emerald-600 dark:text-emerald-400">
              {accountExcelReport.goodCount}
            </span>
          </div>
          <div className="p-3.5 flex items-center justify-between">
            <span className="font-sans text-slate-500 dark:text-slate-400">
              {lang === 'bn' ? 'সমস্যা / Bad' : 'Issues / Bad'}
            </span>
            <span className="text-lg font-bold text-red-600 dark:text-red-400">
              {accountExcelReport.issueCount}
            </span>
          </div>
          <div className="p-3.5 flex items-center justify-between">
            <span className="font-sans text-slate-500 dark:text-slate-400">Untested</span>
            <span className="text-lg font-bold text-slate-600 dark:text-slate-300">
              {accountExcelReport.untestedCount}
            </span>
          </div>
        </div>

        {/* Grouped Excel Status Pills */}
        {accountExcelReport.breakdown.length > 0 && (
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setOverviewExcelFilter('all')}
              className={`px-2 py-0.5 rounded border font-mono text-[11px] font-bold uppercase transition-colors ${
                overviewExcelFilter === 'all'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 border-slate-900 dark:border-slate-100'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              ALL ({accountExcelReport.total})
            </button>
            {accountExcelReport.breakdown.map(([label, count]) => {
              const active = overviewExcelFilter === label;
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() =>
                    setOverviewExcelFilter((prev) => (prev === label ? 'all' : label))
                  }
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-mono text-[11px] font-bold uppercase whitespace-nowrap transition-all ${getOverviewBadgeClass(
                    label
                  )} ${active ? 'ring-2 ring-amber-500 ring-offset-1 dark:ring-offset-slate-950' : 'opacity-90 hover:opacity-100'}`}
                >
                  <span>{label}</span>
                  <span>({count})</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Excel Spreadsheet Preview Grid */}
        {accountExcelReport.previewRows.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            {lang === 'bn'
              ? 'এখনো কোনো Gmail অ্যাকাউন্ট লোড করা হয়নি। "পূর্ণ এক্সেল ড্যাশবোর্ড"-এ গিয়ে CSV আপলোড বা অ্যাকাউন্ট যোগ করুন।'
              : 'No Gmail accounts loaded yet. Open the Excel Hub to upload a CSV or paste accounts.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2 w-10 border-r border-slate-200 dark:border-slate-800">#</th>
                  <th className="px-3 py-2 min-w-[220px] border-r border-slate-200 dark:border-slate-800">
                    Email
                  </th>
                  <th className="px-3 py-2 min-w-[180px] border-r border-slate-200 dark:border-slate-800">
                    Recovery Mail
                  </th>
                  <th className="px-3 py-2 min-w-[190px] border-r border-slate-200 dark:border-slate-800">
                    Status
                  </th>
                  <th className="px-3 py-2 min-w-[220px]">Notes / Report Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {accountExcelReport.previewRows.map((acc, idx) => {
                  const excelLabel = getOverviewExcelStatus(acc);
                  const noteText = acc.notes || acc.lastDetail || '—';
                  return (
                    <tr key={acc.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                      <td className="px-3 py-1.5 font-mono tabular-nums text-slate-500 border-r border-slate-200 dark:border-slate-800">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-1.5 border-r border-slate-200 dark:border-slate-800">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                            {acc.email}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyTextToClipboard(acc.email, 'Email')}
                            className="p-0.5 text-slate-400 hover:text-amber-500 shrink-0"
                            title="Copy Email"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                      <td className="px-3 py-1.5 font-mono text-slate-600 dark:text-slate-300 border-r border-slate-200 dark:border-slate-800 truncate">
                        {acc.recoveryEmail || '—'}
                      </td>
                      <td className="px-2 py-1 border-r border-slate-200 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() => copyTextToClipboard(excelLabel, 'Status')}
                          className={`block w-full text-left px-2 py-0.5 rounded border font-mono text-[11px] font-bold uppercase whitespace-nowrap truncate ${getOverviewBadgeClass(
                            excelLabel
                          )}`}
                        >
                          {excelLabel}
                        </button>
                      </td>
                      <td
                        title={noteText}
                        className="px-3 py-1.5 text-slate-600 dark:text-slate-300 truncate max-w-[320px]"
                      >
                        {noteText}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {accountExcelReport.filteredCount > accountExcelReport.previewRows.length && (
              <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span className="font-mono">
                  Showing {accountExcelReport.previewRows.length} of {accountExcelReport.filteredCount}{' '}
                  rows
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('accounts')}
                  className="font-semibold text-amber-600 dark:text-amber-400 hover:underline"
                >
                  {lang === 'bn' ? 'সব সারি এক্সেল হাব-এ দেখুন →' : 'View all rows in Excel Hub →'}
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 3-Column JARVIS Tactical Cockpit */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT RAIL: System Diagnostics & Tactical Routines */}
        <aside className="xl:col-span-3 space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {lang === 'bn' ? 'সিস্টেম টেলিমেট্রি' : 'System Telemetry'}
              </h2>
              <span className="text-[11px] font-mono text-slate-400 truncate max-w-[110px]">
                {overview.system.hostname}
              </span>
            </div>

            <RadialArcGauge
              label={t.cpuLoad}
              percent={overview.system.cpuUsageEstimatePercent}
              sublabel={`${overview.system.cpuCores} cores · ${overview.system.platform}`}
              tone="amber"
            />
            <RadialArcGauge
              label={t.ramUsed}
              percent={overview.system.memory.usedPercent}
              sublabel={`${formatBytes(overview.system.memory.usedBytes)} / ${formatBytes(overview.system.memory.totalBytes)}`}
              tone="sky"
            />
            <RadialArcGauge
              label={t.diskSpace}
              percent={overview.system.disk.usedPercent}
              sublabel={`${formatBytes(overview.system.disk.freeBytes)} free`}
              tone="emerald"
            />
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {lang === 'bn' ? 'দ্রুত অ্যাকশন' : 'Tactical Subroutines'}
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('files')}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-amber-500/50 transition-colors"
            >
              <span className="flex items-center gap-2 text-slate-800 dark:text-slate-200">
                <FileSearch className="w-3.5 h-3.5 text-amber-500" />
                <span>{lang === 'bn' ? 'ডুপ্লিকেট ও ফাইল স্ক্যান' : 'File & Duplicate Scan'}</span>
              </span>
              <span className="font-mono tabular-nums text-slate-400">
                {overview.optimization.duplicateGroups.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('accounts')}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-amber-500/50 transition-colors"
            >
              <span className="flex items-center gap-2 text-slate-800 dark:text-slate-200">
                <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                <span>{lang === 'bn' ? 'লগইন, 2FA ও পাসওয়ার্ড হাব' : 'Login, 2FA & Password'}</span>
              </span>
              <span className="font-mono tabular-nums text-slate-400">
                {overview.state.accountProfiles?.length ?? 0}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('mesh')}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-amber-500/50 transition-colors"
            >
              <span className="flex items-center gap-2 text-slate-800 dark:text-slate-200">
                <Smartphone className="w-3.5 h-3.5 text-emerald-500" />
                <span>{lang === 'bn' ? 'মোবাইল ও LAN শেয়ার' : 'Mobile & LAN Share'}</span>
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('smtp')}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-amber-500/50 transition-colors"
            >
              <span className="flex items-center gap-2 text-slate-800 dark:text-slate-200">
                <MailCheck className="w-3.5 h-3.5 text-sky-500" />
                <span>{lang === 'bn' ? 'Gmail SMTP হেলথ' : 'Gmail SMTP Health'}</span>
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('desktop')}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 hover:border-amber-500/50 transition-colors"
            >
              <span className="flex items-center gap-2 text-slate-800 dark:text-slate-200">
                <Monitor className="w-3.5 h-3.5 text-emerald-500" />
                <span>{lang === 'bn' ? 'Windows ব্রিজ ও পাওয়ার' : 'Windows Bridge & Power'}</span>
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            </button>
            <button
              type="button"
              onClick={handleDownloadProjectZip}
              disabled={downloadingZip}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 disabled:opacity-60 transition-colors"
            >
              <span className="flex items-center gap-2">
                <Download className="w-3.5 h-3.5" />
                <span>
                  {downloadingZip
                    ? lang === 'bn'
                      ? 'ZIP তৈরি হচ্ছে...'
                      : 'Building ZIP...'
                    : lang === 'bn'
                    ? 'পূর্ণ প্রজেক্ট ডাউনলোড (.zip)'
                    : 'Download Project (.zip)'}
                </span>
              </span>
              <span className="font-mono text-[10px]">PC</span>
            </button>
          </div>
        </aside>

        {/* CENTER FOCAL ANCHOR: Agentic JARVIS Chat + Tool Execution + Web Speech */}
        <section className="xl:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                mIT — {lang === 'bn' ? 'এজেন্টিক AI কমান্ড চ্যাট' : 'Agentic AI Command Chat'}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                {lang === 'bn'
                  ? `স্থায়ী মেমোরি সক্রিয় (${persistedMessages.length} মেসেজ · হিস্ট্রি মনে রাখে)`
                  : `Persistent Memory Active (${persistedMessages.length} messages · Full Context)`}
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span>{overview.state.desktopTargetPath}</span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {persistedMessages.length > 0 && (
                <button
                  type="button"
                  onClick={clearMemory}
                  title={lang === 'bn' ? 'চ্যাট মেমোরি মুছুন' : 'Clear Chat Memory'}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:text-red-600 dark:hover:text-red-400 transition-colors whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{lang === 'bn' ? 'মেমোরি মুছুন' : 'Clear'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setAutoSpeak((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                  autoSpeak
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
              >
                {autoSpeak ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span>{lang === 'bn' ? 'অটো-ভয়েস' : 'Auto Voice'}</span>
              </button>

              {speechSupported && (
                <button
                  type="button"
                  onClick={toggleHandsFreeContinuous}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                    continuousMode && speechListening
                      ? 'bg-red-600 text-white border-red-600 hover:bg-red-700'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <Radio className="w-3.5 h-3.5" />
                  <span>
                    {continuousMode && speechListening
                      ? lang === 'bn'
                        ? 'হ্যান্ডস-ফ্রি চালু'
                        : 'Hands-Free On'
                      : lang === 'bn'
                        ? 'হ্যান্ডস-ফ্রি মোড'
                        : 'Hands-Free'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={toggleSingleVoiceCommand}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 border ${
                  isAnyListening && !continuousMode
                    ? 'bg-red-600 text-white border-red-600 hover:bg-red-700'
                    : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-transparent hover:opacity-90'
                }`}
              >
                {isAnyListening && !continuousMode ? (
                  <Square className="w-3.5 h-3.5" />
                ) : (
                  <Mic className="w-3.5 h-3.5" />
                )}
                <span>{isAnyListening && !continuousMode ? t.voiceStop : t.voiceRecord}</span>
              </button>
            </div>
          </div>

          {/* Animated SVG Aperture + Real Web Audio Waveform */}
          <JarvisCoreAperture
            state={coreState}
            analyser={analyser}
            onToggleVoice={toggleSingleVoiceCommand}
            voiceLabel={isAnyListening ? t.voiceStop : t.voiceRecord}
          />

          {/* Live Web Speech Interim Transcript Bar */}
          {(speechListening || interimTranscript) && (
            <div className="px-4 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-amber-500/40 flex items-center justify-between gap-3 text-xs">
              <div className="min-w-0 flex items-center gap-2">
                <span className="font-mono uppercase text-[11px] text-amber-600 dark:text-amber-400 shrink-0">
                  {continuousMode ? 'HANDS-FREE' : 'VOICE'} ({recognitionLang})
                </span>
                <span className="text-slate-400" aria-hidden="true">·</span>
                <span className="text-slate-800 dark:text-slate-200 truncate">
                  {interimTranscript ||
                    (lang === 'bn'
                      ? 'শুনছি... যেকোনো কাজের নির্দেশ বলুন'
                      : 'Listening... speak any task for mIT')}
                </span>
              </div>
              <button
                type="button"
                onClick={stopListening}
                className="text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline shrink-0"
              >
                {lang === 'bn' ? 'থামান' : 'Stop'}
              </button>
            </div>
          )}

          {/* Persistent Multi-Turn Agentic Conversation Stream */}
          <div
            ref={chatScrollRef}
            className="space-y-3 max-h-[380px] overflow-y-auto pr-1"
          >
            {displayedMessages.length === 0 ? (
              <div className="p-6 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
                {lang === 'bn'
                  ? 'চ্যাট বক্সে বাংলা, বাংলিশ বা ইংরেজিতে কাজের নির্দেশ দিন—mIT আগের কথাবার্তা ও কাজের হিস্ট্রি মনে রেখে সরাসরি কাজ সম্পন্ন করবে।'
                  : 'Give any task in the chat box—mIT remembers conversation & action history and executes multi-step tools automatically.'}
              </div>
            ) : (
              displayedMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`p-4 rounded-lg border space-y-2 ${
                    msg.role === 'user'
                      ? 'bg-slate-100/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700/70'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {msg.role === 'user' ? (lang === 'bn' ? 'আপনি' : 'You') : 'mIT Agent'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-[11px]">
                        {new Date(msg.timestamp).toLocaleTimeString()}
                      </span>
                      {msg.viaVoice && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[11px] text-amber-600 dark:text-amber-400">
                            VOICE
                          </span>
                        </>
                      )}
                    </div>

                    {msg.role === 'assistant' && (
                      <button
                        type="button"
                        onClick={() =>
                          speakWithGeminiOrBrowser(msg.id, msg.text, false, speakWithBrowser)
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        <Volume2 className="w-3 h-3" />
                        <span>{speakingId === msg.id ? 'Stop' : t.voiceSpeak}</span>
                      </button>
                    )}
                  </div>

                  <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                    {msg.text}
                  </p>

                  {/* Real Executed Tool Traces */}
                  {msg.toolTraces && msg.toolTraces.length > 0 && (
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                      {msg.toolTraces.map((trace, idx) => (
                        <div
                          key={`${msg.id}_tool_${idx}`}
                          className="flex items-center gap-2 text-[11px] font-mono text-slate-600 dark:text-slate-400"
                        >
                          <Wrench className="w-3 h-3 text-sky-500 shrink-0" />
                          <span className="text-sky-700 dark:text-sky-400 font-medium shrink-0">
                            {trace.name}
                          </span>
                          <span aria-hidden="true">→</span>
                          <span className="truncate">{trace.resultSummary}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {msg.approvalQueued && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                      <span className="text-amber-700 dark:text-amber-300 font-medium">
                        {lang === 'bn'
                          ? `অনুমোদন প্রয়োজন: ${msg.approvalQueued.titleBn}`
                          : `Approval queued: ${msg.approvalQueued.title}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('reports')}
                        className="inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400 hover:underline whitespace-nowrap shrink-0"
                      >
                        <span>{lang === 'bn' ? 'অনুমোদন কেন্দ্রে যান' : 'Open Approvals'}</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}

            {loading && (
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-sky-500/30 text-xs font-mono text-sky-600 dark:text-sky-400">
                {lang === 'bn'
                  ? 'mIT Agentic AI চিন্তা করছে এবং প্রয়োজনীয় টুল চালাচ্ছে...'
                  : 'mIT Agentic AI reasoning and executing workspace tools...'}
              </div>
            )}
          </div>

          {/* Command Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              executeAgenticCommand(command, false);
            }}
            className="flex flex-col sm:flex-row gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800"
          >
            <input
              ref={inputRef}
              type="text"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder={`${t.commandPlaceholder} (Press /)`}
              className="flex-1 px-4 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
            />
            <button
              type="submit"
              disabled={loading || !command.trim()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" />
              <span>{loading ? (lang === 'bn' ? 'কাজ চলছে...' : 'Running...') : t.sendCommand}</span>
            </button>
          </form>

          {/* Quick Multi-Step Agentic Prompts */}
          <div className="flex flex-wrap items-center gap-1.5">
            {SAMPLE_PROMPTS[lang].map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={loading}
                onClick={() => executeAgenticCommand(prompt, false)}
                className="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700/70 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {prompt}
              </button>
            ))}
          </div>
        </section>

        {/* RIGHT RAIL: Pending Approvals Gate & Live Operations Feed */}
        <aside className="xl:col-span-3 space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                <span>{t.pendingApprovals}</span>
              </h2>
              <span className="text-xs font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                {pendingApprovals.length}
              </span>
            </div>

            {pendingApprovals.length === 0 ? (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                {lang === 'bn'
                  ? 'কোনো পেন্ডিং অনুমোদন নেই।'
                  : 'All actions authorized or clear.'}
              </div>
            ) : (
              <div className="space-y-2.5">
                {pendingApprovals.slice(0, 4).map((apr) => (
                  <div
                    key={apr.id}
                    className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
                  >
                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                      {lang === 'bn' ? apr.titleBn : apr.title}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyApprovalId === apr.id}
                        onClick={() => resolveApprovalInline(apr.id, 'approve')}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded text-[11px] font-medium bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50"
                      >
                        <Check className="w-3 h-3" />
                        <span>{t.approve}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyApprovalId === apr.id}
                        onClick={() => resolveApprovalInline(apr.id, 'reject')}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded text-[11px] font-medium bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-700 disabled:opacity-50"
                      >
                        <X className="w-3 h-3" />
                        <span>{t.reject}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {lang === 'bn' ? 'ওয়ার্কস্পেস ও ব্যাকআপ' : 'Workspace & Backups'}
            </h2>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">{t.workspaceFiles}</div>
                <div className="mt-1 font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-slate-100">
                  {overview.optimization.totalFiles}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">{t.backupsSaved}</div>
                <div className="mt-1 font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-slate-100">
                  {overview.state.backups.length}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {lang === 'bn' ? 'সাম্প্রতিক কার্যক্রম' : 'Recent Operations'}
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('reports')}
                className="text-[11px] font-medium text-amber-600 dark:text-amber-400 hover:underline"
              >
                {lang === 'bn' ? 'সব দেখুন' : 'View All'}
              </button>
            </div>
            <div className="space-y-2">
              {overview.state.history.slice(0, 5).map((log) => (
                <div
                  key={log.id}
                  className="text-xs border-b last:border-b-0 border-slate-200 dark:border-slate-800 pb-2 last:pb-0"
                >
                  <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    {log.action}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {log.detail}
                  </div>
                </div>
              ))}
              {overview.state.history.length === 0 && (
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {lang === 'bn' ? 'এখনো কোনো কার্যক্রম রেকর্ড হয়নি।' : 'No recent operations yet.'}
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* Compact Module Architecture Strip */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t.readinessTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t.readinessSubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowPromoStudio(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 whitespace-nowrap shrink-0"
          >
            <Film className="w-3.5 h-3.5" />
            <span>{lang === 'bn' ? 'সব মডিউল প্রোমো ভিডিও দেখুন ও ডাউনলোড' : 'Watch & Export Full Promo Video'}</span>
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
          {architectureMatrix.map((row) => (
            <button
              key={row.module}
              type="button"
              onClick={() => onNavigate(row.tab)}
              className="px-5 py-3.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 last:border-b-0"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate">{row.module}</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 pl-5 truncate">
                  {row.mode}
                </div>
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </button>
          ))}
        </div>
      </section>

      {showPromoStudio && (
        <PromoVideoStudioModal
          lang={lang}
          onClose={() => setShowPromoStudio(false)}
          onNavigate={onNavigate}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
