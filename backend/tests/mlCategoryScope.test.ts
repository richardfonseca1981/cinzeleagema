import { describe, expect, it } from "vitest";
import { isCategorySupportedForMl } from "../src/lib/mercadolivre/categoryScope";

// Regressão de bug real: a tela /admin/mercado-livre marcava peças de
// "PEDRAS BRUTAS"/"PEDRAS POLIDAS" (produção) como "categoria não
// suportada", porque a comparação original era sensível a maiúsculas —
// Category.name é texto livre, editável pelo admin (ver
// categoryAdmin.routes.ts), e produção tem os nomes em caixa alta,
// diferente do valor em Title Case usado no seed local (seedData.ts).
describe("isCategorySupportedForMl — valores reais de produção (caixa alta)", () => {
  it.each(["PEDRAS BRUTAS", "PEDRAS POLIDAS", "BIG", "FORMAS"])("'%s' é suportada", (name) => {
    expect(isCategorySupportedForMl(name)).toBe(true);
  });

  it("'HOMEDECOR' (caixa alta) continua não suportada", () => {
    expect(isCategorySupportedForMl("HOMEDECOR")).toBe(false);
  });
});

describe("isCategorySupportedForMl — Title Case (seed local)", () => {
  it.each(["Pedras Brutas", "Pedras Polidas", "Big", "Formas"])("'%s' é suportada", (name) => {
    expect(isCategorySupportedForMl(name)).toBe(true);
  });

  it.each(["Homedecor", "Acessorios"])("'%s' não é suportada", (name) => {
    expect(isCategorySupportedForMl(name)).toBe(false);
  });
});

describe("isCategorySupportedForMl — normalização (acentos, espaços, caixa mista)", () => {
  it("espaços extras nas pontas e no meio não afetam o resultado", () => {
    expect(isCategorySupportedForMl("  Pedras   Brutas  ")).toBe(true);
  });

  it("caixa mista é aceita (nem tudo maiúsculo, nem tudo minúsculo)", () => {
    expect(isCategorySupportedForMl("pEdRaS bRuTaS")).toBe(true);
    expect(isCategorySupportedForMl("formas")).toBe(true);
  });

  it("acento (NFC ou NFD) não quebra a comparação, mesmo sem acento nenhum na lista oficial", () => {
    // Nenhum dos 4 nomes suportados tem acento — mas uma variação seria
    // digitada com acento por engano (ex.: copiar/colar de outra fonte);
    // a normalização remove o acento dos dois lados antes de comparar.
    expect(isCategorySupportedForMl("Pédras Brutas")).toBe(true);
  });
});

describe("isCategorySupportedForMl — casos de borda", () => {
  it("null/undefined/string vazia: não suportada, sem lançar", () => {
    expect(isCategorySupportedForMl(null)).toBe(false);
    expect(isCategorySupportedForMl(undefined)).toBe(false);
    expect(isCategorySupportedForMl("")).toBe(false);
    expect(isCategorySupportedForMl("   ")).toBe(false);
  });

  it("categoria nova, nunca vista pela lista (ex.: 'Joias'): não suportada, sem lançar", () => {
    expect(isCategorySupportedForMl("Joias")).toBe(false);
    expect(isCategorySupportedForMl("JOIAS")).toBe(false);
  });
});
