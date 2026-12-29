import {
  ArrowRight,
  Check,
  Copy,
  Download,
  Film,
  KeyRound,
  MailCheck,
  Pause,
  Play,
   RotateCcw,
  Send,
  SkipBack,
  SkipForward,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lang, NavSection } from '../types';
import { authFetch } from '../utils/authFetch';

interface Props {
  lang: Lang;
  onClose: () => void;
  onNavigate: (tab: NavSection) => void;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

export interface DetailedTutorial {
  id: 'security' | 'smtp_imap' | 'sender_business';
  titleEn: string;
  titleBn: string;
  subtitleEn: string;
  subtitleBn: string;
  accentHex: string;
  icon: typeof KeyRound;
  scenes: Array<{
    index: string;
    targetTab: NavSection;
    durationSec: number;
    titleEn: string;
    titleBn: string;
    stepEn: string;
    stepBn: string;
    explanationEn: string;
    explanationBn: string;
    narrationEn: string;
    narrationBn: string;
    visualType: 'security_hub' | 'smtp_checker' | 'imap_vault' | 'sender_campaign' | 'business_hisab';
  }>;
}

const DETAILED_TUTORIALS: DetailedTutorial[] = [
  {
    id: 'security',
    titleEn: 'Tutorial 1: Login, Live 2FA & Password Hub',
    titleBn: 'ভিডিও ১: লগইন, লাইভ 2FA ও পাসওয়ার্ড হাব (সম্পূর্ণ গাইড)',
    subtitleEn: 'Step-by-step walkthrough for beginners on managing accounts, 6-digit TOTP codes & app passwords.',
    subtitleBn: 'যাঁরা সফটওয়্যার একদম বোঝেন না, তাঁদের জন্য অ্যাকাউন্ট, ৬-ডিজিট 2FA কোড ও অ্যাপ পাসওয়ার্ড ব্যবহারের সহজ পদ্ধতি।',
    accentHex: '#8B5CF6',
    icon: KeyRound,
    scenes: [
      {
        index: '01',
        targetTab: 'accounts',
        durationSec: 9,
        titleEn: 'Step 1: Adding & Registering Gmail Accounts',
        titleBn: 'ধাপ ১: জিমেইল বা ইমেইল অ্যাকাউন্ট যুক্ত করা',
        stepEn: 'Paste credentials in Format 1 (host|user|pass) or Format 2 (user|pass|)',
        stepBn: 'ফরম্যাট ১ (host|user|pass) বা ফরম্যাট ২ (user|pass|)-এ ইমেইল ও পাসওয়ার্ড পেস্ট করুন।',
        explanationEn: 'Every account is securely indexed with automatic status detection and encrypted storage.',
        explanationBn: 'প্রতিটি অ্যাকাউন্ট স্বয়ংক্রিয়ভাবে সিকিউরডভাবে সেভ হয় এবং স্ট্যাটাস ট্র্যাক হতে থাকে।',
        narrationEn:
          'Welcome to the Login, 2FA, and Password Hub masterclass. To begin, simply paste your account credentials in Format 1 with host, username, and password, or Format 2 with username and password. The system automatically registers and organizes every single record.',
        narrationBn:
          'স্বাগতম লগইন, 2FA ও পাসওয়ার্ড হাব টিউটোরিয়ালে। প্রথমে আপনার জিমেইল বা যেকোনো ইমেইল অ্যাকাউন্ট এখানে ফরম্যাট অনুযায়ী পেস্ট করুন। সিস্টেম সাথে সাথে প্রতিটি অ্যাকাউন্টকে সাজিয়ে নেবে।',
        visualType: 'security_hub',
      },
      {
        index: '02',
        targetTab: 'accounts',
        durationSec: 9.5,
        titleEn: 'Step 2: Live 6-Digit TOTP 2FA Generator',
        titleBn: 'ধাপ ২: লাইভ ৬-ডিজিট 2FA কোড জেনারেটর',
        stepEn: 'Watch the real-time 30-second countdown timer generate fresh authenticator codes',
        stepBn: 'রিয়েল-টাইম ৩০-সেকেন্ড টাইমার দেখে সিকিউরিটি 2FA কোড জেনারেট করুন।',
        explanationEn: 'No need for external apps—generate secure 2FA codes directly inside your dashboard.',
        explanationBn: 'বাইরের কোনো অ্যাপ লাগবে না—ড্যাশবোর্ড থেকেই সরাসরি সিকিউরিটি কোড পেয়ে যাবেন।',
        narrationEn:
          'When an account has two-step verification enabled, you do not need your phone. The built-in TOTP generator calculates fresh 6-digit authenticator codes every 30 seconds right on your screen.',
        narrationBn:
          'যেসব অ্যাকাউন্টে টু-স্টেপ ভেরিফিকেশন চালু আছে, তাদের জন্য আলাদা ফোনের প্রয়োজন নেই। ড্যাশবোর্ডের বিল্ট-ইন TOTP জেনারেটর প্রতি ৩০ সেকেন্ডে নতুন ৬-ডিজিট কোড নিজে থেকেই তৈরি করে দেয়।',
        visualType: 'security_hub',
      },
      {
        index: '03',
        targetTab: 'accounts',
        durationSec: 9.5,
        titleEn: 'Step 3: 1-Click Google Security & App Passwords',
        titleBn: 'ধাপ ৩: ১-ক্লিকে জিমেইল App Password ও সিকিউরিটি লিংক',
        stepEn: 'Click any account to instantly open direct Google Security & App Password pages',
        stepBn: 'যেকোনো অ্যাকাউন্টে ক্লিক করে সরাসরি জিমেইল অ্যাপ পাসওয়ার্ড বা 2FA পেজে যান।',
        explanationEn: 'Bypasses manual searching—opens official Google account security continuation URLs.',
        explanationBn: 'খুঁজাখুঁজি ছাড়াই সরাসরি গুগলের অফিশিয়াল সিকিউরিটি পেজে নিয়ে যাবে।',
        narrationEn:
          'Need to generate an App Password or update your recovery email? Click the 1-Click Security Links button. It opens the exact Google security portal for that specific email address instantly.',
        narrationBn:
          'অ্যাপ পাসওয়ার্ড তৈরি করতে চান বা রিকভারি ইমেইল বদলাতে চান? ১-ক্লিক সিকিউরিটি লিংকে ক্লিক করলেই সরাসরি সেই জিমেইলের অফিশিয়াল গুগল সিকিউরিটি পেজ ওপেন হয়ে যাবে।',
        visualType: 'security_hub',
      },
      {
        index: '04',
        targetTab: 'accounts',
        durationSec: 9,
        titleEn: 'Step 4: Auto-Detect Status On Return',
        titleBn: 'ধাপ ৪: কাজ শেষে ফিরলেই স্ট্যাটাস অটো আপডেট',
        stepEn: 'Switch back to the tab and watch live status verification update automatically',
        stepBn: 'ব্রাউজার ট্যাবে ফিরে আসতেই স্ট্যাটাস যাচাই হয়ে আপডেট হয়ে যায়।',
        explanationEn: 'Confirms instantly whether your password or App Password is working without manual re-testing.',
        explanationBn: 'ম্যানুয়ালি আবার টেস্ট করা ছাড়াই আপনার পাসওয়ার্ড বা অ্যাপ পাসওয়ার্ড কাজ করছে কিনা তা জানিয়ে দেবে।',
        narrationEn:
          'After you configure your security settings on Google and return to the app, auto-detect immediately tests your credentials and updates your dashboard status to Good or Verified.',
        narrationBn:
          'গুগলে গিয়ে পাসওয়ার্ড বা অ্যাপ পাসওয়ার্ড সেট করে যখনই আপনি আবার এই ট্যাবে ফিরে আসবেন, সিস্টেম নিজে থেকেই অ্যাকাউন্ট টেস্ট করে স্ট্যাটাস আপডেট করে দেবে।',
        visualType: 'security_hub',
      },
    ],
  },
  {
    id: 'smtp_imap',
    titleEn: 'Tutorial 2: Bulk SMTP Checker & IMAP Extractor',
    titleBn: 'ভিডিও ২: বাল্ক SMTP চেকার ও IMAP এক্সট্র্যাক্টর মাস্টারক্লাস',
    subtitleEn: 'Master real SMTP credential testing, Inbox/Sent contact extraction and ALL DATA vault CRM.',
    subtitleBn: 'আসল SMTP পরীক্ষা করা এবং Inbox ও Sent বক্স থেকে হাজার হাজার কন্টাক্ট সংগ্রহ করার সম্পূর্ণ নিয়ম।',
    accentHex: '#10B981',
    icon: MailCheck,
    scenes: [
      {
        index: '01',
        targetTab: 'smtp',
        durationSec: 9,
        titleEn: 'Step 1: Preparing & Loading SMTP Lists',
        titleBn: 'ধাপ ১: SMTP লিস্ট তৈরি ও লোড করা',
        stepEn: 'Load .txt or .csv files containing your host, username, and password records',
        stepBn: 'আপনার host|username|password সম্বলিত .txt বা .csv ফাইল লোড করুন।',
        explanationEn: 'Clean parser removes comments and blank lines while preserving secret formatting.',
        explanationBn: 'ক্লিন পার্সার অপ্রয়োজনীয় লাইন বাদ দিয়ে সঠিক ফরম্যাট গুছিয়ে নেয়।',
        narrationEn:
          'Welcome to the Bulk SMTP Checker masterclass. Start by loading your text or CSV file containing raw SMTP records. The checker supports standard 587 STARTTLS, 465 SSL, and 2525 ports.',
        narrationBn:
          'স্বাগতম বাল্ক SMTP চেকার মাস্টারক্লাসে। আপনার SMTP লিস্টের .txt বা .csv ফাইলটি এখানে লোড করুন। সিস্টেম ৫৮৭, ৪৬৫ এবং ২৫২৫ পোর্টে শতভাগ আসল পরীক্ষা চালায়।',
        visualType: 'smtp_checker',
      },
      {
        index: '02',
        targetTab: 'smtp',
        durationSec: 9.5,
        titleEn: 'Step 2: Running 100% Real Verification Workers',
        titleBn: 'ধাপ ২: প্যারালাল ওয়ার্কার দিয়ে রিয়েল ভেরিফিকেশন',
        stepEn: 'Configure 1 to 20 parallel workers for high-speed checking without UI freezing',
        stepBn: '১ থেকে ২০ পর্যন্ত ওয়ার্কার সেট করে খুব দ্রুত ও কোনো ল্যাগ ছাড়াই পরীক্ষা চালান।',
        explanationEn: 'Every line is tested against real mail servers—no fake success guarantees.',
        explanationBn: 'প্রতিটি লাইন সরাসরি রিয়েল মেইল সার্ভারে টেস্ট করা হয়—কোনো ফেক রেজাল্ট নেই।',
        narrationEn:
          'Set your desired number of parallel workers and click Start. The background engine tests real socket connections and authentication against mail servers, separating valid records instantly.',
        narrationBn:
          'আপনার পছন্দমতো ওয়ার্কার সংখ্যা বসিয়ে স্টার্ট বাটনে ক্লিক করুন। ব্যাকগ্রাউন্ড ইঞ্জিন সরাসরি সার্ভারে কানেক্ট করে সঠিক এবং ভুল অ্যাকাউন্টগুলো আলাদা করে ফেলে।',
        visualType: 'smtp_checker',
      },
      {
        index: '03',
        targetTab: 'smtp',
        durationSec: 9.5,
        titleEn: 'Step 3: IMAP Inbox & Sent Contact Extraction',
        titleBn: 'ধাপ ৩: IMAP দিয়ে Inbox ও Sent কন্টাক্ট সংগ্রহ',
        stepEn: 'Connect over TLS 993 to scan thousands of incoming and outgoing customer messages',
        stepBn: 'TLS 993 পোর্টের মাধ্যমে হাজার হাজার ইনবক্স ও সেন্ড মেইল মেসেজ স্ক্যান করুন।',
        explanationEn: 'Extracts names, email addresses, and domains while automatically filtering duplicates.',
        explanationBn: 'নাম, ইমেইল ও ডোমেন সংগ্রহ করে এবং ডুপ্লিকেট ইমেইল নিজে থেকেই বাদ দিয়ে দেয়।',
        narrationEn:
          'Switch to the IMAP Contact Extractor. Enter your account credentials and select whether to scan Inbox, Sent, or both. The batch reader parses headers to harvest thousands of clean customer emails.',
        narrationBn:
          'এবার IMAP কন্টাক্ট এক্সট্র্যাক্টরে যান। অ্যাকাউন্ট দিয়ে Inbox ও Sent সিলেক্ট করুন। সিস্টেম মেইলের ভেতর থেকে হাজার হাজার কাস্টমার ইমেইল ও নাম বের করে আনে।',
        visualType: 'imap_vault',
      },
      {
        index: '04',
        targetTab: 'smtp',
        durationSec: 9,
        titleEn: 'Step 4: ALL DATA Vault CRM & Checkpoint Resume',
        titleBn: 'ধাপ ৪: ALL DATA ভল্ট ও চেকপয়েন্ট রিজিউম',
        stepEn: 'Access permanent storage, copy emails instantly, or resume interrupted runs',
        stepBn: 'স্থায়ী ALL DATA ভল্ট থেকে এক ক্লিকে কপি করুন অথবা যেকোনো সময় কাজ রিজিউম করুন।',
        explanationEn: 'Never lose progress—if your PC restarts, resume exactly where you left off.',
        explanationBn: 'কখনোই ডেটা হারাবে না—PC বন্ধ হলেও আগের বন্ধ হওয়া জায়গা থেকে আবার শুরু হবে।',
        narrationEn:
          'All extracted leads are safely saved inside your permanent ALL DATA vault. If your PC restarts or internet drops, checkpoint resume ensures you continue right from your exact last position.',
        narrationBn:
          'সংগৃহীত সব কন্টাক্ট আপনার স্থায়ী ALL DATA ভল্টে জমা থাকে। আপনার কম্পিউটার রিস্টার্ট হলেও কোনো ডেটা হারাবে না—যেখান থেকে বন্ধ হয়েছিল, ঠিক সেখান থেকেই আবার শুরু করা যাবে।',
        visualType: 'imap_vault',
      },
    ],
  },
  {
    id: 'sender_business',
    titleEn: 'Tutorial 3: Advance SMTP Sender & Business Hisab',
    titleBn: 'ভিডিও ৩: অ্যাডভান্স SMTP সেন্ডার ও বিজনেস হিসাব (মাস্টারক্লাস)',
    subtitleEn: 'Learn how to run bulk email marketing campaigns and manage client sales, payments and dues.',
    subtitleBn: 'বাল্ক ইমেইল ক্যাম্পেইন পরিচালনা করা এবং প্রতিটি ক্লায়েন্টের বেচা-কেনা, জমা ও বকেয়া হিসাব রাখা।',
    accentHex: '#EC4899',
    icon: Send,
    scenes: [
      {
        index: '01',
        targetTab: 'sender',
        durationSec: 9,
        titleEn: 'Step 1: Setting Up Advance SMTP Data Sender',
        titleBn: 'ধাপ ১: অ্যাডভান্স SMTP সেন্ডার সেটআপ করা',
        stepEn: 'Load sender SMTP accounts and paste recipient email lists securely',
        stepBn: 'সেন্ডার SMTP অ্যাকাউন্ট এবং প্রাপকদের ইমেইল লিস্ট নিরাপদে যুক্ত করুন।',
        explanationEn: 'Controls delivery speed with adjustable rate limiting to ensure high inbox placement.',
        explanationBn: 'নিয়ন্ত্রিত গতিতে (Rate Limit) মেইল পাঠিয়ে ইনবক্সে পৌঁছানো নিশ্চিত করে।',
        narrationEn:
          'Welcome to the Advance SMTP Sender and Business Hisab masterclass. In this video, you will learn how to configure multi-sender accounts and paste your recipient target lists.',
        narrationBn:
          'স্বাগতম অ্যাডভান্স SMTP সেন্ডার ও বিজনেস হিসাব মাস্টারক্লাসে। এই ভিডিওতে আপনি শিখবেন কীভাবে একাধিক সেন্ডার দিয়ে বাল্ক ইমেইল ক্যাম্পেইন সাজাতে হয়।',
        visualType: 'sender_campaign',
      },
      {
        index: '02',
        targetTab: 'sender',
        durationSec: 9.5,
        titleEn: 'Step 2: Throttled Campaigns & Live Delivery Stats',
        titleBn: 'ধাপ ২: সেন্ডিং ক্যাম্পেইন ও লাইভ ডেলিভারি রিপোর্ট',
        stepEn: 'Monitor live sending success, active worker threads, and retry counters',
        stepBn: 'লাইভ সেন্ডিং স্ট্যাটাস, ওয়ার্কার প্রগ্রেস এবং ডেলিভারি কাউন্টার দেখুন।',
        explanationEn: 'Provides transparent progress tracking with zero blocked interface threads.',
        explanationBn: 'সফটওয়্যার স্লো না করেই খুব স্মুথলি বাল্ক মেইল সেন্ডিং সম্পন্ন হয়।',
        narrationEn:
          'Launch your bulk campaign. The throttled background streamer dispatches emails safely while displaying live success counts, failure logs, and completion progress right on your screen.',
        narrationBn:
          'আপনার ক্যাম্পেইন স্টার্ট করুন। ব্যাকগ্রাউন্ড সেন্ডার খুব সুন্দর গতিতে মেইল পাঠাতে থাকে এবং স্ক্রিনেই লাইভ সফল ও ব্যর্থ সেন্ডিংয়ের হিসাব দেখতে পাবেন।',
        visualType: 'sender_campaign',
      },
      {
        index: '03',
        targetTab: 'business',
        durationSec: 9.5,
        titleEn: 'Step 3: Recording Client Sales & Payments in Hisab',
        titleBn: 'ধাপ ৩: বিজনেস হিসাবে কাস্টমার বিক্রি ও নগদ জমা লেখা',
        stepEn: 'Log customer sales, unit quantities, agreed rates, and partial cash payments',
        stepBn: 'গ্রাহকের নাম, পিস, রেট এবং জমা দেওয়া টাকা খুব সহজে এন্ট্রি করুন।',
        explanationEn: 'Automatically computes remaining customer dues and total business turnover.',
        explanationBn: 'সিস্টেম নিজেই বাকি টাকা এবং মোট ব্যবসার হিসাব বের করে নেয়।',
        narrationEn:
          'Now switch to Business Hisab. Record client sales by specifying items, quantities, and rates. Whenever a customer pays via cash or bank, record the payment instantly.',
        narrationBn:
          'এবার বিজনেস হিসাব মডিউলে আসুন। কোন কাস্টমার কয়টা আইটেম নিলেন, দর কত এবং তিনি কত টাকা নগদে দিলেন তা এখানে লিখে রাখুন।',
        visualType: 'business_hisab',
      },
      {
        index: '04',
        targetTab: 'business',
        durationSec: 9,
        titleEn: 'Step 4: Client Due Statements & CSV Exports',
        titleBn: 'ধাপ ৪: কাস্টমার বকেয়া স্টেটমেন্ট ও CSV ডাউনলোড',
        stepEn: 'View individual customer ledger summaries and export clean financial records',
        stepBn: 'যেকোনো কাস্টমারের সম্পূর্ণ লেজার দেখুন এবং এক ক্লিকে CSV ফাইল ডাউনলোড করুন।',
        explanationEn: 'Keep zero-error financial statements for your agency or digital service business.',
        explanationBn: 'আপনার ব্যবসা বা এজেন্সির হিসাব রাখুন শতভাগ নির্ভুল ও পরিপাটি।',
        narrationEn:
          'Generate customer due statements and export financial ledgers to CSV format with a single click. Your business finances remain organized, transparent, and completely error-free.',
        narrationBn:
          'এক ক্লিকে যেকোনো কাস্টমারের বাকি ও জমার স্টেটমেন্ট দেখে নিন বা CSV ফাইলে ডাউনলোড করে নিন। আপনার ব্যবসার আর্থিক হিসাব থাকবে একদম পরিপাটি ও নির্ভুল।',
        visualType: 'business_hisab',
      },
    ],
  },
];

// Decode audio base64 via Web Audio API
async function decodeAudioBase64ToBuffer(
  audioCtx: AudioContext,
  base64: string
): Promise<AudioBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return await audioCtx.decodeAudioData(bytes.buffer.slice(0));
}

export const PromoVideoStudioModal: React.FC<Props> = ({
  lang: initialLang,
  onClose,
  onNavigate,
  onNotify,
}) => {
  const [videoLang, setVideoLang] = useState<Lang>(initialLang);
  const [selectedTutorialId, setSelectedTutorialId] = useState<DetailedTutorial['id']>('security');
  const [sceneIdx, setSceneIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [progressInScene, setProgressInScene] = useState(0); // 0..1
  const [recordingVideo, setRecordingVideo] = useState(false);
  const [recordProgressPct, setRecordProgressPct] = useState(0);
  const [exportedVideoUrl, setExportedVideoUrl] = useState<string | null>(null);
  const [copiedScript, setCopiedScript] = useState(false);
  const [ttsStatus, setTtsStatus] = useState<'idle' | 'loading' | 'active' | 'fallback'>('idle');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const currentSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const ttsCacheRef = useRef<Map<string, string>>(new Map());
  const rafRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(performance.now());
  const sceneElapsedRef = useRef<number>(0);
  const playingRef = useRef<boolean>(true);
  const sceneIdxRef = useRef<number>(0);
  const recordingCancelRef = useRef<boolean>(false);

  playingRef.current = playing;
  sceneIdxRef.current = sceneIdx;

  const activeTutorial = useMemo(
    () => DETAILED_TUTORIALS.find((t) => t.id === selectedTutorialId) || DETAILED_TUTORIALS[0],
    [selectedTutorialId]
  );
  const currentScene = activeTutorial.scenes[sceneIdx] || activeTutorial.scenes[0];

  const getAudioCtx = useCallback(() => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtxRef.current = new AudioCtor();
    }
    if (audioCtxRef.current.state === 'suspended') {
      void audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  }, []);

  const stopAllAudio = useCallback(() => {
    if (currentSourceRef.current) {
      try {
        currentSourceRef.current.stop();
      } catch {
        // already stopped
      }
      currentSourceRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const fetchSceneVoiceBase64 = useCallback(
    async (sceneNarration: string, cacheKey: string, language: Lang): Promise<string | null> => {
      const fullKey = `${cacheKey}_${language}`;
      const cached = ttsCacheRef.current.get(fullKey);
      if (cached) return cached;

      try {
        const res = await authFetch('/api/ai/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: sceneNarration }),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as { audioBase64?: string };
        if (data?.audioBase64) {
          ttsCacheRef.current.set(fullKey, data.audioBase64);
          return data.audioBase64;
        }
        return null;
      } catch {
        return null;
      }
    },
    []
  );

  // Play narration audio for current scene
  useEffect(() => {
    if (recordingVideo) return;
    stopAllAudio();
    if (!playing || !voiceEnabled) {
      setTtsStatus('idle');
      return;
    }

    let cancelled = false;
    const narrationText = videoLang === 'bn' ? currentScene.narrationBn : currentScene.narrationEn;

    (async () => {
      setTtsStatus('loading');
      const b64 = await fetchSceneVoiceBase64(narrationText, `${activeTutorial.id}_${currentScene.index}`, videoLang);
      if (cancelled || !playingRef.current) return;

      if (b64) {
        try {
          const ctx = getAudioCtx();
          const buf = await decodeAudioBase64ToBuffer(ctx, b64);
          if (cancelled || !playingRef.current) return;
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(ctx.destination);
          currentSourceRef.current = src;
          src.start(0);
          setTtsStatus('active');
          return;
        } catch {
          // fallback below
        }
      }

      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        setTtsStatus('fallback');
        const utter = new SpeechSynthesisUtterance(narrationText);
        utter.lang = videoLang === 'bn' ? 'bn-BD' : 'en-US';
        utter.rate = 1.02;
        window.speechSynthesis.speak(utter);
      } else {
        setTtsStatus('idle');
      }
    })();

    return () => {
      cancelled = true;
      stopAllAudio();
    };
  }, [
    activeTutorial.id,
    currentScene,
    videoLang,
    playing,
    voiceEnabled,
    recordingVideo,
    fetchSceneVoiceBase64,
    getAudioCtx,
    stopAllAudio,
  ]);

  // Draw tutorial canvas frame
  const drawTutorialFrame = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      tutorial: DetailedTutorial,
      scene: typeof activeTutorial.scenes[0],
      tNorm: number,
      sIdx: number,
      language: Lang
    ) => {
      const W = 1280;
      const H = 720;

      // Background
      ctx.fillStyle = '#090E1A';
      ctx.fillRect(0, 0, W, H);

      // Grid
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.055)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx <= W; gx += 64) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, H);
        ctx.stroke();
      }
      for (let gy = 0; gy <= H; gy += 64) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(W, gy);
        ctx.stroke();
      }

      // Accent wash
      const grad = ctx.createRadialGradient(960, 260, 20, 960, 260, 480);
      grad.addColorStop(0, `${tutorial.accentHex}24`);
      grad.addColorStop(1, 'rgba(9, 14, 26, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      // Top brand header
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(0, 0, W, 68);
      ctx.strokeStyle = '#1E293B';
      ctx.beginPath();
      ctx.moveTo(0, 68);
      ctx.lineTo(W, 68);
      ctx.stroke();

      ctx.fillStyle = '#F8FAFC';
      ctx.font = 'bold 20px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillText('MHITSOLUTION · Masterclass Tutorial Studio', 44, 42);

      ctx.fillStyle = tutorial.accentHex;
      ctx.font = 'bold 14px "JetBrains Mono", monospace';
      ctx.fillText(`CHAPTER ${scene.index} / 04`, W - 180, 40);

      // Left column text
      const fadeIn = Math.min(1, tNorm * 5.0);
      ctx.save();
      ctx.globalAlpha = fadeIn;

      const title = language === 'bn' ? scene.titleBn : scene.titleEn;
      const step = language === 'bn' ? scene.stepBn : scene.stepEn;
      const explanation = language === 'bn' ? scene.explanationBn : scene.explanationEn;

      ctx.fillStyle = tutorial.accentHex;
      ctx.font = 'bold 13px "JetBrains Mono", monospace';
      ctx.fillText(`${scene.index}  ·  ${tutorial.titleEn.split(':')[0]}`, 48, 122);

      ctx.fillStyle = '#F8FAFC';
      ctx.font = 'bold 32px "Plus Jakarta Sans", system-ui, sans-serif';
      const titleLines = wrapCanvasText(ctx, title, 480);
      titleLines.slice(0, 2).forEach((ln, idx) => {
        ctx.fillText(ln, 48, 168 + idx * 40);
      });

      let yCursor = 260;
      const blocks = [
        { k: language === 'bn' ? 'কীভাবে করবেন' : 'ACTION STEP', v: step, col: '#E2E8F0' },
        { k: language === 'bn' ? 'কেন গুরুত্বপূর্ণ' : 'WHY IT MATTERS', v: explanation, col: '#94A3B8' },
      ];

      for (const b of blocks) {
        ctx.fillStyle = tutorial.accentHex;
        ctx.font = 'bold 11px "JetBrains Mono", monospace';
        ctx.fillText(b.k, 48, yCursor);
        yCursor += 20;
        ctx.fillStyle = b.col;
        ctx.font = '500 16px "Plus Jakarta Sans", system-ui, sans-serif';
        const wrapped = wrapCanvasText(ctx, b.v, 470);
        wrapped.slice(0, 2).forEach((ln) => {
          ctx.fillText(ln, 48, yCursor);
          yCursor += 22;
        });
        yCursor += 20;
      }
      ctx.restore();

      // Right Mockup Stage
      const px = 560;
      const py = 100;
      const pw = 672;
      const ph = 490;

      roundRect(ctx, px, py, pw, ph, 14, '#0F172A', '#1E293B');
      ctx.fillStyle = '#141E33';
      roundRectTop(ctx, px, py, pw, 36, 14);
      ctx.strokeStyle = '#1E293B';
      ctx.beginPath();
      ctx.moveTo(px, py + 36);
      ctx.lineTo(px + pw, py + 36);
      ctx.stroke();

      ['#EF4444', '#F59E0B', '#10B981'].forEach((c, ci) => {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.arc(px + 20 + ci * 16, py + 18, 4.5, 0, Math.PI * 2);
        ctx.fill();
      });

      ctx.fillStyle = '#94A3B8';
      ctx.font = '12px "JetBrains Mono", monospace';
      ctx.fillText(`SIMULATION // ${scene.visualType.toUpperCase()}`, px + 76, py + 22);

      drawDetailedMockup(ctx, scene, px + 20, py + 52, pw - 40, ph - 68, tNorm, tutorial.accentHex);

      // Bottom Subtitle & Timeline
      ctx.fillStyle = '#0D1424';
      ctx.fillRect(0, 616, W, 104);
      ctx.strokeStyle = '#1E293B';
      ctx.beginPath();
      ctx.moveTo(0, 616);
      ctx.lineTo(W, 616);
      ctx.stroke();

      const subtitleText = language === 'bn' ? scene.narrationBn : scene.narrationEn;
      ctx.fillStyle = '#F1F5F9';
      ctx.font = '500 15px "Plus Jakarta Sans", system-ui, sans-serif';
      const subLines = wrapCanvasText(ctx, subtitleText, W - 120);
      subLines.slice(0, 2).forEach((ln, li) => {
        ctx.fillText(ln, 48, 648 + li * 22);
      });

      // 4-chapter timeline bar
      const barY = 696;
      const segGap = 8;
      const segW = (W - 96 - segGap * 3) / 4;
      for (let i = 0; i < 4; i++) {
        const sx = 48 + i * (segW + segGap);
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(sx, barY, segW, 6);
        let fillPct = 0;
        if (i < sIdx) fillPct = 1;
        else if (i === sIdx) fillPct = tNorm;
        if (fillPct > 0) {
          ctx.fillStyle = tutorial.accentHex;
          ctx.fillRect(sx, barY, segW * fillPct, 6);
        }
      }
    },
    []
  );

  // Animation Loop
  useEffect(() => {
    if (recordingVideo) return;
    lastFrameTimeRef.current = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastFrameTimeRef.current) / 1000);
      lastFrameTimeRef.current = now;

      if (playingRef.current) {
        sceneElapsedRef.current += dt;
        if (sceneElapsedRef.current >= currentScene.durationSec) {
          sceneElapsedRef.current = 0;
          const nextIdx = (sceneIdxRef.current + 1) % activeTutorial.scenes.length;
          sceneIdxRef.current = nextIdx;
          setSceneIdx(nextIdx);
        }
      }

      const norm = Math.max(0, Math.min(1, sceneElapsedRef.current / currentScene.durationSec));
      setProgressInScene(norm);

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          drawTutorialFrame(ctx, activeTutorial, currentScene, norm, sceneIdxRef.current, videoLang);
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [activeTutorial, currentScene, drawTutorialFrame, recordingVideo, videoLang]);

  const handleSelectTutorial = (tId: DetailedTutorial['id']) => {
    setSelectedTutorialId(tId);
    setSceneIdx(0);
    sceneElapsedRef.current = 0;
    setProgressInScene(0);
    setPlaying(true);
  };

  const handleSelectScene = (idx: number) => {
    sceneElapsedRef.current = 0;
    setProgressInScene(0);
    setSceneIdx(idx);
  };

  // Render video export for selected tutorial
  const handleExportTutorialVideo = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (typeof MediaRecorder === 'undefined') {
      onNotify('MediaRecorder not supported in this browser.', 'error');
      return;
    }

    stopAllAudio();
    setPlaying(false);
    setRecordingVideo(true);
    setRecordProgressPct(0);
    recordingCancelRef.current = false;

    if (exportedVideoUrl) {
      URL.revokeObjectURL(exportedVideoUrl);
      setExportedVideoUrl(null);
    }

    try {
      const ctx2d = canvas.getContext('2d');
      if (!ctx2d) throw new Error('Canvas unavailable');

      const audioCtx = getAudioCtx();
      const dest = audioCtx.createMediaStreamDestination();

      const masterGain = audioCtx.createGain();
      masterGain.gain.value = 0.03;
      masterGain.connect(dest);
      const osc = audioCtx.createOscillator();
      osc.frequency.value = 196;
      osc.connect(masterGain);
      osc.start();

      const audioBuffers: Array<AudioBuffer | null> = await Promise.all(
        activeTutorial.scenes.map(async (sc) => {
          if (!voiceEnabled) return null;
          const text = videoLang === 'bn' ? sc.narrationBn : sc.narrationEn;
          const b64 = await fetchSceneVoiceBase64(text, `${activeTutorial.id}_${sc.index}`, videoLang);
          if (!b64) return null;
          try {
            return await decodeAudioBase64ToBuffer(audioCtx, b64);
          } catch {
            return null;
          }
        })
      );

      const canvasStream = canvas.captureStream(30);
      const combined = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...dest.stream.getAudioTracks(),
      ]);

      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : 'video/webm';

      const recorder = new MediaRecorder(combined, {
        mimeType,
        videoBitsPerSecond: 3_500_000,
      });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      const stoppedPromise = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
      });

      recorder.start(250);

      const totalSec = activeTutorial.scenes.reduce((acc, sc, i) => {
        const audioDur = audioBuffers[i]?.duration ? audioBuffers[i]!.duration + 0.6 : 0;
        return acc + Math.max(sc.durationSec, audioDur);
      }, 0);
      let elapsedOverall = 0;

      for (let i = 0; i < activeTutorial.scenes.length; i++) {
        if (recordingCancelRef.current) break;
        const sc = activeTutorial.scenes[i];
        setSceneIdx(i);
        const aBuf = audioBuffers[i];
        const sceneDur = Math.max(sc.durationSec, aBuf ? aBuf.duration + 0.6 : sc.durationSec);

        if (aBuf) {
          const vSrc = audioCtx.createBufferSource();
          vSrc.buffer = aBuf;
          vSrc.connect(dest);
          vSrc.start();
        }

        const startT = performance.now();
        while (!recordingCancelRef.current) {
          const secInScene = (performance.now() - startT) / 1000;
          if (secInScene >= sceneDur) break;
          const norm = Math.min(1, secInScene / sceneDur);
          setProgressInScene(norm);
          drawTutorialFrame(ctx2d, activeTutorial, sc, norm, i, videoLang);
          setRecordProgressPct(Math.min(99, Math.round(((elapsedOverall + secInScene) / totalSec) * 100)));
          await new Promise((r) => setTimeout(r, 33));
        }
        elapsedOverall += sceneDur;
      }

      osc.stop();
      recorder.stop();
      const blob = await stoppedPromise;

      if (!recordingCancelRef.current && blob.size > 0) {
        const url = URL.createObjectURL(blob);
        setExportedVideoUrl(url);
        const a = document.createElement('a');
        a.href = url;
        a.download = `MHITSOLUTION_${activeTutorial.id}_Tutorial_${videoLang.toUpperCase()}_${Date.now()}.webm`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setRecordProgressPct(100);
        onNotify(
          videoLang === 'bn'
            ? 'টিউটোরিয়াল ভিডিও সফলভাবে ডাউনলোড হয়েছে!'
            : 'Tutorial video successfully downloaded!',
          'info'
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Video export failed', 'error');
    } finally {
      setRecordingVideo(false);
    }
  };

  const scriptText = useMemo(() => {
    return activeTutorial.scenes
      .map(
        (sc) =>
          `[Chapter ${sc.index}] ${videoLang === 'bn' ? sc.titleBn : sc.titleEn}\nStep: ${
            videoLang === 'bn' ? sc.stepBn : sc.stepEn
          }\nNarration: ${videoLang === 'bn' ? sc.narrationBn : sc.narrationEn}`
      )
      .join('\n\n');
  }, [activeTutorial, videoLang]);

  const handleCopyScript = () => {
    void navigator.clipboard.writeText(scriptText);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 2000);
    onNotify(videoLang === 'bn' ? 'টিউটোরিয়াল স্ক্রিপ্ট কপি হয়েছে।' : 'Tutorial script copied.');
  };

  useEffect(() => {
    return () => {
      recordingCancelRef.current = true;
      stopAllAudio();
      if (exportedVideoUrl) URL.revokeObjectURL(exportedVideoUrl);
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close();
      }
    };
  }, [exportedVideoUrl, stopAllAudio]);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-6xl max-h-[95vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col overflow-hidden shadow-2xl">
        {/* Header with Topic Selector */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-950/60">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Film className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                {videoLang === 'bn'
                  ? 'MHITSOLUTION — বিস্তারিত টিউটোরিয়াল ভিডিও ও মাস্টারক্লাস'
                  : 'MHITSOLUTION — Detailed Tutorial Video Masterclasses'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {videoLang === 'bn' ? activeTutorial.titleBn : activeTutorial.titleEn}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Topic Selector Tabs */}
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200 dark:bg-slate-800">
              {DETAILED_TUTORIALS.map((tut) => {
                const isSel = tut.id === selectedTutorialId;
                return (
                  <button
                    key={tut.id}
                    type="button"
                    disabled={recordingVideo}
                    onClick={() => handleSelectTutorial(tut.id)}
                    className={`px-3 py-1 rounded text-xs font-semibold whitespace-nowrap transition-colors ${
                      isSel
                        ? 'bg-amber-500 text-slate-950 shadow-sm'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tut.id === 'security'
                      ? videoLang === 'bn'
                        ? '১. লগইন ও 2FA'
                        : '1. Login & 2FA'
                      : tut.id === 'smtp_imap'
                      ? videoLang === 'bn'
                        ? '২. SMTP ও IMAP'
                        : '2. SMTP & IMAP'
                      : videoLang === 'bn'
                      ? '৩. সেন্ডার ও হিসাব'
                      : '3. Sender & Business'}
                  </button>
                );
              })}
            </div>

            {/* Language Toggle */}
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200 dark:bg-slate-800">
              <button
                type="button"
                disabled={recordingVideo}
                onClick={() => setVideoLang('bn')}
                className={`px-2.5 py-1 rounded text-xs font-semibold ${
                  videoLang === 'bn'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100'
                    : 'text-slate-500'
                }`}
              >
                বাংলা
              </button>
              <button
                type="button"
                disabled={recordingVideo}
                onClick={() => setVideoLang('en')}
                className={`px-2.5 py-1 rounded text-xs font-semibold ${
                  videoLang === 'en'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100'
                    : 'text-slate-500'
                }`}
              >
                EN
              </button>
            </div>

            <button
              type="button"
              onClick={handleCopyScript}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              {copiedScript ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{videoLang === 'bn' ? 'স্ক্রিপ্ট কপি' : 'Copy Script'}</span>
            </button>

            {!recordingVideo ? (
              <button
                type="button"
                onClick={() => void handleExportTutorialVideo()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{videoLang === 'bn' ? 'এই ভিডিও ডাউনলোড (.webm)' : 'Download Video (.webm)'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  recordingCancelRef.current = true;
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white whitespace-nowrap font-mono tabular-nums"
              >
                <Video className="w-3.5 h-3.5 animate-pulse" />
                <span>Rendering {recordProgressPct}% (Cancel)</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Studio"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 bg-slate-950">
          {/* Left Stage & Controls (8 cols) */}
          <div className="lg:col-span-8 p-4 space-y-3 border-b lg:border-b-0 lg:border-r border-slate-800 flex flex-col justify-between">
            <div className="rounded-lg overflow-hidden border border-slate-800 bg-[#090E1A]">
              <canvas
                ref={canvasRef}
                width={1280}
                height={720}
                className="w-full aspect-video block"
              />
            </div>

            {/* Transport Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={recordingVideo}
                  onClick={() => handleSelectScene((sceneIdx - 1 + activeTutorial.scenes.length) % activeTutorial.scenes.length)}
                  className="p-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white disabled:opacity-40"
                  title="Previous Step"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={recordingVideo}
                  onClick={() => setPlaying((p) => !p)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 text-slate-950 font-semibold text-xs hover:bg-amber-400 disabled:opacity-40"
                >
                  {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{playing ? (videoLang === 'bn' ? 'বিরতি' : 'Pause') : (videoLang === 'bn' ? 'চালান' : 'Play')}</span>
                </button>
                <button
                  type="button"
                  disabled={recordingVideo}
                  onClick={() => handleSelectScene((sceneIdx + 1) % activeTutorial.scenes.length)}
                  className="p-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white disabled:opacity-40"
                  title="Next Step"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={recordingVideo}
                  onClick={() => {
                    handleSelectScene(0);
                    setPlaying(true);
                  }}
                  className="p-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white disabled:opacity-40"
                  title="Restart Tutorial"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setVoiceEnabled((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border ${
                    voiceEnabled
                      ? 'bg-slate-900 border-emerald-500/40 text-emerald-400'
                      : 'bg-slate-900 border-slate-800 text-slate-400'
                  }`}
                >
                  {voiceEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  <span>{voiceEnabled ? (videoLang === 'bn' ? 'ভয়েস চালু' : 'Voice On') : (videoLang === 'bn' ? 'মিউট' : 'Muted')}</span>
                </button>
              </div>

              <div className="flex items-center gap-3">
                <span className="text-xs font-mono tabular-nums text-slate-400">
                  Step {currentScene.index} / 04 · {Math.round(progressInScene * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onNavigate(currentScene.targetTab);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium whitespace-nowrap"
                >
                  <span>{videoLang === 'bn' ? 'এই মডিউলে যান' : 'Open Module'}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Right: Steps List (4 cols) */}
          <div className="lg:col-span-4 p-4 space-y-2.5 overflow-y-auto max-h-[560px] bg-slate-900/60">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 pb-1">
              {videoLang === 'bn' ? 'টিউটোরিয়াল ধাপসমূহ (ক্লিক করুন)' : 'Tutorial Steps (Click to jump)'}
            </div>
            <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg overflow-hidden bg-slate-900">
              {activeTutorial.scenes.map((sc, idx) => {
                const active = idx === sceneIdx;
                return (
                  <button
                    key={sc.index}
                    type="button"
                    disabled={recordingVideo}
                    onClick={() => handleSelectScene(idx)}
                    className={`w-full text-left px-3.5 py-3 transition-colors flex items-start justify-between gap-2.5 ${
                      active
                        ? 'bg-amber-500/15 text-slate-100 font-semibold'
                        : 'hover:bg-slate-800/60 text-slate-300'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span
                          className="font-mono tabular-nums font-bold"
                          style={{ color: active ? activeTutorial.accentHex : undefined }}
                        >
                          Step {sc.index}:
                        </span>
                        <span className="truncate">
                          {videoLang === 'bn' ? sc.titleBn : sc.titleEn}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 truncate mt-1 pl-6">
                        {videoLang === 'bn' ? sc.stepBn : sc.stepEn}
                      </p>
                    </div>
                    <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0 pt-0.5">
                      {sc.durationSec}s
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// Canvas drawing helpers
function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
  stroke?: string
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function roundRectTop(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, [r, r, 0, 0]);
  ctx.fill();
}

function drawDetailedMockup(
  ctx: CanvasRenderingContext2D,
  scene: DetailedTutorial['scenes'][0],
  x: number,
  y: number,
  w: number,
  h: number,
  tNorm: number,
  acc: string
) {
  const stepProg = Math.min(1, tNorm * 1.15);

  if (scene.visualType === 'security_hub') {
    // Top Account card
    roundRect(ctx, x, y, w, 84, 10, '#111C33', '#1E293B');
    ctx.fillStyle = '#38BDF8';
    ctx.font = 'bold 12px "JetBrains Mono", monospace';
    ctx.fillText('ACTIVE ACCOUNT: master.admin@gmail.com', x + 18, y + 28);
    ctx.fillStyle = '#10B981';
    ctx.font = 'bold 13px "JetBrains Mono", monospace';
    ctx.fillText('STATUS: GOOD (2FA OK · APP PASSWORD VERIFIED)', x + 18, y + 56);

    // Live TOTP gauge
    const cx = x + 110;
    const cy = y + 210;
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(cx, cy, 54, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#8B5CF6';
    ctx.beginPath();
    ctx.arc(cx, cy, 54, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - tNorm));
    ctx.stroke();

    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 24px "JetBrains Mono", monospace';
    ctx.fillText('941 283', cx - 50, cy + 8);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillText('30s TOTP', cx - 26, cy + 32);

    // 1-Click Action buttons on right
    const bx = x + 230;
    const buttons = [
      '1. Open Google 2-Step Verification',
      '2. Generate App Password (16-char)',
      '3. Password Checkup & Alerts',
      '4. Auto-Detect Status On Return',
    ];
    buttons.forEach((bt, bi) => {
      const by = y + 104 + bi * 62;
      const isHighlighted = stepProg > bi * 0.22 && stepProg <= (bi + 1) * 0.25 + 0.1;
      roundRect(ctx, bx, by, w - 246, 52, 8, isHighlighted ? '#8B5CF6' : '#111C33', '#1E293B');
      ctx.fillStyle = isHighlighted ? '#090E1A' : '#F8FAFC';
      ctx.font = 'bold 13px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(bt, bx + 16, by + 31);
    });
    return;
  }

  if (scene.visualType === 'smtp_checker') {
    roundRect(ctx, x, y, w, 64, 8, '#111C33', '#1E293B');
    ctx.fillStyle = '#10B981';
    ctx.font = 'bold 12px "JetBrains Mono", monospace';
    ctx.fillText('SMTP WORKERS: 12 PARALLEL · PORT 587 STARTTLS', x + 16, y + 26);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 18px "JetBrains Mono", monospace';
    ctx.fillText(`Checked ${Math.floor(stepProg * 1250)} / 1,250 SMTP Accounts`, x + 16, y + 50);

    const rows = [
      ['VALID', 'smtp.gmail.com', 'noman@gmail.com', 'Test Mail Sent'],
      ['VALID', 'smtp.office365.com', 'sales@outlook.com', 'Auth OK (Dry-Run)'],
      ['FAIL', 'mail.domain.net', 'user@domain.net', '535 Authentication Failed'],
      ['VALID', 'smtp.zoho.com', 'team@brand.com', 'Test Mail Sent'],
    ];
    rows.forEach((r, ri) => {
      const ry = y + 84 + ri * 64;
      roundRect(ctx, x, ry, w, 52, 8, '#0B1221', '#1E293B');
      ctx.fillStyle = r[0] === 'VALID' ? '#10B981' : '#EF4444';
      ctx.font = 'bold 12px "JetBrains Mono", monospace';
      ctx.fillText(r[0], x + 16, ry + 32);
      ctx.fillStyle = '#CBD5E1';
      ctx.fillText(r[1], x + 90, ry + 32);
      ctx.fillStyle = '#F8FAFC';
      ctx.fillText(r[2], x + 280, ry + 32);
      ctx.fillStyle = '#94A3B8';
      ctx.fillText(r[3], x + 460, ry + 32);
    });
    return;
  }

  if (scene.visualType === 'imap_vault') {
    const ext = Math.floor(stepProg * 14250);
    roundRect(ctx, x, y, w, 68, 8, '#111C33', '#1E293B');
    ctx.fillStyle = '#38BDF8';
    ctx.font = 'bold 12px "JetBrains Mono", monospace';
    ctx.fillText('TLS 993 INBOX + SENT EXTRACTOR', x + 16, y + 26);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 20px "JetBrains Mono", monospace';
    ctx.fillText(`${ext.toLocaleString()} Contacts Saved in ALL DATA Vault`, x + 16, y + 52);

    const leads = [
      ['#01', 'ceo@nordictech.se', 'Henrik Lindqvist', 'nordictech.se'],
      ['#02', 'info@dhakasoft.com', 'Anisur Rahman', 'dhakasoft.com'],
      ['#03', 'billing@cloudweb.uk', 'Sarah Jenkins', 'cloudweb.uk'],
      ['#04', 'contact@creativebd.org', 'Tanvir Ahmed', 'creativebd.org'],
    ];
    leads.forEach((l, li) => {
      const ly = y + 88 + li * 70;
      roundRect(ctx, x, ly, w, 56, 8, '#0B1221', '#1E293B');
      ctx.fillStyle = '#64748B';
      ctx.font = '12px "JetBrains Mono", monospace';
      ctx.fillText(l[0], x + 16, ly + 34);
      ctx.fillStyle = '#38BDF8';
      ctx.font = 'bold 13px "JetBrains Mono", monospace';
      ctx.fillText(l[1], x + 64, ly + 34);
      ctx.fillStyle = '#F8FAFC';
      ctx.font = '13px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(l[2], x + 310, ly + 34);
      ctx.fillStyle = '#94A3B8';
      ctx.fillText(`@${l[3]}`, x + 480, ly + 34);
    });
    return;
  }

  if (scene.visualType === 'sender_campaign') {
    roundRect(ctx, x, y, w, h, 10, '#0B1221', '#1E293B');
    ctx.fillStyle = '#EC4899';
    ctx.font = 'bold 13px "JetBrains Mono", monospace';
    ctx.fillText('ADVANCE SMTP BULK CAMPAIGN STREAMER', x + 18, y + 32);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 28px "JetBrains Mono", monospace';
    ctx.fillText(`${Math.floor(stepProg * 3420)} / 5,000 Sent`, x + 18, y + 82);

    roundRect(ctx, x + 18, y + 104, w - 36, 16, 8, '#1E293B');
    roundRect(ctx, x + 18, y + 104, (w - 36) * stepProg, 16, 8, '#EC4899');

    const logs = [
      'Sending to lead_01@gmail.com via smtp.gmail.com (OK)',
      'Sending to client_02@outlook.com via smtp.office365.com (OK)',
      'Throttled rate limiter active: 15 req/sec',
    ];
    logs.forEach((lg, lgi) => {
      ctx.fillStyle = '#94A3B8';
      ctx.font = '12px "JetBrains Mono", monospace';
      ctx.fillText(`> ${lg}`, x + 18, y + 152 + lgi * 30);
    });
    return;
  }

  // business_hisab
  roundRect(ctx, x, y, w, h, 10, '#0B1221', '#1E293B');
  ctx.fillStyle = '#F59E0B';
  ctx.font = 'bold 13px "JetBrains Mono", monospace';
  ctx.fillText('BUSINESS HISAB & CLIENT LEDGER', x + 18, y + 32);

  const hisabRows = [
    ['Karim Trade', '5 @ 100 BDT', '500 BDT', 'PAID'],
    ['Noman Agency', '12 @ 100 BDT', '1,200 BDT', 'DUE 400'],
    ['Digital BD', '20 @ 100 BDT', '2,000 BDT', 'PAID'],
  ];
  hisabRows.forEach((hr, hri) => {
    const hy = y + 72 + hri * 84;
    roundRect(ctx, x + 18, hy, w - 36, 68, 8, '#111C33', '#1E293B');
    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 15px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(hr[0], x + 34, hy + 28);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '12px "JetBrains Mono", monospace';
    ctx.fillText(hr[1], x + 34, hy + 50);
    ctx.fillStyle = '#38BDF8';
    ctx.fillText(hr[2], x + 320, hy + 38);
    ctx.fillStyle = hr[3] === 'PAID' ? '#10B981' : '#F59E0B';
    ctx.fillText(hr[3], x + w - 120, hy + 38);
  });
}
