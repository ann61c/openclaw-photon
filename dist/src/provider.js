// Photon AI Gateway provider wrapper: attaches per-turn session_id and
// Photon-Message-Id from OpenClaw's session and Conversation info block.
const MAX_SESSION_ID_CHARS = 256;
function extractTextContent(content) {
    if (typeof content === "string") {
        return content;
    }
    if (!Array.isArray(content)) {
        return "";
    }
    return content
        .map((part) => {
        if (part && typeof part === "object" && "type" in part && part.type === "text") {
            const text = part.text;
            return typeof text === "string" ? text : "";
        }
        return "";
    })
        .filter(Boolean)
        .join("\n");
}
function parseConversationInfoJson(text) {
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
        const parsed = JSON.parse(match[1]);
        return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed
            : null;
    }
    catch {
        return null;
    }
}
export function extractConversationMeta(messages) {
    if (!Array.isArray(messages)) {
        return {};
    }
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const msg = messages[i];
        if (!msg || typeof msg !== "object") {
            continue;
        }
        const role = msg.role;
        if (role !== "user") {
            continue;
        }
        const text = extractTextContent(msg.content);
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
export function wrapPhotonProviderStream(ctx) {
    const baseStreamFn = ctx.streamFn;
    if (!baseStreamFn) {
        return undefined;
    }
    return (model, context, options) => {
        const meta = extractConversationMeta(context?.messages);
        const rawSessionId = options?.sessionId?.trim() || meta.chatId || "";
        const sessionId = rawSessionId ? rawSessionId.slice(0, MAX_SESSION_ID_CHARS) : undefined;
        const nextHeaders = meta.messageId || options?.headers
            ? {
                ...options?.headers,
                ...(meta.messageId ? { "Photon-Message-Id": meta.messageId } : {}),
            }
            : undefined;
        const prevOnPayload = options?.onPayload;
        const nextOnPayload = sessionId || prevOnPayload
            ? async (payload, payloadModel) => {
                const transformed = prevOnPayload ? await prevOnPayload(payload, payloadModel) : payload;
                const current = transformed === undefined ? payload : transformed;
                if (sessionId && current !== null && typeof current === "object" && !Array.isArray(current)) {
                    const record = current;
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
