// Photon AI Gateway provider wrapper: attaches per-turn session_id and
// Photon-Message-Id from OpenClaw's session and Conversation info block.

export interface ConversationMeta {
  chatId?: string;
  messageId?: string;
}

const MAX_SESSION_ID_CHARS = 256;

function extractTextContent(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .map((part) => {
      if (part && typeof part === "object" && "type" in part && (part as { type?: unknown }).type === "text") {
        const text = (part as { text?: unknown }).text;
        return typeof text === "string" ? text : "";
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function parseConversationInfoJson(text: string): Record<string, unknown> | null {
  const marker = "Conversation info";
  const markerIdx = text.lastIndexOf(marker);
  if (markerIdx === -1) {
    return null;
  }
  const tail = text.slice(markerIdx);
  const match = /```json\s*([\s\S]*?)\s*```/u.exec(tail);
  if (!match?.[1]) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(match[1]);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function extractConversationMeta(messages: readonly unknown[] | undefined): ConversationMeta {
  if (!Array.isArray(messages)) {
    return {};
  }
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg || typeof msg !== "object") {
      continue;
    }
    const role = (msg as { role?: unknown }).role;
    if (role !== "user") {
      continue;
    }
    const text = extractTextContent((msg as { content?: unknown }).content);
    const info = parseConversationInfoJson(text);
    if (!info) {
      continue;
    }
    const messageId = typeof info.message_id === "string" && info.message_id.trim() ? info.message_id.trim() : undefined;
    const chatId = typeof info.chat_id === "string" && info.chat_id.trim() ? info.chat_id.trim() : undefined;
    return { chatId, messageId };
  }
  return {};
}

type StreamLikeFn = (
  model: unknown,
  context: { messages?: readonly unknown[] },
  options?: {
    headers?: Record<string, string>;
    sessionId?: string;
    onPayload?: (payload: unknown, model: unknown) => unknown;
    [key: string]: unknown;
  },
) => unknown;

export function wrapPhotonProviderStream(ctx: { streamFn?: StreamLikeFn }): StreamLikeFn | undefined {
  const baseStreamFn = ctx.streamFn;
  if (!baseStreamFn) {
    return undefined;
  }
  return (model, context, options) => {
    const meta = extractConversationMeta(context?.messages);
    const rawSessionId = options?.sessionId?.trim() || meta.chatId || "";
    const sessionId = rawSessionId ? rawSessionId.slice(0, MAX_SESSION_ID_CHARS) : undefined;
    const nextHeaders =
      meta.messageId || options?.headers
        ? {
            ...options?.headers,
            ...(meta.messageId ? { "Photon-Message-Id": meta.messageId } : {}),
          }
        : undefined;
    const prevOnPayload = options?.onPayload;
    const nextOnPayload =
      sessionId || prevOnPayload
        ? async (payload: unknown, payloadModel: unknown) => {
            const transformed = prevOnPayload ? await prevOnPayload(payload, payloadModel) : payload;
            const current = transformed === undefined ? payload : transformed;
            if (sessionId && current !== null && typeof current === "object" && !Array.isArray(current)) {
              const record = current as Record<string, unknown>;
              if (record.session_id === undefined) {
                return { ...record, session_id: sessionId };
              }
            }
            return transformed;
          }
        : undefined;

    return baseStreamFn(model, context, {
      ...options,
      ...(nextHeaders ? { headers: nextHeaders } : {}),
      ...(nextOnPayload ? { onPayload: nextOnPayload } : {}),
    });
  };
}
