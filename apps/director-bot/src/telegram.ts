export interface TelegramInlineButton {
  text: string;
  callback_data: string;
}

export interface TelegramMessage {
  message_id: number;
  from?: { id: number; username?: string; first_name?: string };
  chat: { id: number; type: string };
  text?: string;
  voice?: { file_id: string; duration: number; mime_type?: string };
}

export interface TelegramCallbackQuery {
  id: string;
  from: { id: number; username?: string; first_name?: string };
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface TelegramTransport {
  sendMessage(
    chatId: string | number,
    text: string,
    buttons?: TelegramInlineButton[][],
  ): Promise<{ message_id: number }>;
  editMessageText(
    chatId: string | number,
    messageId: number,
    text: string,
    buttons?: TelegramInlineButton[][],
  ): Promise<void>;
  answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void>;
  downloadFile?(fileId: string): Promise<{ buffer: Buffer; mimeType: string }>;
}

interface TelegramApiResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
}

export class TelegramClient implements TelegramTransport {
  private readonly apiBase: string;
  private readonly fileBase: string;
  private readonly fetchFn: typeof fetch;

  constructor(token: string, fetchFn: typeof fetch = fetch) {
    if (!token) {
      throw new Error('TELEGRAM_BOT_TOKEN não configurado.');
    }
    this.apiBase = `https://api.telegram.org/bot${token}`;
    this.fileBase = `https://api.telegram.org/file/bot${token}`;
    this.fetchFn = fetchFn;
  }

  private async call<T>(method: string, body: Record<string, unknown>, timeoutMs = 35000): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await this.fetchFn(`${this.apiBase}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const json = (await res.json()) as TelegramApiResponse<T>;
      if (!json.ok || json.result === undefined) {
        throw new Error(`Telegram ${method} falhou: ${json.description ?? `HTTP ${res.status}`}`);
      }
      return json.result;
    } finally {
      clearTimeout(timer);
    }
  }

  async getUpdates(offset: number, timeoutSec = 25): Promise<TelegramUpdate[]> {
    return this.call<TelegramUpdate[]>(
      'getUpdates',
      {
        offset,
        timeout: timeoutSec,
        allowed_updates: ['message', 'callback_query'],
      },
      (timeoutSec + 10) * 1000,
    );
  }

  async sendMessage(
    chatId: string | number,
    text: string,
    buttons?: TelegramInlineButton[][],
  ): Promise<{ message_id: number }> {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      text: text.slice(0, 4000),
      disable_web_page_preview: true,
    };
    if (buttons && buttons.length > 0) {
      payload.reply_markup = { inline_keyboard: buttons };
    }
    return this.call<{ message_id: number }>('sendMessage', payload);
  }

  async editMessageText(
    chatId: string | number,
    messageId: number,
    text: string,
    buttons?: TelegramInlineButton[][],
  ): Promise<void> {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      message_id: messageId,
      text: text.slice(0, 4000),
      disable_web_page_preview: true,
    };
    if (buttons) {
      payload.reply_markup = { inline_keyboard: buttons };
    }
    await this.call<unknown>('editMessageText', payload);
  }

  async answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
    await this.call<boolean>('answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      text: text?.slice(0, 180),
    });
  }

  async downloadFile(fileId: string): Promise<{ buffer: Buffer; mimeType: string }> {
    const info = await this.call<{ file_path?: string }>('getFile', { file_id: fileId });
    if (!info.file_path) {
      throw new Error('Telegram getFile não retornou file_path.');
    }
    const res = await this.fetchFn(`${this.fileBase}/${info.file_path}`);
    if (!res.ok) {
      throw new Error(`Falha ao baixar arquivo do Telegram: HTTP ${res.status}`);
    }
    const arr = await res.arrayBuffer();
    const mimeType = info.file_path.endsWith('.ogg') || info.file_path.endsWith('.oga')
      ? 'audio/ogg'
      : 'audio/mpeg';
    return { buffer: Buffer.from(arr), mimeType };
  }
}

/**
 * Optional voice-to-text transcription using Gemini Flash or OpenAI Whisper when configured.
 */
export async function transcribeVoiceAudio(
  audio: { buffer: Buffer; mimeType: string },
  keys: { geminiApiKey?: string | null; openaiApiKey?: string | null },
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  if (keys.geminiApiKey) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(keys.geminiApiKey)}`;
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: 'Transcreva fielmente em português o áudio do Diretor de jogos. Retorne apenas o texto transcrito, sem comentários.',
              },
              {
                inlineData: {
                  mimeType: audio.mimeType,
                  data: audio.buffer.toString('base64'),
                },
              },
            ],
          },
        ],
      }),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const transcript = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (transcript) return transcript;
    }
  }

  if (keys.openaiApiKey) {
    const form = new FormData();
    form.append('model', 'whisper-1');
    form.append('language', 'pt');
    form.append('file', new Blob([new Uint8Array(audio.buffer)], { type: audio.mimeType }), 'voice.ogg');
    const res = await fetchFn('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${keys.openaiApiKey}` },
      body: form,
    });
    if (res.ok) {
      const json = (await res.json()) as { text?: string };
      if (json.text?.trim()) return json.text.trim();
    }
  }

  return null;
}
