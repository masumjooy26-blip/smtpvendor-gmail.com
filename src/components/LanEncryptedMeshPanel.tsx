import {
  Camera,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  Laptop,
  Lock,
  MonitorDown,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import QRCode from 'qrcode';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { formatBytes } from '../i18n';
import { Lang } from '../types';
import {
  bytesToBase64,
  decryptBytesAesGcm,
  decryptJsonAesGcm,
  decryptUtf8AesGcm,
  deriveRoomAesKey,
  encryptBytesAesGcm,
  encryptJsonAesGcm,
  encryptUtf8AesGcm,
  generateRandomRoomId,
  generateRandomRoomSecret,
} from '../utils/e2ee';
import { authFetch } from '../utils/authFetch';

interface Props {
  lang: Lang;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

interface PeerMeta {
  peerId: string;
  deviceName: string;
  deviceType: 'mobile' | 'desktop';
  joinedAt: string;
}

interface EncryptedRelayEnvelope {
  id: string;
  roomId: string;
  senderId: string;
  senderName: string;
  deviceType: 'mobile' | 'desktop';
  kind: 'text' | 'image' | 'video';
  timestamp: string;
  ivBase64: string;
  ciphertextBase64: string;
  metaIvBase64: string;
  metaCiphertextBase64: string;
  approxBytes: number;
}

interface DecryptedFeedItem {
  id: string;
  senderId: string;
  senderName: string;
  deviceType: 'mobile' | 'desktop';
  kind: 'text' | 'image' | 'video';
  timestamp: string;
  decryptedOk: boolean;
  text?: string;
  fileName?: string;
  mimeType?: string;
  fileSize?: number;
  mediaUrl?: string;
}

interface LanInterfaceInfo {
  name: string;
  address: string;
  url: string;
}

const MAX_MEDIA_BYTES = 25 * 1024 * 1024; // 25 MB client cap for fast Wi-Fi WebSocket transfer

function detectMobileUa(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

function getOrCreatePeerId(): string {
  const key = 'elis_lan_peer_id';
  const existing = sessionStorage.getItem(key);
  if (existing) return existing;
  const created = `peer_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  sessionStorage.setItem(key, created);
  return created;
}

function parseInitialRoomAndSecret(): { roomId: string; secret: string; viaUrl: boolean } {
  if (typeof window === 'undefined') {
    return { roomId: 'ELIS-MAIN', secret: generateRandomRoomSecret(), viaUrl: false };
  }
  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get('room')?.trim().toUpperCase();
  const hash = window.location.hash || '';
  const hashMatch = hash.match(/k=([^&]+)/);
  const urlSecret = hashMatch ? decodeURIComponent(hashMatch[1]) : '';

  if (urlRoom && urlSecret) {
    return { roomId: urlRoom, secret: urlSecret, viaUrl: true };
  }

  const savedRoom = localStorage.getItem('elis_lan_room_id');
  const savedSecret = localStorage.getItem('elis_lan_room_secret');
  if (savedRoom && savedSecret) {
    return { roomId: savedRoom, secret: savedSecret, viaUrl: false };
  }

  const freshRoom = generateRandomRoomId();
  const freshSecret = generateRandomRoomSecret();
  localStorage.setItem('elis_lan_room_id', freshRoom);
  localStorage.setItem('elis_lan_room_secret', freshSecret);
  return { roomId: freshRoom, secret: freshSecret, viaUrl: false };
}

export const LanEncryptedMeshPanel: React.FC<Props> = ({ lang, onNotify }) => {
  const isMobileDevice = useMemo(() => detectMobileUa(), []);
  const peerId = useMemo(() => getOrCreatePeerId(), []);
  const initial = useMemo(() => parseInitialRoomAndSecret(), []);

  const [deviceName, setDeviceName] = useState<string>(() => {
    const saved = localStorage.getItem('elis_lan_device_name');
    if (saved) return saved;
    return isMobileDevice ? 'Mobile mIT' : 'Desktop mIT';
  });
  const [roomId, setRoomId] = useState<string>(initial.roomId);
  const [roomSecret, setRoomSecret] = useState<string>(initial.secret);
  const [showSecret, setShowSecret] = useState(false);

  // Derived AES-256-GCM key & verification fingerprint
  const keyMaterial = useMemo(() => {
    if (!roomSecret.trim()) return null;
    return deriveRoomAesKey(roomId, roomSecret);
  }, [roomId, roomSecret]);

  // Network & QR state
  const [lanInterfaces, setLanInterfaces] = useState<LanInterfaceInfo[]>([]);
  const [selectedOrigin, setSelectedOrigin] = useState<string>(
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000'
  );
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState(false);

  // WebSocket & Real-time Feed state
  const [wsStatus, setWsStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [peers, setPeers] = useState<PeerMeta[]>([]);
  const [rawEnvelopes, setRawEnvelopes] = useState<EncryptedRelayEnvelope[]>([]);
  const [textDraft, setTextDraft] = useState('');
  const [sendingMedia, setSendingMedia] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; name: string } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlCacheRef = useRef<Map<string, string>>(new Map());

  const { isInstallable, isInstalled, install } = usePWAInstall();

  // Save preferences cleanly
  useEffect(() => {
    localStorage.setItem('elis_lan_device_name', deviceName);
  }, [deviceName]);

  useEffect(() => {
    if (roomId && roomSecret) {
      localStorage.setItem('elis_lan_room_id', roomId);
      localStorage.setItem('elis_lan_room_secret', roomSecret);
    }
  }, [roomId, roomSecret]);

  // Fetch LAN IPv4 addresses for same-Wi-Fi mobile pairing
  useEffect(() => {
    authFetch('/api/lan/info')
      .then((r) => r.json())
      .then((data) => {
        const ifaces: LanInterfaceInfo[] = data?.network?.interfaces || [];
        setLanInterfaces(ifaces);
        if (
          typeof window !== 'undefined' &&
          (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
          ifaces.length > 0
        ) {
          setSelectedOrigin(ifaces[0].url);
        }
      })
      .catch(() => {});
  }, []);

  const pairUrl = useMemo(() => {
    const cleanOrigin = selectedOrigin.replace(/\/+$/, '');
    return `${cleanOrigin}/?tab=mesh&room=${encodeURIComponent(
      roomId.trim().toUpperCase() || 'ELIS-MAIN'
    )}#k=${encodeURIComponent(roomSecret)}`;
  }, [selectedOrigin, roomId, roomSecret]);

  // Generate QR code entirely client-side so #k= encryption key never leaves the device
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(pairUrl, {
      width: 220,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [pairUrl]);

  // Cleanup cached Blob ObjectURLs on unmount
  useEffect(() => {
    const cache = objectUrlCacheRef.current;
    return () => {
      for (const url of cache.values()) {
        URL.revokeObjectURL(url);
      }
      cache.clear();
    };
  }, []);

  // Connect & maintain WebSocket room session
  useEffect(() => {
    let unmounted = false;

    function connect() {
      if (unmounted) return;
      setWsStatus('connecting');
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(`${proto}//${window.location.host}/ws/lan-mesh`);
      wsRef.current = socket;

      socket.onopen = () => {
        if (unmounted) return;
        setWsStatus('connected');
        socket.send(
          JSON.stringify({
            type: 'join',
            roomId: roomId.trim().toUpperCase() || 'ELIS-MAIN',
            peerId,
            deviceName: deviceName.trim() || 'mIT Device',
            deviceType: isMobileDevice ? 'mobile' : 'desktop',
          })
        );
      };

      socket.onmessage = (evt) => {
        if (unmounted) return;
        try {
          const data = JSON.parse(String(evt.data || '{}')) as Record<string, unknown>;
          if (data.type === 'room:sync') {
            setPeers(Array.isArray(data.peers) ? (data.peers as PeerMeta[]) : []);
            const synced = Array.isArray(data.messages)
              ? (data.messages as EncryptedRelayEnvelope[])
              : [];
            setRawEnvelopes(synced);
          } else if (data.type === 'presence:update') {
            setPeers(Array.isArray(data.peers) ? (data.peers as PeerMeta[]) : []);
          } else if (data.type === 'envelope:new' && data.envelope) {
            const env = data.envelope as EncryptedRelayEnvelope;
            setRawEnvelopes((prev) => {
              if (prev.some((m) => m.id === env.id)) return prev;
              return [...prev, env];
            });
          } else if (data.type === 'room:cleared') {
            for (const url of objectUrlCacheRef.current.values()) {
              URL.revokeObjectURL(url);
            }
            objectUrlCacheRef.current.clear();
            setRawEnvelopes([]);
          }
        } catch {
          // Ignore invalid frame
        }
      };

      socket.onclose = () => {
        if (unmounted) return;
        setWsStatus('disconnected');
        reconnectTimerRef.current = setTimeout(connect, 2000);
      };

      socket.onerror = () => {
        socket.close();
      };
    }

    connect();

    return () => {
      unmounted = true;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, [roomId, peerId, deviceName, isMobileDevice]);

  // Decrypt incoming encrypted envelopes locally with the current AES-256-GCM key
  const decryptedFeed = useMemo<DecryptedFeedItem[]>(() => {
    if (!keyMaterial) return [];
    const { rawKey } = keyMaterial;

    return rawEnvelopes.map((env) => {
      try {
        const meta = decryptJsonAesGcm<{
          fileName?: string;
          mimeType?: string;
          fileSize?: number;
          caption?: string;
        }>(rawKey, env.metaIvBase64, env.metaCiphertextBase64);

        if (env.kind === 'text') {
          const text = decryptUtf8AesGcm(rawKey, env.ivBase64, env.ciphertextBase64);
          return {
            id: env.id,
            senderId: env.senderId,
            senderName: env.senderName,
            deviceType: env.deviceType,
            kind: 'text',
            timestamp: env.timestamp,
            decryptedOk: true,
            text,
          };
        }

        const cacheKey = `${env.id}:${keyMaterial.fingerprint}`;
        let mediaUrl = objectUrlCacheRef.current.get(cacheKey);
        if (!mediaUrl) {
          const bytes = decryptBytesAesGcm(rawKey, env.ivBase64, env.ciphertextBase64);
          const safeBytes = new Uint8Array(bytes);
          const blob = new Blob([safeBytes], {
            type: meta.mimeType || (env.kind === 'video' ? 'video/mp4' : 'image/jpeg'),
          });
          mediaUrl = URL.createObjectURL(blob);
          objectUrlCacheRef.current.set(cacheKey, mediaUrl);
        }

        return {
          id: env.id,
          senderId: env.senderId,
          senderName: env.senderName,
          deviceType: env.deviceType,
          kind: env.kind,
          timestamp: env.timestamp,
          decryptedOk: true,
          text: meta.caption,
          fileName: meta.fileName || (env.kind === 'video' ? 'shared_video.mp4' : 'shared_photo.jpg'),
          mimeType: meta.mimeType,
          fileSize: meta.fileSize,
          mediaUrl,
        };
      } catch {
        return {
          id: env.id,
          senderId: env.senderId,
          senderName: env.senderName,
          deviceType: env.deviceType,
          kind: env.kind,
          timestamp: env.timestamp,
          decryptedOk: false,
        };
      }
    });
  }, [rawEnvelopes, keyMaterial]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [decryptedFeed.length]);

  function handleSendText(e: React.FormEvent) {
    e.preventDefault();
    const cleanText = textDraft.trim();
    if (!cleanText) return;
    if (!keyMaterial) {
      onNotify(
        lang === 'bn' ? 'এনক্রিপশন পাসফ্রেজ খালি রাখা যাবে না।' : 'Encryption key cannot be empty.',
        'error'
      );
      return;
    }
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      onNotify(lang === 'bn' ? 'WebSocket সংযোগ বিচ্ছিন্ন আছে।' : 'WebSocket not connected yet.', 'error');
      return;
    }

    const encMeta = encryptJsonAesGcm(keyMaterial.rawKey, { kind: 'text' });
    const encBody = encryptUtf8AesGcm(keyMaterial.rawKey, cleanText);

    const envelope: EncryptedRelayEnvelope = {
      id: `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      roomId: roomId.trim().toUpperCase() || 'ELIS-MAIN',
      senderId: peerId,
      senderName: deviceName.trim() || 'mIT Device',
      deviceType: isMobileDevice ? 'mobile' : 'desktop',
      kind: 'text',
      timestamp: new Date().toISOString(),
      ivBase64: encBody.ivBase64,
      ciphertextBase64: encBody.ciphertextBase64,
      metaIvBase64: encMeta.ivBase64,
      metaCiphertextBase64: encMeta.ciphertextBase64,
      approxBytes: encBody.ciphertextBase64.length,
    };

    wsRef.current.send(JSON.stringify({ type: 'envelope:send', envelope }));
    setTextDraft('');
  }

  async function handleSendMediaFiles(files: FileList | null, forcedKind?: 'image' | 'video') {
    if (!files || files.length === 0) return;
    if (!keyMaterial) {
      onNotify(lang === 'bn' ? 'প্রথমে এনক্রিপশন পাসফ্রেজ দিন।' : 'Set encryption secret first.', 'error');
      return;
    }
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      onNotify(lang === 'bn' ? 'WebSocket সংযোগ এখনো প্রস্তুত নয়।' : 'WebSocket not connected.', 'error');
      return;
    }

    setSendingMedia(true);
    try {
      for (const file of Array.from(files)) {
        if (file.size > MAX_MEDIA_BYTES) {
          onNotify(
            lang === 'bn'
              ? `${file.name} (${formatBytes(file.size)}) খুব বড় — সর্বাধিক 25 MB ভিডিও/ছবি পাঠানো যাবে।`
              : `${file.name} exceeds 25 MB LAN transfer limit.`,
            'error'
          );
          continue;
        }

        const kind: 'image' | 'video' =
          forcedKind || (file.type.startsWith('video/') ? 'video' : 'image');
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);

        const encMeta = encryptJsonAesGcm(keyMaterial.rawKey, {
          fileName: file.name,
          mimeType: file.type || (kind === 'video' ? 'video/mp4' : 'image/jpeg'),
          fileSize: file.size,
          caption: textDraft.trim() || undefined,
        });
        const encBody = encryptBytesAesGcm(keyMaterial.rawKey, bytes);

        const envelope: EncryptedRelayEnvelope = {
          id: `med_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          roomId: roomId.trim().toUpperCase() || 'ELIS-MAIN',
          senderId: peerId,
          senderName: deviceName.trim() || 'mIT Device',
          deviceType: isMobileDevice ? 'mobile' : 'desktop',
          kind,
          timestamp: new Date().toISOString(),
          ivBase64: encBody.ivBase64,
          ciphertextBase64: encBody.ciphertextBase64,
          metaIvBase64: encMeta.ivBase64,
          metaCiphertextBase64: encMeta.ciphertextBase64,
          approxBytes: encBody.ciphertextBase64.length,
        };

        wsRef.current.send(JSON.stringify({ type: 'envelope:send', envelope }));
        setTextDraft('');
      }
      onNotify(
        lang === 'bn'
          ? 'এনক্রিপ্টেড ছবি/ভিডিও নেটওয়ার্কে পাঠানো হয়েছে।'
          : 'Encrypted media sent across network.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to encrypt media', 'error');
    } finally {
      setSendingMedia(false);
    }
  }

  function handleCreateFreshRoom() {
    const nextRoom = generateRandomRoomId();
    const nextSecret = generateRandomRoomSecret();
    setRoomId(nextRoom);
    setRoomSecret(nextSecret);
    onNotify(
      lang === 'bn'
        ? `নতুন এনক্রিপ্টেড রুম তৈরি হয়েছে: ${nextRoom}`
        : `Created new E2EE room: ${nextRoom}`
    );
  }

  function handleCopyPairLink() {
    void navigator.clipboard?.writeText(pairUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
    onNotify(
      lang === 'bn'
        ? 'পেয়ারিং লিংক কপি হয়েছে (রুম কী সহ)।'
        : 'Encrypted pairing URL copied.'
    );
  }

  function handleClearRoom() {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'room:clear' }));
    }
    setRawEnvelopes([]);
    onNotify(lang === 'bn' ? 'রুমের মেসেজ ও মিডিয়া বাফার মুছে ফেলা হয়েছে।' : 'Room relay cleared.');
  }

  // Keep unused import check happy if bytesToBase64 is utility
  void bytesToBase64;

  return (
    <div className="space-y-6">
      {/* Main 2-Column Responsive Mesh Layout */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Pairing, QR Code, Mobile PWA & Peer Presence */}
        <div className="lg:col-span-4 space-y-4">
          {/* Room & E2E Encryption Card */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {lang === 'bn'
                    ? 'mIT-টু-mIT এনক্রিপ্টেড শেয়ার'
                    : 'mIT-to-mIT Encrypted Mesh'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {lang === 'bn'
                    ? 'একই Wi-Fi বা নেটওয়ার্কে মোবাইল ও PC-র মধ্যে E2E এনক্রিপ্টেড চ্যাট, ছবি ও ভিডিও'
                    : 'End-to-end AES-256-GCM encrypted chat, photos & videos across mobile & PC'}
                </p>
              </div>
              <Lock className="w-5 h-5 text-amber-500 shrink-0" />
            </div>

            {/* Connection & Fingerprint Summary */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
              <div className="flex items-center gap-1.5 font-medium">
                {wsStatus === 'connected' ? (
                  <Wifi className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <WifiOff className="w-3.5 h-3.5 text-amber-500" />
                )}
                <span
                  className={
                    wsStatus === 'connected'
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-amber-700 dark:text-amber-300'
                  }
                >
                  {wsStatus === 'connected'
                    ? lang === 'bn'
                      ? 'WebSocket সংযুক্ত'
                      : 'Relay Connected'
                    : lang === 'bn'
                    ? 'সংযুক্ত হচ্ছে...'
                    : 'Reconnecting...'}
                </span>
              </div>
              <div className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                Key: {keyMaterial?.fingerprint || 'NONE'}
              </div>
            </div>

            {/* Device Name, Room ID, Secret Key */}
            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-500 dark:text-slate-400 mb-1">
                  {lang === 'bn' ? 'আপনার ডিভাইসের নাম' : 'This Device Name'}
                </label>
                <input
                  type="text"
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-500 dark:text-slate-400 mb-1">
                    {lang === 'bn' ? 'রুম আইডি' : 'Room ID'}
                  </label>
                  <input
                    type="text"
                    value={roomId}
                    onChange={(e) => setRoomId(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={handleCreateFreshRoom}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'নতুন রুম' : 'New Room'}</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-500 dark:text-slate-400 mb-1">
                  {lang === 'bn'
                    ? 'এনক্রিপশন কী / পাসফ্রেজ (সার্ভারে যায় না)'
                    : 'E2E Passphrase / Room Key (Zero-Knowledge)'}
                </label>
                <div className="relative">
                  <input
                    type={showSecret ? 'text' : 'password'}
                    value={roomSecret}
                    onChange={(e) => setRoomSecret(e.target.value)}
                    className="w-full pr-9 pl-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSecret((v) => !v)}
                    aria-label="Toggle encryption secret"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Mobile Camera / QR Pairing Card */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <QrCode className="w-4 h-4 text-amber-500" />
                <span>
                  {lang === 'bn' ? 'মোবাইল QR পেয়ারিং (একই নেটওয়ার্ক)' : 'Pair Mobile via QR'}
                </span>
              </div>
              {isInstallable && !isInstalled && (
                <button
                  type="button"
                  onClick={() => void install()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 whitespace-nowrap shrink-0"
                >
                  <MonitorDown className="w-3 h-3" />
                  <span>{lang === 'bn' ? 'মোবাইল অ্যাপ' : 'Install App'}</span>
                </button>
              )}
            </div>

            {lanInterfaces.length > 0 && (
              <div className="space-y-1">
                <label className="block text-[11px] text-slate-500 dark:text-slate-400">
                  {lang === 'bn' ? 'নেটওয়ার্ক হোস্ট নির্বাচন (LAN Wi-Fi IP)' : 'Network Endpoint'}
                </label>
                <select
                  value={selectedOrigin}
                  onChange={(e) => setSelectedOrigin(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                >
                  {lanInterfaces.map((iface) => (
                    <option key={iface.url} value={iface.url}>
                      {iface.url} ({iface.name})
                    </option>
                  ))}
                  {typeof window !== 'undefined' &&
                    !lanInterfaces.some((i) => i.url === window.location.origin) && (
                      <option value={window.location.origin}>
                        {window.location.origin} (Current Browser)
                      </option>
                    )}
                </select>
              </div>
            )}

            {qrDataUrl && (
              <div className="flex flex-col items-center gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <img
                  src={qrDataUrl}
                  alt="Scan on Mobile to Connect to mIT Encrypted Chat"
                  className="w-44 h-44 rounded-lg bg-white p-1.5"
                />
                <div className="w-full flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyPairLink}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-amber-500/50"
                  >
                    {copiedLink ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {copiedLink
                        ? lang === 'bn'
                          ? 'কপি হয়েছে'
                          : 'Copied'
                        : lang === 'bn'
                        ? 'পেয়ারিং লিংক কপি'
                        : 'Copy Pairing Link'}
                    </span>
                  </button>
                </div>
                <p className="text-[11px] text-center text-slate-500 dark:text-slate-400 leading-relaxed">
                  {lang === 'bn'
                    ? 'মোবাইল ক্যামেরা দিয়ে QR স্ক্যান করুন অথবা একই Wi-Fi-তে উপরের IP খুলুন। ব্রাউজারের Add to Home Screen দিয়ে মোবাইল অ্যাপ হিসেবে সেভ করা যাবে।'
                    : 'Scan with your mobile camera on the same Wi-Fi. Use Chrome/Safari "Add to Home Screen" to install mIT Mobile App.'}
                </p>
              </div>
            )}

            {/* Active Connected Devices in Room */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                <span>
                  {lang === 'bn' ? 'সংযুক্ত mIT ডিভাইসসমূহ' : 'Connected mIT Peers'}
                </span>
                <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400">
                  {peers.length}
                </span>
              </div>
              <div className="space-y-1.5">
                {peers.map((p) => (
                  <div
                    key={p.peerId}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    <span className="flex items-center gap-2 min-w-0 font-medium text-slate-800 dark:text-slate-200">
                      {p.deviceType === 'mobile' ? (
                        <Smartphone className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                      ) : (
                        <Laptop className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      )}
                      <span className="truncate">{p.deviceName}</span>
                    </span>
                    <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 shrink-0">
                      {p.peerId === peerId ? (lang === 'bn' ? 'আপনি' : 'You') : 'Online'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Right: Encrypted Real-Time Chat, Picture & Video Feed */}
        <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col min-h-[580px] max-h-[780px] overflow-hidden">
          {/* Feed Header */}
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0" />
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {lang === 'bn'
                    ? `এনক্রিপ্টেড রুম: ${roomId}`
                    : `Encrypted Channel: ${roomId}`}
                </h2>
                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                  AES-256-GCM End-to-End · Fingerprint {keyMaterial?.fingerprint || 'N/A'}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleClearRoom}
              disabled={rawEnvelopes.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-red-500 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{lang === 'bn' ? 'চ্যাট মুছুন' : 'Wipe Room'}</span>
            </button>
          </div>

          {/* Decrypted Chat & Media Stream */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-slate-50/60 dark:bg-slate-950/50">
            {decryptedFeed.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-16 space-y-2">
                <Lock className="w-8 h-8 text-slate-300 dark:text-slate-700" />
                <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  {lang === 'bn'
                    ? 'এই রুমে এখনো কোনো মেসেজ, ছবি বা ভিডিও নেই।'
                    : 'No encrypted messages, photos, or videos in this room yet.'}
                </p>
                <p className="text-[11px] text-slate-400 max-w-md">
                  {lang === 'bn'
                    ? 'মোবাইল থেকে QR কোড স্ক্যান করে রুমটি খুলুন এবং নিচ থেকে এনক্রিপ্টেড মেসেজ, ছবি বা ভিডিও পাঠান।'
                    : 'Scan the QR code on your mobile phone (same Wi-Fi) and send E2E encrypted text, pictures, or videos below.'}
                </p>
              </div>
            ) : (
              decryptedFeed.map((item) => {
                const isSelf = item.senderId === peerId;
                return (
                  <div
                    key={item.id}
                    className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'}`}
                  >
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mb-1 px-1">
                      {item.deviceType === 'mobile' ? (
                        <Smartphone className="w-3 h-3" />
                      ) : (
                        <Laptop className="w-3 h-3" />
                      )}
                      <span className="font-medium">{item.senderName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {new Date(item.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>

                    <div
                      className={`max-w-[85%] sm:max-w-[75%] rounded-xl px-4 py-3 border text-xs space-y-2 ${
                        !item.decryptedOk
                          ? 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
                          : isSelf
                          ? 'bg-amber-500/15 border-amber-500/30 text-slate-900 dark:text-slate-100'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {!item.decryptedOk ? (
                        <div className="flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {lang === 'bn'
                              ? 'ডিক্রিপ্ট করা যায়নি — উভয় ডিভাইসে একই এনক্রিপশন পাসফ্রেজ দিন।'
                              : 'Encrypted payload — matching room passphrase required to decrypt.'}
                          </span>
                        </div>
                      ) : (
                        <>
                          {item.kind === 'image' && item.mediaUrl && (
                            <div className="space-y-2">
                              <img
                                src={item.mediaUrl}
                                alt={item.fileName || 'Encrypted photo'}
                                onClick={() =>
                                  setLightboxImage({
                                    url: item.mediaUrl!,
                                    name: item.fileName || 'photo.jpg',
                                  })
                                }
                                className="max-h-72 rounded-lg object-contain cursor-pointer bg-slate-950/20"
                              />
                              <div className="flex items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="truncate font-mono">
                                  {item.fileName} ({formatBytes(item.fileSize || 0)})
                                </span>
                                <a
                                  href={item.mediaUrl}
                                  download={item.fileName || 'elis_photo.jpg'}
                                  className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium hover:underline shrink-0"
                                >
                                  <Download className="w-3 h-3" />
                                  <span>{lang === 'bn' ? 'সেভ' : 'Save'}</span>
                                </a>
                              </div>
                            </div>
                          )}

                          {item.kind === 'video' && item.mediaUrl && (
                            <div className="space-y-2">
                              <video
                                src={item.mediaUrl}
                                controls
                                playsInline
                                className="max-h-72 w-full rounded-lg bg-black"
                              />
                              <div className="flex items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                                <span className="truncate font-mono">
                                  {item.fileName} ({formatBytes(item.fileSize || 0)})
                                </span>
                                <a
                                  href={item.mediaUrl}
                                  download={item.fileName || 'elis_video.mp4'}
                                  className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium hover:underline shrink-0"
                                >
                                  <Download className="w-3 h-3" />
                                  <span>{lang === 'bn' ? 'সেভ' : 'Save'}</span>
                                </a>
                              </div>
                            </div>
                          )}

                          {item.text && (
                            <p className="whitespace-pre-wrap break-words leading-relaxed">
                              {item.text}
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={feedEndRef} />
          </div>

          {/* Compose Bar (Text + Picture + Camera + Video) */}
          <form
            onSubmit={handleSendText}
            className="p-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5 shrink-0"
          >
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => {
                void handleSendMediaFiles(e.target.files, 'image');
                e.target.value = '';
              }}
              className="hidden"
            />
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => {
                void handleSendMediaFiles(e.target.files, 'image');
                e.target.value = '';
              }}
              className="hidden"
            />
            <input
              ref={videoInputRef}
              type="file"
              accept="video/*"
              onChange={(e) => {
                void handleSendMediaFiles(e.target.files, 'video');
                e.target.value = '';
              }}
              className="hidden"
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={sendingMedia}
                onClick={() => photoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-amber-500/15 hover:text-amber-700 dark:hover:text-amber-300 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'ছবি পাঠান' : 'Send Photo'}</span>
              </button>

              <button
                type="button"
                disabled={sendingMedia}
                onClick={() => cameraInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-amber-500/15 hover:text-amber-700 dark:hover:text-amber-300 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'ক্যামেরা' : 'Camera'}</span>
              </button>

              <button
                type="button"
                disabled={sendingMedia}
                onClick={() => videoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-amber-500/15 hover:text-amber-700 dark:hover:text-amber-300 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Film className="w-3.5 h-3.5" />
                <span>
                  {sendingMedia
                    ? lang === 'bn'
                      ? 'এনক্রিপ্ট হচ্ছে...'
                      : 'Encrypting...'
                    : lang === 'bn'
                    ? 'ভিডিও (সর্বোচ্চ 25MB)'
                    : 'Send Video (Max 25MB)'}
                </span>
              </button>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={textDraft}
                onChange={(e) => setTextDraft(e.target.value)}
                placeholder={
                  lang === 'bn'
                    ? 'এনক্রিপ্টেড মেসেজ লিখুন (অথবা ছবি/ভিডিওর ক্যাপশন)...'
                    : 'Type an AES-256 encrypted message (or media caption)...'
                }
                className="flex-1 px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={!textDraft.trim() || wsStatus !== 'connected'}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{lang === 'bn' ? 'পাঠান' : 'Send'}</span>
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* Fullscreen Image Lightbox */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 bg-slate-950/90 flex flex-col items-center justify-center p-4 gap-3"
        >
          <img
            src={lightboxImage.url}
            alt={lightboxImage.name}
            className="max-h-[85vh] max-w-[92vw] rounded-lg object-contain"
          />
          <div className="flex items-center gap-4 text-xs text-white">
            <span className="font-mono">{lightboxImage.name}</span>
            <a
              href={lightboxImage.url}
              download={lightboxImage.name}
              onClick={(e) => e.stopPropagation()}
              className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-semibold"
            >
              {lang === 'bn' ? 'ডাউনলোড' : 'Download'}
            </a>
          </div>
        </div>
      )}
    </div>
  );
};
