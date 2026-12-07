import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./setup";

// SMTP_* nunca configuradas em produção hoje (ver lib/orderNotification.ts) —
// este teste só confere que, SE um dia forem configuradas para smtp.gmail.com
// (ver CONTEXT.md), a porta certa usa o modo certo: 587 é STARTTLS
// (`secure: false`, Nodemailer negocia TLS depois de conectar em texto puro)
// e 465 é SSL direto (`secure: true`) — inverter isso faz o Gmail recusar a
// conexão. `nodemailer.createTransport` é mockado para nunca abrir conexão
// de rede de verdade; `vi.resetModules()` força `lib/env.ts`/`lib/email.ts`
// a reler `process.env` a cada caso, já que `env` é montado uma vez por
// import do módulo.
const createTransportMock = vi.fn().mockReturnValue({ sendMail: vi.fn().mockResolvedValue(undefined) });

vi.mock("nodemailer", () => ({
  default: { createTransport: createTransportMock },
}));

async function loadEmailModule() {
  vi.resetModules();
  return import("../src/lib/email");
}

describe("lib/email — configuração SMTP", () => {
  beforeEach(() => {
    createTransportMock.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("porta 587 (STARTTLS, padrão de SMTP_PORT e do Gmail): secure=false", async () => {
    vi.stubEnv("SMTP_HOST", "smtp.gmail.com");
    vi.stubEnv("SMTP_PORT", "587");
    vi.stubEnv("SMTP_USER", "loja@gmail.com");
    vi.stubEnv("SMTP_PASSWORD", "senha-de-app");

    const { sendEmail } = await loadEmailModule();
    await sendEmail({ to: "cliente@example.com", subject: "assunto", text: "corpo" });

    expect(createTransportMock).toHaveBeenCalledWith(
      expect.objectContaining({ host: "smtp.gmail.com", port: 587, secure: false })
    );
  });

  it("porta 465 (SSL direto do Gmail): secure=true", async () => {
    vi.stubEnv("SMTP_HOST", "smtp.gmail.com");
    vi.stubEnv("SMTP_PORT", "465");
    vi.stubEnv("SMTP_USER", "loja@gmail.com");
    vi.stubEnv("SMTP_PASSWORD", "senha-de-app");

    const { sendEmail } = await loadEmailModule();
    await sendEmail({ to: "cliente@example.com", subject: "assunto", text: "corpo" });

    expect(createTransportMock).toHaveBeenCalledWith(
      expect.objectContaining({ host: "smtp.gmail.com", port: 465, secure: true })
    );
  });

  it("autenticação usa SMTP_USER/SMTP_PASSWORD e o remetente cai para SMTP_USER quando SMTP_FROM está vazio", async () => {
    vi.stubEnv("SMTP_HOST", "smtp.gmail.com");
    vi.stubEnv("SMTP_PORT", "587");
    vi.stubEnv("SMTP_USER", "loja@gmail.com");
    vi.stubEnv("SMTP_PASSWORD", "senha-de-app");
    vi.stubEnv("SMTP_FROM", "");

    const { sendEmail } = await loadEmailModule();
    await sendEmail({ to: "cliente@example.com", subject: "assunto", text: "corpo" });

    expect(createTransportMock).toHaveBeenCalledWith(
      expect.objectContaining({ auth: { user: "loja@gmail.com", pass: "senha-de-app" } })
    );
    const transporterInstance = createTransportMock.mock.results[0].value as { sendMail: ReturnType<typeof vi.fn> };
    expect(transporterInstance.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ from: "loja@gmail.com", to: "cliente@example.com" })
    );
  });

  it("sem SMTP_HOST/SMTP_USER/SMTP_PASSWORD: isEmailConfigured() é false, sem criar nenhum transporte", async () => {
    vi.stubEnv("SMTP_HOST", "");
    vi.stubEnv("SMTP_USER", "");
    vi.stubEnv("SMTP_PASSWORD", "");

    const { isEmailConfigured } = await loadEmailModule();

    expect(isEmailConfigured()).toBe(false);
    expect(createTransportMock).not.toHaveBeenCalled();
  });
});
