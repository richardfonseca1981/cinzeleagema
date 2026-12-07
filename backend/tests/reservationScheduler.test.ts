import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./setup";

vi.mock("../src/lib/reservation/reservationService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/reservation/reservationService")>();
  return { ...actual, expireStaleReservations: vi.fn() };
});

import { prisma } from "../src/lib/prisma";
import { cleanDatabase } from "./helpers";
import * as reservationService from "../src/lib/reservation/reservationService";
import {
  __runReservationSchedulerOnceForTests,
  startReservationScheduler,
  stopReservationScheduler,
} from "../src/lib/reservation/reservationScheduler";

const mockedExpire = vi.mocked(reservationService.expireStaleReservations);

beforeEach(async () => {
  await cleanDatabase();
  mockedExpire.mockReset();
});

afterEach(async () => {
  stopReservationScheduler();
  await cleanDatabase();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("reservationScheduler — rotina não derruba o servidor em caso de erro", () => {
  it("expireStaleReservations lançando: __runReservationSchedulerOnceForTests não propaga o erro, só loga", async () => {
    mockedExpire.mockRejectedValueOnce(new Error("falha simulada no banco"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(__runReservationSchedulerOnceForTests()).resolves.toBeUndefined();

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining("[reservation-scheduler]"),
      expect.any(Error)
    );
  });

  it("execução com sucesso silenciosa (sem nada para expirar) não loga nada", async () => {
    mockedExpire.mockResolvedValueOnce({ reservationsExpired: 0, ordersExpired: 0 });
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    await __runReservationSchedulerOnceForTests();

    expect(consoleLogSpy).not.toHaveBeenCalled();
  });

  it("execução com resultado: loga a contagem", async () => {
    mockedExpire.mockResolvedValueOnce({ reservationsExpired: 2, ordersExpired: 1 });
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    await __runReservationSchedulerOnceForTests();

    expect(consoleLogSpy).toHaveBeenCalledWith(expect.stringContaining("2 reserva(s)"));
  });
});

describe("start/stop", () => {
  it("startReservationScheduler/stopReservationScheduler não lançam e podem ser chamados em sequência sem acumular timers", () => {
    expect(() => {
      startReservationScheduler();
      startReservationScheduler(); // segunda chamada não deve duplicar o timer
      stopReservationScheduler();
      stopReservationScheduler(); // idempotente
    }).not.toThrow();
  });
});
