import 'dotenv/config';
import express from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(join(__dirname, 'public')));

const client = new Anthropic();
const SYSTEM_PROMPT = readFileSync(join(__dirname, 'system-prompt.md'), 'utf-8');

// 深刻な危機サインの検知（簡易版）。ヒットしたらクライアントに通知し、
// プロンプト側でも専門機関案内を添えさせる。
const CRISIS_PATTERNS = [
  /死に(たい|そう)/,
  /消えて?しま(いたい|おう)/,
  /自殺/,
  /自分を(傷|きず)つけ/,
  /リストカット/,
  /生きて(いたくない|る意味)/,
  /もう(限界|むり|無理)/,
];

function detectCrisis(text) {
  return CRISIS_PATTERNS.some((re) => re.test(text));
}

app.post('/api/chat', async (req, res) => {
  const { messages } = req.body ?? {};

  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: 'messages は非空の配列である必要があります' });
  }

  // メッセージの形を検証（role と content のみ許可）
  const sanitized = messages
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content }));

  if (sanitized.length === 0 || sanitized[0].role !== 'user') {
    return res.status(400).json({ error: '最初のメッセージは user である必要があります' });
  }

  const lastUserMsg = [...sanitized].reverse().find((m) => m.role === 'user');
  const crisis = lastUserMsg ? detectCrisis(lastUserMsg.content) : false;

  // 危機検知時はシステムプロンプトに追加の指示を添える
  const system = crisis
    ? [
        {
          type: 'text',
          text: SYSTEM_PROMPT,
          cache_control: { type: 'ephemeral' },
        },
        {
          type: 'text',
          text: '【重要】いまユーザーは深刻な危機のサインを示しています。受容を最優先にしつつ、返答の最後に必ず「よりそいホットライン（0120-279-338、24時間）」または「いのちの電話（0570-783-556）」の情報をそっと添えてください。',
        },
      ]
    : [
        {
          type: 'text',
          text: SYSTEM_PROMPT,
          cache_control: { type: 'ephemeral' },
        },
      ];

  try {
    // Server-Sent Events でストリーミング返却
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    if (crisis) {
      res.write(`event: crisis\ndata: ${JSON.stringify({ crisis: true })}\n\n`);
    }

    const stream = client.messages.stream({
      model: 'claude-opus-4-6',
      max_tokens: 1024,
      thinking: { type: 'adaptive' },
      system,
      messages: sanitized,
    });

    stream.on('text', (delta) => {
      res.write(`event: delta\ndata: ${JSON.stringify({ text: delta })}\n\n`);
    });

    const finalMessage = await stream.finalMessage();
    const fullText = finalMessage.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('');

    res.write(`event: done\ndata: ${JSON.stringify({ text: fullText })}\n\n`);
    res.end();
  } catch (err) {
    console.error('Claude API error:', err);
    const message =
      err instanceof Anthropic.APIError
        ? `API エラー (${err.status}): ${err.message}`
        : '予期しないエラーが発生しました';
    if (!res.headersSent) {
      res.status(500).json({ error: message });
    } else {
      res.write(`event: error\ndata: ${JSON.stringify({ error: message })}\n\n`);
      res.end();
    }
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🌙 心の凪（Nagi）が ${PORT} で、静かに待っています。`);
});
