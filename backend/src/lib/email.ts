import nodemailer from "nodemailer";
import { env } from "./env";

// SMTP genérico (não amarra a um provedor específico — funciona com Resend,
// SendGrid, Gmail etc., todos oferecem um endpoint SMTP). Sem host/usuário/
// senha configurados, `isEmailConfigured()` é false e `sendEmail` não tenta
// enviar nada.
export function isEmailConfigured(): boolean {
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASSWORD);
}

let transporter: nodemailer.Transporter | null = null;
function getTransporter(): nodemailer.Transporter {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
    });
  }
  return transporter;
}

export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
}

// Não verifica `isEmailConfigured()` sozinho — quem chama decide se há algo
// pra enviar (ver lib/orderNotification.ts). Deixa o erro subir para o
// chamador decidir como logar/tratar a falha.
export async function sendEmail(input: SendEmailInput): Promise<void> {
  await getTransporter().sendMail({
    from: env.SMTP_FROM || env.SMTP_USER,
    to: input.to,
    subject: input.subject,
    text: input.text,
  });
}
