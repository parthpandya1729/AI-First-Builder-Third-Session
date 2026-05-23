import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import { config as loadEnv } from "dotenv";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { simpleParser } from "mailparser";
import path from "node:path";

loadEnv({ path: path.resolve(process.cwd(), ".env") });

type GmailConfig = {
  user: string;
  appPassword: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  sentFolder: string;
};

type SearchParams = {
  folder?: string;
  subjectContains?: string;
  fromContains?: string;
  bodyContains?: string;
  after?: string;
  before?: string;
  limit?: number;
};

type ReadParams = {
  folder?: string;
  id: number;
  idType?: "uid" | "sequence";
};

type SendParams = {
  to: string | string[];
  subject: string;
  textBody?: string;
  htmlBody?: string;
  cc?: string | string[];
  bcc?: string | string[];
  replyTo?: string;
};

function getConfig(): GmailConfig {
  const user = process.env.GMAIL_USER?.trim();
  const appPassword = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "").trim();

  if (!user) {
    throw new Error("Missing GMAIL_USER environment variable.");
  }

  if (!appPassword) {
    throw new Error("Missing GMAIL_APP_PASSWORD environment variable.");
  }

  return {
    user,
    appPassword,
    imapHost: process.env.GMAIL_IMAP_HOST?.trim() || "imap.gmail.com",
    imapPort: Number(process.env.GMAIL_IMAP_PORT || 993),
    smtpHost: process.env.GMAIL_SMTP_HOST?.trim() || "smtp.gmail.com",
    smtpPort: Number(process.env.GMAIL_SMTP_PORT || 465),
    sentFolder: process.env.GMAIL_SENT_FOLDER?.trim() || "[Gmail]/Sent Mail",
  };
}

function asArray(value?: string | string[]): string[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function formatAddresses(addresses?: Array<{ name?: string; address?: string } | null>): string {
  if (!addresses?.length) return "";
  return addresses
    .filter(Boolean)
    .map((a) => (a?.name ? `${a.name} <${a.address ?? ""}>` : a?.address ?? ""))
    .filter(Boolean)
    .join(", ");
}

function dateFromString(value?: string): Date | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function makeImapClient(config: GmailConfig) {
  return new ImapFlow({
    host: config.imapHost,
    port: config.imapPort,
    secure: true,
    auth: {
      user: config.user,
      pass: config.appPassword,
    },
    logger: false,
  });
}

async function withMailbox<T>(config: GmailConfig, folder: string, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
  const client = makeImapClient(config);
  await client.connect();
  try {
    await client.mailboxOpen(folder);
    return await fn(client);
  } finally {
    try {
      await client.logout();
    } catch {
      // ignore logout errors
    }
  }
}

function toTextResult(title: string, data: unknown) {
  return {
    content: [{ type: "text" as const, text: `${title}\n${JSON.stringify(data, null, 2)}` }],
    details: data,
  };
}

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "gmail_search",
    label: "Gmail Search",
    description: "Search Gmail messages by subject, sender, body text, and date range.",
    parameters: Type.Object({
      folder: Type.Optional(Type.String({ description: "Mailbox folder to search, e.g. INBOX." })),
      subjectContains: Type.Optional(Type.String({ description: "Match text in the subject." })),
      fromContains: Type.Optional(Type.String({ description: "Match text in the sender." })),
      bodyContains: Type.Optional(Type.String({ description: "Match text in the message body." })),
      after: Type.Optional(Type.String({ description: "Only messages on or after this ISO date." })),
      before: Type.Optional(Type.String({ description: "Only messages before this ISO date." })),
      limit: Type.Optional(Type.Number({ description: "Maximum number of messages to return.", default: 10 })),
    }),
    async execute(_toolCallId, params: SearchParams) {
      const config = getConfig();
      const folder = params.folder?.trim() || "INBOX";
      const limit = Math.max(1, Math.min(params.limit ?? 10, 50));
      const since = dateFromString(params.after);
      const before = dateFromString(params.before);

      return await withMailbox(config, folder, async (client) => {
        const query: Record<string, unknown> = {};
        if (since) query.since = since;
        if (before) query.before = before;
        if (params.subjectContains) query.subject = params.subjectContains;
        if (params.fromContains) query.from = params.fromContains;
        if (params.bodyContains) query.text = params.bodyContains;

        const messages = [] as Array<Record<string, unknown>>;
        const uids = (await client.search(query, { uid: true })).slice(-limit).reverse();

        for (const uid of uids) {
          const msg = await client.fetchOne(uid, {
            uid: true,
            envelope: true,
            flags: true,
            internalDate: true,
            size: true,
          });

          if (!msg) continue;

          messages.push({
            uid: msg.uid,
            subject: msg.envelope?.subject ?? "",
            from: formatAddresses(msg.envelope?.from),
            to: formatAddresses(msg.envelope?.to),
            date: msg.envelope?.date ?? msg.internalDate ?? null,
            flags: msg.flags ?? [],
            size: msg.size ?? null,
          });
        }

        return toTextResult(`Found ${messages.length} message(s) in ${folder}.`, {
          folder,
          criteria: query,
          messages,
        });
      });
    },
  });

  pi.registerTool({
    name: "gmail_read",
    label: "Gmail Read",
    description: "Read a single Gmail message by UID or sequence number.",
    parameters: Type.Object({
      folder: Type.Optional(Type.String({ description: "Mailbox folder to read from, e.g. INBOX." })),
      id: Type.Number({ description: "Message UID or sequence number." }),
      idType: Type.Optional(Type.Union([Type.Literal("uid"), Type.Literal("sequence")], { default: "uid" })),
    }),
    async execute(_toolCallId, params: ReadParams) {
      const config = getConfig();
      const folder = params.folder?.trim() || "INBOX";
      const idType = params.idType || "uid";

      return await withMailbox(config, folder, async (client) => {
        const message = await client.fetchOne(params.id, {
          uid: idType === "uid",
          envelope: true,
          flags: true,
          internalDate: true,
          source: true,
        });

        if (!message?.source) {
          return toTextResult("Message not found.", { folder, id: params.id, idType });
        }

        const parsed = await simpleParser(message.source);
        const body = parsed.text?.trim() || parsed.html?.toString().trim() || "";

        return toTextResult(`Read message ${params.id} from ${folder}.`, {
          folder,
          requestedId: params.id,
          idType,
          uid: message.uid,
          subject: parsed.subject ?? message.envelope?.subject ?? "",
          from: formatAddresses(parsed.from?.value ?? message.envelope?.from),
          to: formatAddresses(parsed.to?.value ?? message.envelope?.to),
          cc: formatAddresses(parsed.cc?.value),
          date: parsed.date?.toISOString() ?? message.envelope?.date ?? message.internalDate ?? null,
          messageId: parsed.messageId ?? null,
          attachments: parsed.attachments.map((att) => ({
            filename: att.filename,
            contentType: att.contentType,
            size: att.size,
          })),
          text: body,
        });
      });
    },
  });

  pi.registerTool({
    name: "gmail_send",
    label: "Gmail Send",
    description: "Send an email through Gmail SMTP using the configured app password.",
    parameters: Type.Object({
      to: Type.Union([Type.String(), Type.Array(Type.String())], { description: "Recipient address or list of addresses." }),
      subject: Type.String({ description: "Email subject." }),
      textBody: Type.Optional(Type.String({ description: "Plain-text email body." })),
      htmlBody: Type.Optional(Type.String({ description: "HTML email body." })),
      cc: Type.Optional(Type.Union([Type.String(), Type.Array(Type.String())])),
      bcc: Type.Optional(Type.Union([Type.String(), Type.Array(Type.String())])),
      replyTo: Type.Optional(Type.String({ description: "Reply-To address." })),
    }),
    async execute(_toolCallId, params: SendParams) {
      const config = getConfig();
      const transporter = nodemailer.createTransport({
        host: config.smtpHost,
        port: config.smtpPort,
        secure: true,
        auth: {
          user: config.user,
          pass: config.appPassword,
        },
      });

      const info = await transporter.sendMail({
        from: config.user,
        to: asArray(params.to),
        cc: asArray(params.cc),
        bcc: asArray(params.bcc),
        subject: params.subject,
        text: params.textBody,
        html: params.htmlBody,
        replyTo: params.replyTo,
      });

      return toTextResult("Email sent.", {
        messageId: info.messageId,
        accepted: info.accepted,
        rejected: info.rejected,
        response: info.response,
      });
    },
  });

  pi.registerCommand("gmail-help", {
    description: "Show Gmail extension usage.",
    handler: async (_args, ctx) => {
      ctx.ui.notify("Use /skill:gmail or the gmail_* tools after setting GMAIL_USER and GMAIL_APP_PASSWORD.", "info");
    },
  });
}
