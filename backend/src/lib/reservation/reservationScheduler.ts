import { expireStaleReservations } from "./reservationService";

// Rotina periódica de limpeza de reservas vencidas (feat/pagamento-reserva).
// Sem framework de agendamento no projeto até hoje (grep confirmou: nenhum
// setInterval/cron de produção existe, só o setTimeout de limpeza de job de
// catálogo em lib/catalog/catalogJobs.ts) — por isso um setInterval simples,
// no mesmo padrão: `.unref()` para nunca manter o processo vivo só por causa
// do timer (relevante em testes/scripts). Só index.ts chama start() (nunca
// app.ts/createApp) — isso já garante que a suíte de testes padrão (que só
// importa createApp) nunca inicia esta rotina sozinha.
//
// Seguro para várias instâncias do backend rodando ao mesmo tempo (Railway
// pode escalar): expireStaleReservations só faz updateMany condicionais e só
// avança Order.status quando o pedido ainda está num estado transicionável —
// uma segunda instância que rode a mesma limpeza um segundo depois só
// encontra 0 linhas para atualizar, sem efeito duplicado.
const INTERVAL_MS = 60_000;

let timer: ReturnType<typeof setInterval> | null = null;
let runInProgress = false;

async function runOnce(now?: Date): Promise<void> {
  if (runInProgress) return; // evita sobrepor execuções se uma rodada atrasar
  runInProgress = true;
  try {
    const result = await expireStaleReservations(now);
    if (result.reservationsExpired > 0 || result.ordersExpired > 0) {
      console.log(
        `[reservation-scheduler] ${result.reservationsExpired} reserva(s) expirada(s), ${result.ordersExpired} pedido(s) movido(s) para "expirado".`
      );
    }
  } catch (err) {
    // Nunca derruba o servidor por causa da limpeza — só loga o erro
    // (nenhum dado pessoal aqui: expireStaleReservations só lida com ids).
    console.error("[reservation-scheduler] Falha ao expirar reservas vencidas:", err);
  } finally {
    runInProgress = false;
  }
}

export function startReservationScheduler(): void {
  if (timer) return; // já rodando, não duplica
  console.log("[reservation-scheduler] iniciado, a cada 60s");
  timer = setInterval(() => void runOnce(), INTERVAL_MS);
  timer.unref?.();
}

export function stopReservationScheduler(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

// Exposto só para teste: roda a limpeza uma vez, fora do intervalo de 1
// minuto, para o teste não precisar esperar o relógio real.
export const __runReservationSchedulerOnceForTests = runOnce;
