import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { env } from '@/config/env';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transporter: Transporter | null = null;

  private getTransporter(): Transporter | null {
    if (this.transporter) return this.transporter;

    const e = env();
    if (!e.smtpHost) return null;

    this.transporter = nodemailer.createTransport({
      host: e.smtpHost,
      port: e.smtpPort,
      secure: e.smtpSecure,
      auth: e.smtpUser ? { user: e.smtpUser, pass: e.smtpPass } : undefined,
    });
    return this.transporter;
  }

  get configured(): boolean {
    return !!env().smtpHost;
  }

  /** Send an email. Returns false (and never throws) when SMTP is unconfigured or the send fails. */
  async sendMail(message: MailMessage): Promise<boolean> {
    const transporter = this.getTransporter();
    if (!transporter) {
      this.logger.warn(`SMTP not configured; skipping email to ${message.to} ("${message.subject}")`);
      return false;
    }

    try {
      await transporter.sendMail({
        from: env().smtpFrom,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      return true;
    } catch (err) {
      this.logger.error(
        `Failed to send email to ${message.to}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }
}
