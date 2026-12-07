import { describe, expect, it } from "vitest";
import type { OrderStatus } from "@prisma/client";
import { assertTransition, canTransition, InvalidOrderTransitionError, isTerminalStatus } from "../src/lib/orderStatus";

const ALL_STATUSES: OrderStatus[] = [
  "criado",
  "aguardando_pagamento",
  "pago",
  "enviado",
  "entregue",
  "expirado",
  "cancelado",
  "reembolsado",
];

const VALID_TRANSITIONS: Array<[OrderStatus, OrderStatus]> = [
  ["criado", "aguardando_pagamento"],
  ["criado", "expirado"],
  ["criado", "cancelado"],
  ["aguardando_pagamento", "pago"],
  ["aguardando_pagamento", "expirado"],
  ["aguardando_pagamento", "cancelado"],
  ["pago", "enviado"],
  ["pago", "reembolsado"],
  ["enviado", "entregue"],
];

describe("canTransition — transições válidas", () => {
  it.each(VALID_TRANSITIONS)("permite %s -> %s", (from, to) => {
    expect(canTransition(from, to)).toBe(true);
  });
});

describe("canTransition — transições inválidas (amostra representativa)", () => {
  const invalid: Array<[OrderStatus, OrderStatus]> = [
    ["criado", "pago"], // não pode pular aguardando_pagamento
    ["criado", "enviado"],
    ["criado", "entregue"],
    ["criado", "reembolsado"],
    ["aguardando_pagamento", "enviado"], // não pode pular pago
    ["aguardando_pagamento", "reembolsado"],
    ["pago", "cancelado"], // depois de pago só reembolso desfaz, nunca cancelado
    ["pago", "criado"], // nunca volta
    ["pago", "aguardando_pagamento"],
    ["enviado", "reembolsado"], // pendência — ver comentário em orderStatus.ts
    ["enviado", "pago"],
    ["enviado", "cancelado"],
    ["entregue", "reembolsado"], // pendência — ver comentário em orderStatus.ts
    ["entregue", "enviado"],
    ["expirado", "criado"], // estados terminais nunca saem
    ["expirado", "aguardando_pagamento"],
    ["cancelado", "criado"],
    ["cancelado", "aguardando_pagamento"],
    ["reembolsado", "pago"],
    ["reembolsado", "criado"],
  ];

  it.each(invalid)("não permite %s -> %s", (from, to) => {
    expect(canTransition(from, to)).toBe(false);
  });

  it("nenhum estado transiciona para si mesmo", () => {
    for (const status of ALL_STATUSES) {
      expect(canTransition(status, status)).toBe(false);
    }
  });
});

describe("assertTransition", () => {
  it("não lança para uma transição válida", () => {
    expect(() => assertTransition("criado", "aguardando_pagamento")).not.toThrow();
  });

  it("lança InvalidOrderTransitionError para uma transição inválida, com from/to corretos", () => {
    expect(() => assertTransition("entregue", "pago")).toThrow(InvalidOrderTransitionError);
    try {
      assertTransition("entregue", "pago");
      throw new Error("deveria ter lançado");
    } catch (err) {
      expect(err).toBeInstanceOf(InvalidOrderTransitionError);
      const typed = err as InvalidOrderTransitionError;
      expect(typed.from).toBe("entregue");
      expect(typed.to).toBe("pago");
      expect(typed.message).toContain("entregue");
      expect(typed.message).toContain("pago");
    }
  });
});

describe("isTerminalStatus", () => {
  it.each(["entregue", "expirado", "cancelado", "reembolsado"] as OrderStatus[])("%s é terminal", (status) => {
    expect(isTerminalStatus(status)).toBe(true);
  });

  it.each(["criado", "aguardando_pagamento", "pago", "enviado"] as OrderStatus[])("%s NÃO é terminal", (status) => {
    expect(isTerminalStatus(status)).toBe(false);
  });
});

describe("cobertura completa da tabela", () => {
  it("todo estado tem uma entrada na tabela de transições (sem lançar para nenhum par)", () => {
    for (const from of ALL_STATUSES) {
      for (const to of ALL_STATUSES) {
        expect(() => canTransition(from, to)).not.toThrow();
      }
    }
  });
});
