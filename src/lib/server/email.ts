// Sends transactional email (sign-in codes) through the provider set in the
// Worker's settings: EMAIL_PROVIDER "resend" or "brevo", EMAIL_API_KEY (a
// Worker secret) and EMAIL_FROM ("Framore <hello@yourdomain.com>").
// Until a provider is set, local development prints the email to the
// terminal; the live site says email sign-in isn't set up yet.

export interface EmailEnv {
  EMAIL_PROVIDER?: string;
  EMAIL_API_KEY?: string;
  EMAIL_FROM?: string;
}

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export class EmailNotConfigured extends Error {}

/** True when sign-in codes can be emailed (always in local development, where they're printed). */
export const emailReady = (env: EmailEnv, dev = false) => dev || !!(env.EMAIL_PROVIDER && env.EMAIL_API_KEY && env.EMAIL_FROM);

/** "Framore <hello@x.com>" → { name: 'Framore', email: 'hello@x.com' } */
function parseFrom(from: string): { name: string; email: string } {
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
  return m ? { name: m[1].replace(/^"|"$/g, ''), email: m[2] } : { name: '', email: from.trim() };
}

export async function sendEmail(env: EmailEnv, mail: Email, dev = false): Promise<'sent' | 'logged'> {
  const provider = (env.EMAIL_PROVIDER || '').toLowerCase();
  if (!provider || !env.EMAIL_API_KEY || !env.EMAIL_FROM) {
    if (dev) {
      console.log(`\n[email, not sent: no provider set] To: ${mail.to}\nSubject: ${mail.subject}\n${mail.text}\n`);
      return 'logged';
    }
    throw new EmailNotConfigured('Email sign-in is not set up yet.');
  }
  let res: Response;
  if (provider === 'resend') {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.EMAIL_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
    });
  } else if (provider === 'brevo') {
    const from = parseFrom(env.EMAIL_FROM);
    res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': env.EMAIL_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sender: { email: from.email, ...(from.name ? { name: from.name } : {}) },
        to: [{ email: mail.to }],
        subject: mail.subject,
        textContent: mail.text,
        htmlContent: mail.html,
      }),
    });
  } else {
    throw new EmailNotConfigured(`Unknown EMAIL_PROVIDER "${provider}"`);
  }
  if (!res.ok) {
    console.error('[email] send failed', provider, res.status, (await res.text().catch(() => '')).slice(0, 300));
    throw new Error('We could not send the email. Please try again in a minute.');
  }
  return 'sent';
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The sign-in code email. */
export function codeEmail(brand: string, code: string, to: string): Email {
  return {
    to,
    subject: `${code} is your ${brand} sign-in code`,
    text: `Your ${brand} sign-in code is ${code}\n\nIt works for 10 minutes. If you didn't ask for it, you can ignore this email.`,
    html: `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:420px;margin:0 auto;padding:24px;color:#1b2235">
  <p style="font-size:16px;margin:0 0 12px">Your ${esc(brand)} sign-in code is</p>
  <p style="font-size:34px;font-weight:700;letter-spacing:6px;margin:0 0 16px">${esc(code)}</p>
  <p style="font-size:14px;color:#555;margin:0">It works for 10 minutes. If you didn't ask for it, you can ignore this email.</p>
</div>`,
  };
}
