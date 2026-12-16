import type { Locale } from '../db/schema.js';

interface Email {
  subject: string;
  html: string;
  text: string;
}

const copy = {
  created: {
    en: {
      subject: 'Your Lifecycle account is ready',
      instructorSubject: 'Your Lifecycle instructor account is ready',
      title: (name: string) => `Hi ${name}, welcome to Lifecycle 🌿`,
      body: (creator: string, email: string) =>
        `${creator} has created your account to chart your cycle with the Billings Ovulation Method. Sign in with ${email} and the password they gave you; you can change it in Settings. If you don't have it, use “Forgot your password?” on the sign-in page.`,
      instructorBody: (creator: string, email: string) =>
        `${creator} has created your Billings Ovulation Method instructor account: you will follow the charts of the people you accompany, chat with them and schedule appointments. Sign in with ${email} and the password they gave you; you can change it in Settings. If you don't have it, use “Forgot your password?” on the sign-in page.`,
      cta: 'Sign in',
      footer: 'If you were not expecting this email, you can ignore it.',
    },
    es: {
      subject: 'Tu cuenta de Lifecycle está lista',
      instructorSubject: 'Tu cuenta de instructor en Lifecycle está lista',
      title: (name: string) => `Hola ${name}, te damos la bienvenida a Lifecycle 🌿`,
      body: (creator: string, email: string) =>
        `${creator} ha creado tu cuenta para registrar tu ciclo con el Método de la Ovulación Billings. Entra con ${email} y la contraseña que te ha facilitado; puedes cambiarla en Ajustes. Si no la tienes, usa «¿Olvidaste tu contraseña?» en la pantalla de acceso.`,
      instructorBody: (creator: string, email: string) =>
        `${creator} ha creado tu cuenta de instructor del Método de la Ovulación Billings: podrás seguir las gráficas de las personas a las que acompañas, hablar con ellas y agendar citas. Entra con ${email} y la contraseña que te ha facilitado; puedes cambiarla en Ajustes. Si no la tienes, usa «¿Olvidaste tu contraseña?» en la pantalla de acceso.`,
      cta: 'Entrar en Lifecycle',
      footer: 'Si no esperabas este correo, puedes ignorarlo.',
    },
  },
  reset: {
    en: {
      subject: 'Reset your Lifecycle password',
      title: (name: string) => `Hi ${name}`,
      body: () => 'We received a request to reset your password. If it was you, click the button below.',
      cta: 'Reset password',
      expires: (m: number) => `This link expires in ${m} minutes. If you did not request it, you can ignore this email.`,
    },
    es: {
      subject: 'Restablece tu contraseña de Lifecycle',
      title: (name: string) => `Hola ${name}`,
      body: () => 'Hemos recibido una solicitud para restablecer tu contraseña. Si has sido tú, pulsa el botón.',
      cta: 'Restablecer contraseña',
      expires: (m: number) => `Este enlace caduca en ${m} minutos. Si no lo has solicitado, ignora este correo.`,
    },
  },
  couple: {
    en: {
      subject: (who: string) => `${who} wants to link their account with yours`,
      title: (name: string) => `Hi ${name}`,
      body: (who: string) => `${who} has sent you a request on Lifecycle to link your accounts: you will both see the same chart and share the chat with the same instructor. Open the app to accept or decline it.`,
      cta: 'See the request',
      footer: 'If you do not know this person, simply decline the request.',
    },
    es: {
      subject: (who: string) => `${who} quiere vincular su cuenta con la tuya`,
      title: (name: string) => `Hola ${name}`,
      body: (who: string) => `${who} te ha enviado una solicitud en Lifecycle para vincular vuestras cuentas: las dos veréis la misma gráfica y compartiréis el chat con el mismo instructor. Abre la app para aceptarla o rechazarla.`,
      cta: 'Ver la solicitud',
      footer: 'Si no conoces a esta persona, simplemente rechaza la solicitud.',
    },
  },
} as const;

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function layout(title: string, body: string, cta: string, url: string, footer: string): string {
  return `<!doctype html>
<html><body style="margin:0;background:#f4f7f8;font-family:Helvetica,Arial,sans-serif;color:#10222b">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:24px;overflow:hidden">
        <tr><td style="background-color:#1e536e;background:linear-gradient(135deg,#1e536e,#2e7f99);padding:28px 32px;color:#fff;font-size:22px;font-weight:bold;letter-spacing:.5px">◐ Lifecycle</td></tr>
        <tr><td style="padding:32px">
          <h1 style="font-size:20px;margin:0 0 12px">${escape(title)}</h1>
          <p style="font-size:15px;line-height:1.6;margin:0 0 28px;color:#3f5560">${escape(body)}</p>
          <a href="${url}" style="display:inline-block;background:#1e536e;color:#fff;text-decoration:none;padding:14px 26px;border-radius:999px;font-weight:bold">${escape(cta)}</a>
          <p style="font-size:12px;color:#566b75;margin:28px 0 0">${escape(footer)}</p>
          <p style="font-size:11px;color:#7d8f98;margin:12px 0 0;word-break:break-all">${url}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

export function accountCreatedEmail(p: { locale: Locale; name: string; creatorName: string; email: string; url: string; instructor?: boolean }): Email {
  const c = copy.created[p.locale];
  const title = c.title(p.name);
  const body = p.instructor ? c.instructorBody(p.creatorName, p.email) : c.body(p.creatorName, p.email);
  return {
    subject: p.instructor ? c.instructorSubject : c.subject,
    html: layout(title, body, c.cta, p.url, c.footer),
    text: `${title}\n\n${body}\n\n${c.cta}: ${p.url}`,
  };
}

export function passwordResetEmail(p: { locale: Locale; name: string; url: string; ttlMinutes: number }): Email {
  const c = copy.reset[p.locale];
  const title = c.title(p.name);
  const body = c.body();
  return {
    subject: c.subject,
    html: layout(title, body, c.cta, p.url, c.expires(p.ttlMinutes)),
    text: `${title}\n\n${body}\n\n${c.cta}: ${p.url}\n\n${c.expires(p.ttlMinutes)}`,
  };
}

export function coupleRequestEmail(p: { locale: Locale; name: string; requesterName: string; url: string }): Email {
  const c = copy.couple[p.locale];
  const title = c.title(p.name);
  const body = c.body(p.requesterName);
  return {
    subject: c.subject(p.requesterName),
    html: layout(title, body, c.cta, p.url, c.footer),
    text: `${title}\n\n${body}\n\n${c.cta}: ${p.url}`,
  };
}
