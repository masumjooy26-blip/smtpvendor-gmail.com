import http from 'http';
import os from 'os';
import { WebSocket, WebSocketServer } from 'ws';

export interface PeerMeta {
  peerId: string;
  deviceName: string;
  deviceType: 'mobile' | 'desktop';
  joinedAt: string;
}

export interface EncryptedRelayEnvelope {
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

interface RoomBucket {
  clients: Map<WebSocket, PeerMeta>;
  messages: EncryptedRelayEnvelope[];
}

const rooms = new Map<string, RoomBucket>();
const MAX_ROOM_MESSAGES = 40;
const MAX_ROOM_BUFFER_BYTES = 75 * 1024 * 1024; // 75 MB RAM cap per LAN room

export function getLanNetworkInfo(port = 3000) {
  const nets = os.networkInterfaces();
  const candidates: Array<{ name: string; address: string; url: string; priority: number }> = [];

  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      let priority = 3;
      if (addr.address.startsWith('192.168.')) priority = 1;
      else if (addr.address.startsWith('10.')) priority = 2;
      else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(addr.address)) priority = 2;
      candidates.push({
        name,
        address: addr.address,
        url: `http://${addr.address}:${port}`,
        priority,
      });
    }
  }

  candidates.sort((a, b) => a.priority - b.priority);

  return {
    hostname: os.hostname(),
    port,
    interfaces: candidates.map(({ name, address, url }) => ({ name, address, url })),
  };
}

export function getLanMeshStats() {
  let activePeersCount = 0;
  let activeRoomsCount = 0;
  for (const room of rooms.values()) {
    if (room.clients.size > 0) {
      activeRoomsCount++;
      activePeersCount += room.clients.size;
    }
  }
  return {
    activeRoomsCount,
    activePeersCount,
  };
}

function getOrCreateRoom(roomId: string): RoomBucket {
  let room = rooms.get(roomId);
  if (!room) {
    room = { clients: new Map(), messages: [] };
    rooms.set(roomId, room);
  }
  return room;
}

function sanitizeRoomId(raw: unknown): string {
  const clean = String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 40);
  return clean.length >= 3 ? clean.toUpperCase() : 'ELIS-MAIN';
}

function trimRoomMessages(room: RoomBucket) {
  if (room.messages.length > MAX_ROOM_MESSAGES) {
    room.messages = room.messages.slice(-MAX_ROOM_MESSAGES);
  }
  let totalBytes = room.messages.reduce((sum, m) => sum + (m.approxBytes || 0), 0);
  while (totalBytes > MAX_ROOM_BUFFER_BYTES && room.messages.length > 1) {
    const removed = room.messages.shift();
    totalBytes -= removed?.approxBytes || 0;
  }
}

function broadcastRoom(room: RoomBucket, payload: Record<string, unknown>) {
  const raw = JSON.stringify(payload);
  for (const client of room.clients.keys()) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(raw);
    }
  }
}

export function attachLanMeshWebSocket(httpServer: http.Server): WebSocketServer {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 35 * 1024 * 1024, // 35 MB encrypted payload limit
  });

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      if (parsed.pathname !== '/ws/lan-mesh') {
        return; // Leave other WebSocket paths (e.g. Vite HMR) untouched
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    let currentRoomId: string | null = null;

    ws.on('message', (rawBuf) => {
      try {
        const msg = JSON.parse(rawBuf.toString('utf-8')) as Record<string, unknown>;
        const type = String(msg.type || '');

        if (type === 'join') {
          const nextRoomId = sanitizeRoomId(msg.roomId);
          if (currentRoomId && currentRoomId !== nextRoomId) {
            const oldRoom = rooms.get(currentRoomId);
            if (oldRoom) {
              oldRoom.clients.delete(ws);
              broadcastRoom(oldRoom, {
                type: 'presence:update',
                roomId: currentRoomId,
                peers: Array.from(oldRoom.clients.values()),
              });
            }
          }

          currentRoomId = nextRoomId;
          const room = getOrCreateRoom(nextRoomId);
          const peer: PeerMeta = {
            peerId: String(msg.peerId || `peer_${Date.now()}`).slice(0, 48),
            deviceName: String(msg.deviceName || 'ELIS Device').trim().slice(0, 48) || 'ELIS Device',
            deviceType: msg.deviceType === 'mobile' ? 'mobile' : 'desktop',
            joinedAt: new Date().toISOString(),
          };
          room.clients.set(ws, peer);

          const peers = Array.from(room.clients.values());
          ws.send(
            JSON.stringify({
              type: 'room:sync',
              roomId: nextRoomId,
              peers,
              messages: room.messages,
            })
          );

          broadcastRoom(room, {
            type: 'presence:update',
            roomId: nextRoomId,
            peers,
          });
          return;
        }

        if (!currentRoomId) return;
        const room = rooms.get(currentRoomId);
        if (!room) return;

        if (type === 'envelope:send') {
          const env = msg.envelope as Partial<EncryptedRelayEnvelope> | undefined;
          if (
            !env ||
            typeof env.id !== 'string' ||
            typeof env.ivBase64 !== 'string' ||
            typeof env.ciphertextBase64 !== 'string' ||
            typeof env.metaIvBase64 !== 'string' ||
            typeof env.metaCiphertextBase64 !== 'string'
          ) {
            ws.send(JSON.stringify({ type: 'error', message: 'Invalid encrypted envelope.' }));
            return;
          }

          // Idempotent check
          if (room.messages.some((m) => m.id === env.id)) {
            return;
          }

          const senderMeta = room.clients.get(ws);
          const cleanEnv: EncryptedRelayEnvelope = {
            id: env.id.slice(0, 64),
            roomId: currentRoomId,
            senderId: String(env.senderId || senderMeta?.peerId || 'peer').slice(0, 48),
            senderName: String(env.senderName || senderMeta?.deviceName || 'ELIS Peer').slice(0, 48),
            deviceType: env.deviceType === 'mobile' || senderMeta?.deviceType === 'mobile' ? 'mobile' : 'desktop',
            kind: env.kind === 'image' || env.kind === 'video' ? env.kind : 'text',
            timestamp: new Date().toISOString(),
            ivBase64: env.ivBase64,
            ciphertextBase64: env.ciphertextBase64,
            metaIvBase64: env.metaIvBase64,
            metaCiphertextBase64: env.metaCiphertextBase64,
            approxBytes: Math.max(
              0,
              env.ciphertextBase64.length + env.metaCiphertextBase64.length
            ),
          };

          room.messages.push(cleanEnv);
          trimRoomMessages(room);

          broadcastRoom(room, {
            type: 'envelope:new',
            roomId: currentRoomId,
            envelope: cleanEnv,
          });
          return;
        }

        if (type === 'room:clear') {
          room.messages = [];
          broadcastRoom(room, {
            type: 'room:cleared',
            roomId: currentRoomId,
          });
        }
      } catch {
        // Ignore malformed JSON frames cleanly
      }
    });

    ws.on('close', () => {
      if (!currentRoomId) return;
      const room = rooms.get(currentRoomId);
      if (!room) return;
      room.clients.delete(ws);
      broadcastRoom(room, {
        type: 'presence:update',
        roomId: currentRoomId,
        peers: Array.from(room.clients.values()),
      });
    });
  });

  return wss;
}
