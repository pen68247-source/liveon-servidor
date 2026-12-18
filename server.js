import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import { TikTokLiveConnection, WebcastEvent } from 'tiktok-live-connector';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
  res.json({ ok: true, app: 'LiveOn' });
});

// Cache em memória por @usuario para não zerar ao sair/reabrir ou entrar no Flutuante
const roomCache = new Map();

function getCacheFor(username, roomId) {
  const key = String(username || '').toLowerCase();
  const existing = roomCache.get(key);
  if (existing && (!roomId || !existing.roomId || String(existing.roomId) === String(roomId))) {
    if (roomId && !existing.roomId) existing.roomId = String(roomId);
    return existing;
  }
  const fresh = {
    roomId: roomId ? String(roomId) : null,
    viewers: 0,
    likes: 0,
    giftsCount: 0,
    commentsCount: 0,
    gifts: [],
    comments: [],
    updatedAt: Date.now()
  };
  roomCache.set(key, fresh);
  return fresh;
}

function extractUser(data) {
  const u = data?.user || {};
  const handle = String(u.displayId || u.uniqueId || data?.uniqueId || '').replace(/^@+/, '').trim();
  const name = String(u.nickname || data?.nickname || handle || 'Usuário').trim();
  return { name, handle: handle || '' };
}

function extractImageUrl(obj) {
  if (!obj) return '';
  if (typeof obj === 'string') return obj;
  if (Array.isArray(obj.urlList) && obj.urlList[0]) return obj.urlList[0];
  if (Array.isArray(obj.url_list) && obj.url_list[0]) return obj.url_list[0];
  if (Array.isArray(obj.urls) && obj.urls[0]) return obj.urls[0];
  if (typeof obj.url === 'string') return obj.url;
  return '';
}

function extractGift(data) {
  const g = data?.gift || {};
  const ext = data?.extendedGiftInfo || {};
  const giftName = String(
    g.name ||
    ext.name ||
    data?.giftName ||
    ('Presente #' + (data?.giftId || g.id || ''))
  ).trim();

  const giftImage =
    extractImageUrl(g.image) ||
    extractImageUrl(g.icon) ||
    extractImageUrl(ext.image) ||
    extractImageUrl(ext.icon) ||
    String(data?.giftPictureUrl || '').trim();

  const giftType = Number(g.type ?? ext.type ?? data?.giftType ?? 0);
  const qty = Number(data?.repeatCount || data?.comboCount || g.repeatCount || 1) || 1;
  const repeatEnd = data?.repeatEnd;
  const isOngoingStreak = giftType === 1 && repeatEnd === false;

  return { giftName, giftImage, qty, isOngoingStreak };
}

function extractRoomStats(roomInfo) {
  if (!roomInfo || typeof roomInfo !== 'object') return { viewers: 0, likes: 0 };
  const stats = roomInfo.stats || {};
  const viewers = Number(
    roomInfo.user_count ??
    roomInfo.userCount ??
    stats.user_count ??
    stats.userCount ??
    0
  ) || 0;
  const likes = Number(
    roomInfo.like_count ??
    roomInfo.likeCount ??
    roomInfo.total_like_count ??
    stats.like_count ??
    stats.likeCount ??
    0
  ) || 0;
  return { viewers, likes };
}

io.on('connection', (socket) => {
  let tiktok = null;
  let activeUsername = '';

  function cleanup() {
    if (tiktok) {
      try { tiktok.disconnect(); } catch (_) {}
      tiktok = null;
    }
    activeUsername = '';
  }

  socket.on('connect_live', async (rawUsername) => {
    cleanup();
    const username = String(rawUsername || '').trim().replace(/^@+/, '').replace(/\s+/g, '');
    if (!username) {
      socket.emit('live_error', { message: 'Digite um arroba válido.' });
      return;
    }

    activeUsername = username;
    socket.emit('live_checking', { username });

    let state = null;
    let lastErr = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        tiktok = new TikTokLiveConnection(username, {
          enableExtendedGiftInfo: true,
          fetchRoomInfoOnConnect: true
        });
        state = await tiktok.connect();
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        cleanup();
        if (attempt === 1) {
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    }

    if (lastErr || !tiktok) {
      console.error('[LiveOn] Erro ao conectar em @' + username + ':', lastErr?.message || lastErr);
      cleanup();
      socket.emit('live_offline', {
        username,
        message: '@' + username + ' não está fazendo live agora.'
      });
      return;
    }

    const roomId = state?.roomId || tiktok.roomId || null;
    const cache = getCacheFor(username, roomId);

    // Tenta ler viewers e likes iniciais da live (roomInfo)
    let roomInfo = state?.roomInfo || tiktok.roomInfo || null;
    if (!roomInfo && typeof tiktok.fetchRoomInfo === 'function') {
      try {
        roomInfo = await tiktok.fetchRoomInfo();
      } catch (e) {
        console.warn('[LiveOn] Aviso ao buscar roomInfo:', e?.message || e);
      }
    }
    const initStats = extractRoomStats(roomInfo);
    if (initStats.viewers > 0) cache.viewers = initStats.viewers;
    if (initStats.likes > cache.likes) cache.likes = initStats.likes;
    cache.updatedAt = Date.now();

    socket.emit('live_connected', {
      username,
      roomId,
      viewers: cache.viewers,
      likes: cache.likes,
      giftsCount: cache.giftsCount,
      commentsCount: cache.commentsCount,
      gifts: cache.gifts,
      comments: cache.comments
    });

    tiktok.on(WebcastEvent.CHAT, (data) => {
      const { name, handle } = extractUser(data);
      const text = String(data?.content ?? data?.comment ?? '').trim();
      if (!text) return;

      const msg = { type: 'chat', name, handle, text };
      cache.commentsCount++;
      cache.comments.push(msg);
      if (cache.comments.length > 80) cache.comments.shift();
      cache.updatedAt = Date.now();

      socket.emit('live_chat', msg);
    });

    tiktok.on(WebcastEvent.MEMBER, (data) => {
      const { name, handle } = extractUser(data);
      const msg = { type: 'member', name, handle };
      cache.comments.push(msg);
      if (cache.comments.length > 80) cache.comments.shift();
      cache.updatedAt = Date.now();

      socket.emit('live_member', msg);
    });

    tiktok.on(WebcastEvent.GIFT, (data) => {
      const { name, handle } = extractUser(data);
      const { giftName, giftImage, qty, isOngoingStreak } = extractGift(data);
      if (isOngoingStreak) return;

      const gift = { name, handle, giftName, giftImage, qty };
      cache.giftsCount += qty;
      cache.gifts.push(gift);
      if (cache.gifts.length > 40) cache.gifts.shift();
      cache.updatedAt = Date.now();

      socket.emit('live_gift', gift);
    });

    tiktok.on(WebcastEvent.LIKE, (data) => {
      const incomingTotal = Number(data?.totalLikeCount ?? data?.total ?? 0) || 0;
      const incomingDelta = Number(data?.likeCount ?? data?.count ?? 0) || 0;
      if (incomingTotal > 0) {
        cache.likes = Math.max(cache.likes, incomingTotal);
      } else if (incomingDelta > 0) {
        cache.likes += incomingDelta;
      }
      cache.updatedAt = Date.now();

      socket.emit('live_like', { totalLikes: cache.likes });
    });

    tiktok.on(WebcastEvent.ROOM_USER, (data) => {
      const v = Number(data?.viewerCount ?? data?.total ?? 0) || 0;
      if (v >= 0) {
        cache.viewers = v;
        cache.updatedAt = Date.now();
        socket.emit('live_viewers', { viewers: v });
      }
    });

    tiktok.on(WebcastEvent.STREAM_END, () => {
      roomCache.delete(username.toLowerCase());
      socket.emit('live_ended', { username });
      cleanup();
    });
  });

  socket.on('disconnect_live', cleanup);
  socket.on('disconnect', cleanup);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log('LiveOn rodando na porta ' + PORT);
});
