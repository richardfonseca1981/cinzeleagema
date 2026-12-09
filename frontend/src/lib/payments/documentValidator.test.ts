import { describe, expect, it } from "vitest";
import { isValidCpf, isValidCnpj, isValidCpfOrCnpj, maskCpfCnpj, onlyDigits } from "./documentValidator";

// Mesmos CPF/CNPJ de teste usados no backend (backend/tests, dígito
// verificador real — não pertencem a ninguém).
const VALID_CPF = "52998224725";
const VALID_CNPJ = "11222333000181";

describe("isValidCpf", () => {
  it("aceita um CPF com dígito verificador válido", () => {
    expect(isValidCpf(VALID_CPF)).toBe(true);
  });

  it("rejeita todos os dígitos iguais", () => {
    expect(isValidCpf("11111111111")).toBe(false);
  });

  it("rejeita dígito verificador errado", () => {
    expect(isValidCpf("52998224726")).toBe(false);
  });

  it("rejeita tamanho diferente de 11", () => {
    expect(isValidCpf("5299822472")).toBe(false);
  });
});

describe("isValidCnpj", () => {
  it("aceita um CNPJ com dígito verificador válido", () => {
    expect(isValidCnpj(VALID_CNPJ)).toBe(true);
  });

  it("rejeita todos os dígitos iguais", () => {
    expect(isValidCnpj("11111111111111")).toBe(false);
  });

  it("rejeita dígito verificador errado", () => {
    expect(isValidCnpj("11222333000182")).toBe(false);
  });
});

describe("isValidCpfOrCnpj", () => {
  it("aceita CPF ou CNPJ válidos, com ou sem máscara", () => {
    expect(isValidCpfOrCnpj(VALID_CPF)).toBe(true);
    expect(isValidCpfOrCnpj("529.982.247-25")).toBe(true);
    expect(isValidCpfOrCnpj(VALID_CNPJ)).toBe(true);
    expect(isValidCpfOrCnpj("11.222.333/0001-81")).toBe(true);
  });

  it("rejeita qualquer outro tamanho", () => {
    expect(isValidCpfOrCnpj("123")).toBe(false);
    expect(isValidCpfOrCnpj("")).toBe(false);
  });
});

describe("maskCpfCnpj", () => {
  it("formata progressivamente como CPF até 11 dígitos", () => {
    expect(maskCpfCnpj("529")).toBe("529");
    expect(maskCpfCnpj("529982")).toBe("529.982");
    expect(maskCpfCnpj("52998224725")).toBe("529.982.247-25");
  });

  it("muda para o formato de CNPJ a partir do 12º dígito", () => {
    expect(maskCpfCnpj("112223330001")).toBe("11.222.333/0001");
    expect(maskCpfCnpj("11222333000181")).toBe("11.222.333/0001-81");
  });

  it("ignora caracteres não numéricos na entrada (colar com máscara)", () => {
    expect(maskCpfCnpj("529.982.247-25")).toBe("529.982.247-25");
  });

  it("nunca passa de 14 dígitos", () => {
    expect(onlyDigits(maskCpfCnpj("112223330001819999")).length).toBe(14);
  });
});
