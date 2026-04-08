// 心の凪 — フロントエンドロジック
// 沈黙の設計（ディレイ）、ゆっくりした文字表示、終了時の星化演出

const dialogEl = document.getElementById('dialog');
const inputEl = document.getElementById('input');
const sendBtn = document.getElementById('send-btn');
const endBtn = document.getElementById('end-btn');
const starsLayer = document.getElementById('stars-layer');

// 会話履歴（API に送る形）
const messages = [];

// 一言目（アプリからの静かな迎え入れ）
const GREETING = 'おかえりなさい。\nいまは、背負っている荷物を いちど置いて、\nただの あなたとして ここにいて 大丈夫ですよ。\n\nいま、どんな気持ちですか…？';

window.addEventListener('DOMContentLoaded', () => {
  appendBubble('nagi', GREETING);
  // 最初のアシスタントメッセージは履歴に入れない（API が同じ挨拶を二重にしないため）
  inputEl.focus();
});

sendBtn.addEventListener('click', handleSend);
inputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    handleSend();
  }
});
endBtn.addEventListener('click', handleEnd);

async function handleSend() {
  const text = inputEl.value.trim();
  if (!text) return;

  sendBtn.disabled = true;
  endBtn.disabled = true;
  inputEl.value = '';

  appendBubble('user', text);
  messages.push({ role: 'user', content: text });

  // 沈黙の設計：AI の応答前に、ほんの少しだけ間を置く
  // （ユーザーが自分の言葉を反芻する時間）
  await sleep(1200 + Math.random() * 800);

  const nagiBubble = appendBubble('nagi', '');
  nagiBubble.classList.add('typing');

  try {
    const fullText = await streamChat(messages, (delta) => {
      // ストリーミングで少しずつ文字を重ねる
      if (nagiBubble.classList.contains('typing')) {
        nagiBubble.classList.remove('typing');
      }
      nagiBubble.textContent += delta;
      // 自動スクロール
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    });

    if (fullText) {
      messages.push({ role: 'assistant', content: fullText });
    }
  } catch (err) {
    console.error(err);
    nagiBubble.classList.remove('typing');
    nagiBubble.textContent = 'ごめんなさい。いま、声が うまく届きませんでした。もういちど、そっと話しかけてもらえますか。';
  } finally {
    sendBtn.disabled = false;
    endBtn.disabled = false;
    inputEl.focus();
  }
}

function appendBubble(role, text) {
  const el = document.createElement('div');
  el.className = `bubble ${role}`;
  el.textContent = text;
  dialogEl.appendChild(el);
  window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  return el;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Server-Sent Events を使ってストリーミング受信
async function streamChat(msgs, onDelta) {
  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: msgs }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({ error: 'unknown' }));
    throw new Error(err.error || 'server error');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    // SSE は "\n\n" で区切られる
    let sepIdx;
    while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
      const rawEvent = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);

      const lines = rawEvent.split('\n');
      let eventName = 'message';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;

      let data;
      try { data = JSON.parse(dataStr); } catch { continue; }

      if (eventName === 'delta' && data.text) {
        fullText += data.text;
        // ゆっくり文字を出すため、1文字ずつ微小ディレイ
        for (const ch of data.text) {
          onDelta(ch);
          await sleep(18);
        }
      } else if (eventName === 'done' && data.text) {
        fullText = data.text; // サーバー確定版
      } else if (eventName === 'crisis') {
        // 危機検知：静かにマーク（UI では特別な表示は出さない。
        // ただプロンプト側で安全情報が返答に含まれる）
      } else if (eventName === 'error') {
        throw new Error(data.error || 'stream error');
      }
    }
  }

  return fullText;
}

// セッション終了：ネガティブな言葉を星にして空に還す演出
function handleEnd() {
  const bubbles = dialogEl.querySelectorAll('.bubble.user');
  if (bubbles.length === 0) {
    showFarewell();
    return;
  }

  // ユーザーが吐き出した言葉を「星」に変換して空へ
  const words = [];
  bubbles.forEach((b) => {
    // ネガティブな漢字を含む短い語を拾う（簡易抽出）
    const text = b.textContent;
    const matches = text.match(/[一-龠]{1,4}|[ぁ-ん]{2,5}/g) || [];
    words.push(...matches.slice(0, 5));
  });

  // バブルを順にフェードアウトしながら、星を飛ばす
  const allBubbles = dialogEl.querySelectorAll('.bubble');
  allBubbles.forEach((bubble, i) => {
    setTimeout(() => {
      const rect = bubble.getBoundingClientRect();
      releaseStar(rect.left + rect.width / 2, rect.top + rect.height / 2);
      bubble.style.transition = 'opacity 2s ease';
      bubble.style.opacity = '0';
    }, i * 200);
  });

  // ランダムな星を追加で散らす
  for (let i = 0; i < 40; i++) {
    setTimeout(() => {
      releaseStar(
        Math.random() * window.innerWidth,
        window.innerHeight * (0.4 + Math.random() * 0.4),
      );
    }, 500 + i * 60);
  }

  setTimeout(showFarewell, 3500);

  sendBtn.disabled = true;
  endBtn.disabled = true;
}

function releaseStar(x, y) {
  const star = document.createElement('div');
  star.className = 'star';
  star.style.left = `${x}px`;
  star.style.top = `${y}px`;
  starsLayer.appendChild(star);
  setTimeout(() => star.remove(), 4500);
}

function showFarewell() {
  dialogEl.innerHTML = '';
  const el = document.createElement('div');
  el.className = 'farewell';
  el.textContent = 'また、いつでも 戻ってきていいのですよ。\n今日のあなたに、そっと おやすみなさい。';
  dialogEl.appendChild(el);
}
