/* Telegram хабарландыру: forward-журналға ЖАҢА түскен сетаптар (A+, FZ, FXC) бір хабарламамен.
   Қолдану: node tools/notify.js <log.json>   env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, NOTIFY_MODELS (әдепкі "A+,FZ,FXC")
   Токен/чат жоқ болса — тек экранға шығарады (қате емес). Жаңа сетап = seen_at журналдың соңғы жаңартуымен бірдей. */
const fs = require('fs'), https = require('https');

function fmt(p) { if (p === null || p === undefined) return '—'; const a = Math.abs(p); return a >= 1000 ? p.toFixed(1) : a >= 1 ? p.toFixed(3) : p.toPrecision(4); }
function pick(log, models) {          // жаңа сетаптар; портфель лимитінен өтпегендері бөлек (taken === false)
  const set = new Set(models);
  return (log.items || []).filter(x => x.seen_at === log.updated && set.has(x.model) && x.status !== 'cancelled');
}
function format(all) {
  const items = all.filter(x => x.taken !== false), skipped = all.length - items.length;
  const lines = ['🔔 Жаңа сетап (forward-тест үміткері)'];
  for (const x of items) {
    const entry = x.entry !== null && x.entry !== undefined ? fmt(x.entry) : 'келесі шам ашылуында';
    lines.push(`${x.model} · ${x.symbol} ${x.tf} · ${x.dir === 'long' ? 'LONG' : 'SHORT'}\n  кіру ${entry} · SL ${fmt(x.sl)} · TP ${fmt(x.tp)} · RR ${x.rr ? x.rr.toFixed(1) : '—'} · тәуекел ${(x.risk_pct * 100).toFixed(1)}%`);
  }
  if (skipped) lines.push(`Тағы ${skipped} сетап портфель лимитінен (бір бағытта ≤3, жалпы ≤4 ашық, 0.5% тәуекел/мәміле) өткізілді: олар бір нарық қозғалысынан шыққан, бір мәміле сияқты.`);
  lines.push('Бұл кеңес емес: стратегияның пайдасы әлі дәлелденбеген, нәтиже forward-логта жиналып жатыр.');
  return lines.join('\n');
}
function send(token, chat, text) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true });
    const req = https.request({ hostname: 'api.telegram.org', path: `/bot${token}/sendMessage`, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, res => {
      let d = ''; res.on('data', c => d += c); res.on('end', () => res.statusCode === 200 ? resolve(d) : reject(new Error(`Telegram ${res.statusCode}: ${d.slice(0, 200)}`)));
    });
    req.on('error', reject); req.write(body); req.end();
  });
}
async function main() {
  const file = process.argv[2] || 'data/forward_log.json', models = (process.env.NOTIFY_MODELS || 'A+,FZ,FXC').split(',');
  const log = JSON.parse(fs.readFileSync(file, 'utf8')), items = pick(log, models);
  if (!items.some(x => x.taken !== false)) { console.log('Жаңа сетап жоқ — хабарлама жіберілмейді.'); return; }
  const text = format(items), token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  console.log(text);
  if (!token || !chat) { console.log('\nTelegram бапталмаған (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID жоқ) — жіберілмеді.'); return; }
  await send(token, chat, text); console.log('Telegram-ға жіберілді.');
}
if (require.main === module) main().catch(e => { console.error('Хабарлама қатесі:', e.message); process.exit(0); });   // хабарлама қатесі журналды бұзбасын
module.exports = { pick, format, fmt };
