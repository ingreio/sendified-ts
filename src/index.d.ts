export declare const DEFAULT_BASE_URL: string;
export declare const DEFAULT_WEBHOOK_TOLERANCE_SECONDS: number;
export interface SendifiedOptions { apiKey?: string; baseUrl?: string; fetch?: typeof globalThis.fetch; }
export interface SendOptions { idempotencyKey?: string; }
export interface EmailAttachment { filename: string; content: string | Uint8Array; contentType?: string; }
export interface EmailRequest {
  from: string; to: string | string[]; cc?: string | string[]; bcc?: string | string[];
  replyTo?: string | string[]; subject: string; text?: string; html?: string;
  headers?: Record<string, string>; attachments?: EmailAttachment[]; idempotencyKey?: string;
}
export interface EmailResponse { id: string; status: "sent" | "sandbox_captured"; providerId?: string; }
export interface PushAlert { title: string; subtitle?: string; body: string; }
export interface PushRequest {
  app?: string; platform: "apns" | "fcm"; token: string; sandbox?: boolean;
  alert?: PushAlert; badge?: number; refresh?: boolean; category?: string;
  threadId?: string; collapseId?: string; data?: unknown; idempotencyKey?: string;
}
export interface PushResponse { id: string; status: "delivered"; providerId?: string; }
export interface Message {
  id: string; orgId: string; appId?: string; environment: string; channel: string;
  idempotencyKey?: string; sender: string; recipientRef: string; subject?: string;
  sandboxBodyJson?: string; providerMessageId?: string; status: string;
  errorCode?: string; createdAt: number; updatedAt: number;
}
export interface MessageEvent {
  id: string; messageId: string; orgId: string; eventType: string;
  providerEventId?: string; detailJson?: string; createdAt: number;
}
export interface MessageDetail { message: Message; events: MessageEvent[]; }
export declare class SendifiedError extends Error {
  readonly status: number; readonly code: string; readonly reason?: string;
  readonly id?: string; readonly suppressed?: string[]; readonly retryAfter?: number;
  isInvalidToken(): boolean;
}
export declare class Sendified {
  constructor(apiKey: string, options?: Omit<SendifiedOptions, "apiKey">);
  constructor(options: SendifiedOptions & { apiKey: string });
  readonly emails: { send(request: EmailRequest, options?: SendOptions): Promise<EmailResponse> };
  readonly push: { send(request: PushRequest, options?: SendOptions): Promise<PushResponse> };
  readonly messages: { get(id: string): Promise<MessageDetail> };
}
export interface VerifyWebhookOptions { payload: string | Uint8Array; signature: string; secret: string; toleranceSeconds?: number; now?: number | Date; }
export declare function verifyWebhook(options: VerifyWebhookOptions): void;
