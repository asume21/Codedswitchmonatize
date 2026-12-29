import { Resend } from 'resend';

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const FROM_EMAIL = process.env.RESEND_FROM_EMAIL || 'CodedSwitch <hello@updates.codedswitch.com>';
const REPLY_TO = 'servicehelp@codedswitch.com';

export async function sendActivationKeyEmail(
  email: string,
  activationKey: string,
  userName?: string
): Promise<boolean> {
  if (!resend) {
    console.log('Email service not configured - RESEND_API_KEY missing');
    return false;
  }

  try {
    const { data, error } = await resend.emails.send({
      from: FROM_EMAIL,
      replyTo: REPLY_TO,
      to: email,
      subject: 'Your CodedSwitch Studio Pro Activation Key',
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="background: linear-gradient(135deg, #7c3aed, #ec4899); padding: 30px; border-radius: 12px; text-align: center;">
            <h1 style="color: white; margin: 0;">CodedSwitch Studio</h1>
            <p style="color: rgba(255,255,255,0.9); margin-top: 10px;">Welcome to Pro!</p>
          </div>
          
          <div style="padding: 30px 0;">
            <p style="color: #333; font-size: 16px;">
              ${userName ? `Hi ${userName},` : 'Hi there,'}
            </p>
            <p style="color: #333; font-size: 16px;">
              Thank you for subscribing to CodedSwitch Studio Pro! Here's your activation key:
            </p>
            
            <div style="background: #f3f4f6; border: 2px dashed #7c3aed; border-radius: 8px; padding: 20px; text-align: center; margin: 20px 0;">
              <code style="font-size: 18px; color: #7c3aed; font-weight: bold; letter-spacing: 1px;">
                ${activationKey}
              </code>
            </div>
            
            <p style="color: #666; font-size: 14px;">
              To activate your Pro features:
            </p>
            <ol style="color: #666; font-size: 14px;">
              <li>Log into CodedSwitch Studio</li>
              <li>Go to Settings or click "Activate Pro"</li>
              <li>Enter your activation key above</li>
            </ol>
            
            <p style="color: #666; font-size: 14px; margin-top: 20px;">
              Keep this key safe - you may need it if you switch devices.
            </p>
          </div>
          
          <div style="border-top: 1px solid #e5e7eb; padding-top: 20px; text-align: center;">
            <p style="color: #999; font-size: 12px;">
              CodedSwitch Studio - AI-Powered Music Creation
            </p>
          </div>
        </div>
      `,
    });

    if (error) {
      console.error('Failed to send activation key email:', error);
      return false;
    }

    console.log(`Activation key email sent, message ID: ${data?.id}`);
    return true;
  } catch (err) {
    console.error('Error sending activation key email:', err);
    return false;
  }
}

export const canSendEmail = (): boolean => resend !== null;

/** `link` is built by us. No name or other typed text goes in: strangers can type in anyone's address. */
export async function sendConfirmEmail(email: string, link: string): Promise<boolean> {
  if (!resend) {
    console.warn('Confirmation email not sent: RESEND_API_KEY missing');
    return false;
  }
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      replyTo: REPLY_TO,
      to: email,
      subject: 'Confirm your email for CodedSwitch',
      text: `Someone made a free CodedSwitch account with this address. If it was you, confirm it here:\n\n${link}\n\nThe link works for 7 days. If it was not you, ignore this email.`,
      html: `<p>Someone made a free CodedSwitch account with this address. If it was you, confirm it here:</p><p><a href="${link}">Confirm my email</a></p><p>The link works for 7 days. If it was not you, ignore this email.</p>`,
    });
    if (error) console.error('Confirmation email failed:', error.name);
    return !error;
  } catch (err) {
    console.error('Confirmation email failed:', err instanceof Error ? err.name : 'unknown');
    return false;
  }
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export interface NewsEmail {
  subject: string;
  /** Plain text; blank lines make paragraphs. */
  text: string;
  postalAddress: string;
  /** The page with the unsubscribe button. */
  stopPage: string;
  /** Mail apps POST here when their own Unsubscribe button is pressed (RFC 8058). */
  stopNow: string;
}

/** Call it through sendNews (lib/newsEmail.ts), which checks that the person wants news. */
export async function sendNewsEmail(email: string, news: NewsEmail): Promise<boolean> {
  if (!resend) return false;
  const why = 'You get this because you asked for CodedSwitch news.';
  const paragraphs = news.text.trim().split(/\n\s*\n/).map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('');
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      replyTo: REPLY_TO,
      to: email,
      subject: news.subject.replace(/\s+/g, ' ').trim().slice(0, 150),
      headers: {
        'List-Unsubscribe': `<${news.stopNow}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
      text: `${news.text.trim()}\n\n--\n${why}\nUnsubscribe: ${news.stopPage}\n${news.postalAddress}`,
      html: `${paragraphs}<hr><p style="font-size:12px;color:#666">${why} <a href="${escapeHtml(news.stopPage)}">Unsubscribe</a><br>${escapeHtml(news.postalAddress)}</p>`,
    });
    if (error) console.error('News email failed:', error.name);
    return !error;
  } catch (err) {
    console.error('News email failed:', err instanceof Error ? err.name : 'unknown');
    return false;
  }
}

/** No typed text goes in: strangers can type in anyone's address. */
export async function sendSignupCode(email: string, code: string): Promise<boolean> {
  if (!resend) return false;
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      replyTo: REPLY_TO,
      to: email,
      subject: `${code} is your CodedSwitch code`,
      text: `Your CodedSwitch sign-up code is ${code}\n\nIt works for 15 minutes. If you did not ask for it, ignore this email and no account will be made.`,
      html: `<p>Your CodedSwitch sign-up code is</p><p style="font-size:32px;font-weight:bold;letter-spacing:6px">${code}</p><p>It works for 15 minutes. If you did not ask for it, ignore this email and no account will be made.</p>`,
    });
    if (error) console.error('Sign-up code failed:', error.name);
    return !error;
  } catch (err) {
    console.error('Sign-up code failed:', err instanceof Error ? err.name : 'unknown');
    return false;
  }
}
