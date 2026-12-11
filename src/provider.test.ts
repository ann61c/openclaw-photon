import { describe, expect, it } from "vitest";
import { extractConversationMeta, wrapPhotonProviderStream } from "./provider.js";

describe("wrapPhotonProviderStream", () => {
  it("extracts message_id and chat_id from the latest Conversation info block", () => {
    const meta = extractConversationMeta([
      { role: "user", content: 'Conversation info (untrusted metadata):\n```json\n{"message_id": "msg_old", "chat_id": "photon:+15550001111"}\n```' },
      { role: "assistant", content: "hi" },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: 'Conversation info (untrusted metadata):\n```json\n{\n  "message_id": "msg_new",\n  "chat_id": "photon:+15550002222"\n}\n```\nhello',
          },
        ],
      },
    ]);

    expect(meta).toEqual({ chatId: "photon:+15550002222", messageId: "msg_new" });
  });

  it("adds Photon-Message-Id header and injects session_id into the request body via onPayload", async () => {
    let capturedOptions: Record<string, unknown> | undefined;
    const wrapped = wrapPhotonProviderStream({
      streamFn: (_model, _context, options) => {
        capturedOptions = options;
        return "stream";
      },
    });

    expect(wrapped).toBeDefined();
    wrapped!(
      { id: "photon/interaction" },
      {
        messages: [
          {
            role: "user",
            content: 'Conversation info (untrusted metadata):\n```json\n{"message_id": "msg_123", "chat_id": "photon:+15551234567"}\n```',
          },
        ],
      },
      {
        sessionId: "openclaw-session-uuid-1",
        headers: { "X-Existing": "1" },
        onPayload: (payload) => ({ ...(payload as Record<string, unknown>), extra: true }),
      },
    );

    expect(capturedOptions?.headers).toEqual({
      "X-Existing": "1",
      "Photon-Message-Id": "msg_123",
    });

    const onPayload = capturedOptions?.onPayload as (
      payload: unknown,
      model: unknown,
    ) => Promise<Record<string, unknown>>;
    const body = await onPayload({ model: "photon/interaction", messages: [] }, {});
    expect(body).toEqual({
      model: "photon/interaction",
      messages: [],
      extra: true,
      session_id: "openclaw-session-uuid-1",
    });
  });

  it("falls back to Conversation info chat_id when options.sessionId is absent", async () => {
    let capturedOptions: Record<string, unknown> | undefined;
    const wrapped = wrapPhotonProviderStream({
      streamFn: (_model, _context, options) => {
        capturedOptions = options;
        return "stream";
      },
    });

    wrapped!(
      { id: "photon/interaction" },
      {
        messages: [
          {
            role: "user",
            content: 'Conversation info (untrusted metadata):\n```json\n{"chat_id": "photon:+15559990000"}\n```',
          },
        ],
      },
      {},
    );

    const onPayload = capturedOptions?.onPayload as (
      payload: unknown,
      model: unknown,
    ) => Promise<Record<string, unknown>>;
    const body = await onPayload({ model: "photon/interaction" }, {});
    expect(body.session_id).toBe("photon:+15559990000");
  });
});
