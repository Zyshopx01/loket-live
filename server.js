import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { TikTokLiveConnection, WebcastEvent } from 'tiktok-live-connector';

const dir = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const clients = new Set();
let status = 'Belum terhubung';
let conn = null;
let wanted = (process.env.TIKTOK_USERNAME || '').replace(/^@/, '');
let timer = null;

function send(obj) {
  const s = `data: ${JSON.stringify(obj)}\n\n`;
  for (const r of clients) r.write(s);
}
function setStatus(t) {
  status = t;
  console.log(t);
  send({ type: 'status', text: t });
}
function stop() {
  clearTimeout(timer);
  const old = conn;
  conn = null;
  if (old) { try { old.disconnect(); } catch {} }
}
const nameOf = (d) =>
  d.user?.nickname || d.user?.uniqueId || d.nickname || d.uniqueId || 'Penonton';

async function start() {
  stop();
  if (!wanted) return;
  const user = wanted;
  const c = new TikTokLiveConnection(user, {
    signApiKey: process.env.SIGN_API_KEY || undefined,
  });
  conn = c;

  c.on(WebcastEvent.CHAT, (d) => {
    if (conn !== c) return;
    send({ type: 'comment', user: nameOf(d), text: String(d.comment || '').slice(0, 80) });
  });

  c.on(WebcastEvent.GIFT, (d) => {
    if (conn !== c) return;
    const gd = d.giftDetails || {};
    const type = gd.giftType ?? d.giftType;
    if (type === 1 && !d.repeatEnd) return; // gift beruntun: hitung saat selesai
    const diamonds = (gd.diamondCount ?? d.diamondCount ?? 0) * (d.repeatCount || 1);
    send({
      type: 'gift',
      user: nameOf(d),
      gift: gd.giftName || d.giftName || 'Gift',
      size: diamonds >= 100 ? 'big' : 'small',
    });
  });

  c.on('disconnected', () => {
    if (conn !== c) return;
    setStatus('Terputus dari @' + user + ', mencoba lagi…');
    timer = setTimeout(start, 10000);
  });

  try {
    await c.connect();
    if (conn === c) setStatus('Terhubung ke @' + user);
  } catch (e) {
    if (conn !== c) return;
    console.error(e?.message || e);
    setStatus('Gagal terhubung ke @' + user + '. Pastikan akun sedang LIVE. Mencoba lagi…');
    timer = setTimeout(start, 15000);
  }
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(`data: ${JSON.stringify({ type: 'status', text: status })}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    if (url.pathname === '/connect') {
      const u = (url.searchParams.get('user') || '').replace(/^@/, '').trim();
      if (/^[A-Za-z0-9_.]{1,40}$/.test(u)) {
        wanted = u;
        start();
        res.end('ok');
      } else {
        res.statusCode = 400;
        res.end('username tidak valid');
      }
      return;
    }

    try {
      const html = await readFile(path.join(dir, 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    } catch {
      res.statusCode = 500;
      res.end('index.html tidak ditemukan');
    }
  })
  .listen(PORT, () => console.log('Server jalan di port ' + PORT));

setInterval(() => { for (const r of clients) r.write(': ping\n\n'); }, 20000);
start();
