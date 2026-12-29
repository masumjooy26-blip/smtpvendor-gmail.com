import { useCallback, useEffect, useRef, useState } from 'react';
import { Lang, NavSection } from '../types';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
}

interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export type BasicVoiceTask =
  | { type: 'navigate'; tab: NavSection }
  | { type: 'refresh' }
  | { type: 'scan_duplicates' }
  | { type: 'probe_smtp' }
  | { type: 'backup_csvs' }
  | { type: 'system_report' }
  | { type: 'approve_latest' }
  | { type: 'reject_latest' }
  | { type: 'set_theme'; dark: boolean }
  | { type: 'set_lang'; lang: Lang }
  | { type: 'stop_listening' }
  | { type: 'ai_command'; cleanedText: string };

export function parseHandsFreeCommand(rawText: string): BasicVoiceTask {
  let text = rawText.trim();
  // Strip optional wake word prefix ("mIT ...", "ELIS ...", "Hey Jarvis ...", "Jarvis ...")
  text = text.replace(/^(hey\s+)?(mit|elis|jarvis|এমআইটি|এলিস|জারভিস)[,\s:]*/i, '').trim();
  const lower = text.toLowerCase();

  if (!text) {
    return { type: 'ai_command', cleanedText: rawText.trim() };
  }

  if (
    /^(stop listening|stop voice|mute|go to sleep|থামো|ভয়েস বন্ধ|মাইক বন্ধ)/i.test(lower)
  ) {
    return { type: 'stop_listening' };
  }

  if (/(dark mode|ডার্ক মোড|enable dark)/i.test(lower)) {
    return { type: 'set_theme', dark: true };
  }
  if (/(light mode|লাইট মোড|enable light)/i.test(lower)) {
    return { type: 'set_theme', dark: false };
  }

  if (/(switch to english|english mode|ইংরেজি)/i.test(lower)) {
    return { type: 'set_lang', lang: 'en' };
  }
  if (/(switch to bengali|bangla mode|বাংলায়|বাংলা মোড)/i.test(lower)) {
    return { type: 'set_lang', lang: 'bn' };
  }

  const isShortNavCommand = text.split(/\s+/).length <= 5;
  if (isShortNavCommand) {
    if (/(open|show|go to|খোলো|দেখাও).*(account|gmail|excel|অ্যাকাউন্ট|জিমেইল|এক্সেল)/i.test(lower) || /^(accounts|gmail hub|এক্সেল হাব)$/i.test(lower)) {
      return { type: 'navigate', tab: 'accounts' };
    }
    if (/(open|show|go to|খোলো|দেখাও).*(business|hisab|ব্যবসা|হিসাব|বিক্রি|বাকি)/i.test(lower) || /^(business|hisab|হিসাব|ব্যবসা)$/i.test(lower)) {
      return { type: 'navigate', tab: 'business' };
    }
    if (/(open|show|go to|খোলো|দেখাও).*(sender|campaign|সেন্ডার|মার্কেটিং)/i.test(lower) || /^(sender|bulk sender)$/i.test(lower)) {
      return { type: 'navigate', tab: 'sender' };
    }
    if (/(open|show|go to|খোলো|দেখাও).*(worker|ওয়ার্কার)/i.test(lower) || /^(workers|ওয়ার্কার)$/i.test(lower)) {
      return { type: 'navigate', tab: 'workers' };
    }
    if (/(open|show|go to|খোলো|দেখাও).*(mesh|lan|mobile share|মোবাইল শেয়ার)/i.test(lower) || /^(mesh|mobile share)$/i.test(lower)) {
      return { type: 'navigate', tab: 'mesh' };
    }
    if (/(open|show|go to|খোলো|দেখাও).*(file|optimizer|ফাইল)/i.test(lower) || /^(files|file manager)$/i.test(lower)) {
      return { type: 'navigate', tab: 'files' };
    }
    if (/(open|show|go to|খোলো|দেখাও).*(smtp|mail|মেইল)/i.test(lower) || /^(smtp|gmail smtp)$/i.test(lower)) {
      return { type: 'navigate', tab: 'smtp' };
    }
    if (/(open|show|go to|খোলো|দেখাও).*(desktop|task manager|process|pc|ডেস্কটপ)/i.test(lower)) {
      return { type: 'navigate', tab: 'desktop' };
    }
    if (/(open|show|go to|খোলো|দেখাও).*(report|security|approval|রিপোর্ট|অনুমোদন)/i.test(lower)) {
      return { type: 'navigate', tab: 'reports' };
    }
  }

  if (/^(refresh|reload|রিফ্রেশ)$/i.test(lower) || /(refresh dashboard|রিফ্রেশ করো)/i.test(lower)) {
    return { type: 'refresh' };
  }

  if (/^(scan duplicate|find duplicate|check duplicate|ডুপ্লিকেট স্ক্যান|ডুপ্লিকেট ফাইল)$/i.test(lower)) {
    return { type: 'scan_duplicates' };
  }

  if (/^(probe smtp|test smtp|check smtp|smtp check|এসএমটিপি পরীক্ষা|পোর্ট চেক)$/i.test(lower)) {
    return { type: 'probe_smtp' };
  }

  if (/^(backup csv|backup files|take backup|ব্যাকআপ নাও|ব্যাকআপ করো)$/i.test(lower)) {
    return { type: 'backup_csvs' };
  }

  if (/^(generate system report|system health report|সিস্টেম রিপোর্ট)$/i.test(lower)) {
    return { type: 'system_report' };
  }

  if (/^(approve|approve action|confirm action|অনুমোদন দাও|অনুমোদন করো)$/i.test(lower)) {
    return { type: 'approve_latest' };
  }
  if (/^(reject|cancel action|বাতিল করো)$/i.test(lower)) {
    return { type: 'reject_latest' };
  }

  return { type: 'ai_command', cleanedText: text };
}

interface UseWebSpeechOptions {
  recognitionLang: 'bn-BD' | 'en-US';
  onFinalTranscript: (transcript: string) => void;
  onError?: (errCode: string) => void;
}

export function useWebSpeech({
  recognitionLang,
  onFinalTranscript,
  onError,
}: UseWebSpeechOptions) {
  const supported = getSpeechRecognitionCtor() !== null;
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  const [isListening, setIsListening] = useState(false);
  const [continuousMode, setContinuousMode] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const continuousRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const onFinalRef = useRef(onFinalTranscript);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onFinalRef.current = onFinalTranscript;
  }, [onFinalTranscript]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  const stopListening = useCallback(() => {
    continuousRef.current = false;
    setContinuousMode(false);
    setIsListening(false);
    setInterimTranscript('');
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      recognitionRef.current = null;
    }
  }, []);

  const startSession = useCallback(
    (continuous: boolean) => {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) return false;

      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.abort();
        } catch {
          // Ignore abort errors
        }
      }

      const rec = new Ctor();
      rec.continuous = continuous;
      rec.interimResults = true;
      rec.lang = recognitionLang;

      rec.onresult = (event: SpeechRecognitionEventLike) => {
        if (isSpeakingRef.current) return;
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res[0]?.transcript || '';
          if (res.isFinal) {
            setInterimTranscript('');
            if (text.trim()) {
              onFinalRef.current(text.trim());
            }
          } else {
            interim += text;
          }
        }
        setInterimTranscript(interim.trim());
      };

      rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (event.error === 'no-speech' && continuousRef.current) {
          return;
        }
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          continuousRef.current = false;
          setContinuousMode(false);
          setIsListening(false);
        }
        onErrorRef.current?.(event.error);
      };

      rec.onend = () => {
        setInterimTranscript('');
        if (continuousRef.current && !isSpeakingRef.current) {
          // Auto-restart continuous hands-free loop
          setTimeout(() => {
            if (continuousRef.current) {
              try {
                rec.start();
              } catch {
                setIsListening(false);
              }
            }
          }, 250);
        } else if (!isSpeakingRef.current) {
          setIsListening(false);
        }
      };

      recognitionRef.current = rec;
      continuousRef.current = continuous;
      setContinuousMode(continuous);
      setIsListening(true);

      try {
        rec.start();
        return true;
      } catch {
        setIsListening(false);
        return false;
      }
    },
    [recognitionLang]
  );

  // Restart if recognition language changes while active
  useEffect(() => {
    if (isListening) {
      startSession(continuousRef.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recognitionLang]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.abort();
        } catch {
          // Ignore cleanup errors
        }
      }
      if (ttsSupported) {
        window.speechSynthesis.cancel();
      }
    };
  }, [ttsSupported]);

  const speakWithBrowser = useCallback(
    (text: string, langCode: 'bn-BD' | 'en-US'): Promise<void> => {
      return new Promise((resolve) => {
        if (!ttsSupported || !text.trim()) {
          resolve();
          return;
        }
        window.speechSynthesis.cancel();

        // Pause recognition during spoken output to prevent self-triggering
        const wasContinuous = continuousRef.current;
        if (recognitionRef.current && isListening) {
          isSpeakingRef.current = true;
          try {
            recognitionRef.current.stop();
          } catch {
            // Ignore
          }
        }

        const utterance = new SpeechSynthesisUtterance(text.slice(0, 450));
        utterance.lang = langCode;
        utterance.rate = 1.02;

        const finish = () => {
          isSpeakingRef.current = false;
          if (wasContinuous && continuousRef.current) {
            startSession(true);
          }
          resolve();
        };

        utterance.onend = finish;
        utterance.onerror = finish;
        window.speechSynthesis.speak(utterance);
      });
    },
    [isListening, startSession, ttsSupported]
  );

  return {
    supported,
    ttsSupported,
    isListening,
    continuousMode,
    interimTranscript,
    startListening: startSession,
    stopListening,
    speakWithBrowser,
  };
}
