import { describe, expect, it } from "vitest";
import { computeMlPendency, type MlPendencyProductInput } from "../src/lib/mercadolivre/pendencies";

function makeProduct(overrides: Partial<MlPendencyProductInput> = {}): MlPendencyProductInput {
  return {
    id: "p1",
    name: "Ametista Uruguaia 5ct",
    price: 500,
    color: "Violeta",
    gemstoneName: "Ametista",
    category: { name: "Pedras Brutas" },
    images: [{ url: "https://cdn.example.com/foto.webp" }],
    ...overrides,
  };
}

describe("computeMlPendency", () => {
  it("peça completa, categoria suportada: sem pendência", () => {
    const result = computeMlPendency(makeProduct());
    expect(result.blocking).toBe(false);
    expect(result.reasons).toEqual([]);
  });

  it("categoria não suportada (Homedecor): pendência com o nome da categoria na mensagem", () => {
    const result = computeMlPendency(makeProduct({ category: { name: "Homedecor" } }));
    expect(result.blocking).toBe(true);
    expect(result.reasons).toEqual([{ code: "categoria_nao_suportada", message: "Categoria não suportada (Homedecor)" }]);
  });

  it("sem categoria: pendência 'peça sem categoria', não confunde com nenhuma categoria específica", () => {
    const result = computeMlPendency(makeProduct({ category: null }));
    expect(result.reasons).toEqual([{ code: "categoria_nao_suportada", message: "Categoria não suportada (peça sem categoria)" }]);
  });

  it("categorias suportadas (Pedras Brutas, Pedras Polidas, Big, Formas): nenhuma pendência de categoria", () => {
    for (const name of ["Pedras Brutas", "Pedras Polidas", "Big", "Formas"]) {
      const result = computeMlPendency(makeProduct({ category: { name } }));
      expect(result.reasons.some((r) => r.code === "categoria_nao_suportada")).toBe(false);
    }
  });

  // Regressão: produção tem os nomes de categoria em CAIXA ALTA
  // ("PEDRAS BRUTAS" etc., diferente do Title Case do seed local) — a
  // comparação sensível a maiúsculas marcava essas peças como "categoria
  // não suportada" por engano (ver mlCategoryScope.test.ts para a cobertura
  // direta de isCategorySupportedForMl).
  it("categorias suportadas em CAIXA ALTA (valores reais de produção): nenhuma pendência de categoria", () => {
    for (const name of ["PEDRAS BRUTAS", "PEDRAS POLIDAS", "BIG", "FORMAS"]) {
      const result = computeMlPendency(makeProduct({ category: { name } }));
      expect(result.reasons.some((r) => r.code === "categoria_nao_suportada")).toBe(false);
    }
  });

  it("categoria não suportada em CAIXA ALTA ('HOMEDECOR'): continua bloqueando", () => {
    const result = computeMlPendency(makeProduct({ category: { name: "HOMEDECOR" } }));
    expect(result.reasons).toEqual([{ code: "categoria_nao_suportada", message: "Categoria não suportada (HOMEDECOR)" }]);
  });

  it("sem nome: pendência sem_nome (bloqueia o título, coluna obrigatória)", () => {
    const result = computeMlPendency(makeProduct({ name: null }));
    expect(result.reasons.map((r) => r.code)).toContain("sem_nome");
  });

  it("título > 60 caracteres: pendência titulo_muito_longo com a contagem real", () => {
    const longName = "A".repeat(61);
    const result = computeMlPendency(makeProduct({ name: longName }));
    expect(result.reasons).toContainEqual({ code: "titulo_muito_longo", message: "Título com 61 caracteres (máximo 60)" });
  });

  it("título com exatamente 60 caracteres: sem pendência de tamanho", () => {
    const result = computeMlPendency(makeProduct({ name: "A".repeat(60) }));
    expect(result.reasons.some((r) => r.code === "titulo_muito_longo")).toBe(false);
  });

  it("override de título (edição na pré-visualização) é o que conta para o limite, não o nome cadastrado", () => {
    const result = computeMlPendency(makeProduct({ name: "A".repeat(60) }), { title: "B".repeat(61) });
    expect(result.reasons.map((r) => r.code)).toContain("titulo_muito_longo");
  });

  it("override de título mais curto resolve uma pendência que o nome cadastrado teria", () => {
    const result = computeMlPendency(makeProduct({ name: "A".repeat(61) }), { title: "nome curto" });
    expect(result.reasons.some((r) => r.code === "titulo_muito_longo")).toBe(false);
  });

  it("sem preço: pendência sem_preco", () => {
    const result = computeMlPendency(makeProduct({ price: null }));
    expect(result.reasons.map((r) => r.code)).toContain("sem_preco");
  });

  it("sem cor: pendência sem_cor", () => {
    const result = computeMlPendency(makeProduct({ color: null }));
    expect(result.reasons.map((r) => r.code)).toContain("sem_cor");
  });

  it("sem nome da pedra: pendência sem_pedra", () => {
    const result = computeMlPendency(makeProduct({ gemstoneName: null }));
    expect(result.reasons.map((r) => r.code)).toContain("sem_pedra");
  });

  it("sem foto: pendência sem_foto", () => {
    const result = computeMlPendency(makeProduct({ images: [] }));
    expect(result.reasons.map((r) => r.code)).toContain("sem_foto");
  });

  it("foto com URL http (não https): pendência foto_nao_publica, diferente de sem_foto", () => {
    const result = computeMlPendency(makeProduct({ images: [{ url: "http://cdn.example.com/foto.webp" }] }));
    expect(result.reasons.map((r) => r.code)).toEqual(["foto_nao_publica"]);
  });

  it("múltiplas pendências ao mesmo tempo: todas aparecem, nenhuma mascara a outra", () => {
    const result = computeMlPendency(
      makeProduct({ category: { name: "Acessorios" }, price: null, color: null, gemstoneName: null, images: [] })
    );
    expect(result.reasons.map((r) => r.code).sort()).toEqual(
      ["categoria_nao_suportada", "sem_cor", "sem_foto", "sem_pedra", "sem_preco"].sort()
    );
  });
});
