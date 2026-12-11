import { describe, expect, it } from "vitest";
import { maskDocument } from "../src/lib/orderMasking";

describe("maskDocument", () => {
  it("null permanece null", () => {
    expect(maskDocument(null)).toBeNull();
  });

  it("CPF (11 dígitos): mantém só os 2 últimos", () => {
    expect(maskDocument("12345678901")).toBe("*********01");
  });

  it("CNPJ (14 dígitos): mantém só os 2 últimos", () => {
    expect(maskDocument("12345678000199")).toBe("************99");
  });

  it("string com 2 caracteres ou menos: mascara tudo (sem sobra negativa)", () => {
    expect(maskDocument("1")).toBe("*");
    expect(maskDocument("12")).toBe("**");
  });

  it("string vazia permanece vazia", () => {
    expect(maskDocument("")).toBe("");
  });
});
