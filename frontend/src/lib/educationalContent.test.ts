import { describe, expect, it } from "vitest";
import { resolveEducationalBlocks } from "./educationalContent";

function keys(result: ReturnType<typeof resolveEducationalBlocks>) {
  return { pieceType: result.pieceType?.key ?? null, minerals: result.minerals.map((m) => m.key) };
}

describe("resolveEducationalBlocks", () => {
  it("capela com 3 minerais no nome -> tipo capela + no máximo 2 minerais (os de maior prioridade)", () => {
    const result = resolveEducationalBlocks(
      "Capela de Ametista Escura Extra com Inclusões de Calcita Amarela e Borda de Quartzo (30x22x17 cm)"
    );
    expect(keys(result)).toEqual({ pieceType: "capela", minerals: ["ametista", "calcita"] });
  });

  it("obelisco com quartzo e feldspato/turmalina -> material principal é o 1º mineral citado (quartzo), 2º por prioridade (turmalina antes de feldspato)", () => {
    const result = resolveEducationalBlocks("Obelisco de Quartzo Feldspato com Inclusão de Turmalina Negra");
    expect(keys(result)).toEqual({ pieceType: "obelisco", minerals: ["quartzo-generico", "turmalina"] });
  });

  it("nome só com tipo de peça, sem nenhum mineral reconhecido -> mineral vazio", () => {
    const result = resolveEducationalBlocks("Esfera Âmbar-Avermelhada");
    expect(keys(result)).toEqual({ pieceType: "esfera-ovo", minerals: [] });
  });

  it("nome sem nenhuma keyword conhecida -> tudo vazio (bloco não aparece)", () => {
    const result = resolveEducationalBlocks("Pingente Dourado Liso");
    expect(keys(result)).toEqual({ pieceType: null, minerals: [] });
  });

  it("nome nulo -> tudo vazio, sem lançar erro", () => {
    expect(keys(resolveEducationalBlocks(null))).toEqual({ pieceType: null, minerals: [] });
  });

  it("ignora medida entre parênteses, mas lê mineral mencionado entre parênteses (ex.: composição do pegmatito)", () => {
    const result = resolveEducationalBlocks("Esfera de Pegmatito (feldspato, mica e turmalina negra)");
    expect(result.pieceType?.key).toBe("esfera-ovo");
    expect(result.minerals.map((m) => m.key)).toEqual(expect.arrayContaining(["turmalina", "feldspato-pegmatito"]));
  });

  it("mais específico vence: 'ágata dendrítica' nunca também soma o texto genérico de ágata", () => {
    const result = resolveEducationalBlocks("Obelisco de Ágata Dendrítica com Geodo de Quartzo");
    expect(result.pieceType?.key).toBe("obelisco"); // mais à esquerda que "geodo"
    expect(result.minerals.map((m) => m.key)).not.toContain("agata-generico");
    expect(result.minerals.map((m) => m.key)).toContain("agata-dendritica");
  });

  it("material principal = mineral mais à esquerda no nome (quartzo); 2º = maior prioridade entre os restantes (ametista antes de calcita)", () => {
    const result = resolveEducationalBlocks(
      "Capela de Quartzo Azul Natural Alongada com Inclusões de Calcita Branca e Ametista (54x23x10 cm)"
    );
    expect(keys(result)).toEqual({ pieceType: "capela", minerals: ["quartzo-generico", "ametista"] });
  });

  it("material principal = mineral mais à esquerda no nome (ágata); 2º = maior prioridade entre os restantes (ametista antes de calcita)", () => {
    const result = resolveEducationalBlocks("Geodo de Ágata Azul com Ametista e Calcita");
    expect(keys(result)).toEqual({ pieceType: "geodo", minerals: ["agata-generico", "ametista"] });
  });

  it("'turmalina verde' não aciona o bloco de turmalina (texto aprovado é só para turmalina negra/schorl)", () => {
    const result = resolveEducationalBlocks("Matriz de Quartzo com Turmalina Verde e Lepidolita Roxa");
    expect(keys(result)).toEqual({ pieceType: "ponta-matriz", minerals: ["quartzo-generico", "mica-biotita-lepidolita"] });
  });

  it("quartzo com inclusão específica (fantasma/rutilado/vela/sugar) não duplica com o texto genérico de quartzo", () => {
    const result = resolveEducationalBlocks("Esfera de Quartzo Fantasma de Mil Camadas");
    expect(result.minerals.map((m) => m.key)).toEqual(["quartzo-inclusoes"]);
  });

  it("fumê/morion não duplica com o texto genérico de quartzo", () => {
    const result = resolveEducationalBlocks("Ponta de Fumê Moriom");
    expect(keys(result)).toEqual({ pieceType: "ponta-matriz", minerals: ["fume-morion"] });
  });

  it("esmeralda com biotita/xisto não soma o texto genérico de mica (biotita já explicada no texto da esmeralda)", () => {
    const result = resolveEducationalBlocks("Esmeralda na Biotita de Xisto");
    expect(keys(result)).toEqual({ pieceType: null, minerals: ["esmeralda"] });
  });

  it("escultura com esmeralda/biotita: tipo escultura, mineral só esmeralda", () => {
    const result = resolveEducationalBlocks("Escultura na Biotita de Esmeralda");
    expect(keys(result)).toEqual({ pieceType: "coracao-arvore-chapa-escultura", minerals: ["esmeralda"] });
  });

  it("matriz sozinha (sem outro tipo) vira o tipo 'ponta-matriz'", () => {
    const result = resolveEducationalBlocks("Labradorita em Matriz");
    expect(keys(result)).toEqual({ pieceType: "ponta-matriz", minerals: ["labradorita"] });
  });

  it("mineral sem nenhum tipo de peça no nome -> pieceType vazio", () => {
    const result = resolveEducationalBlocks("Pirita na Base");
    expect(keys(result)).toEqual({ pieceType: null, minerals: ["pirita"] });
  });

  it("tipo 'bruta/polida' só aparece quando não há nenhum outro tipo mais específico no nome", () => {
    const result = resolveEducationalBlocks(
      "Obelisco Esguio de Basalto Preto Natural Polido com Base Metálica Dourada"
    );
    expect(keys(result)).toEqual({ pieceType: "obelisco", minerals: ["basalto"] });
  });

  it("'pedra bruta' sem nenhum outro tipo cai no fallback bruta-polida", () => {
    const result = resolveEducationalBlocks("Pedra Bruta de Ametista");
    expect(keys(result)).toEqual({ pieceType: "bruta-polida", minerals: ["ametista"] });
  });

  describe("amostra de nomes reais", () => {
    it("Esfera de Quartzo Rosa", () => {
      const result = resolveEducationalBlocks("Esfera de Quartzo Rosa");
      expect(keys(result)).toEqual({ pieceType: "esfera-ovo", minerals: ["quartzo-generico"] });
    });

    it("Drusa de Quartzo Vela com Lítio -> 'vela' é inclusão específica, suprime o quartzo genérico", () => {
      const result = resolveEducationalBlocks("Drusa de Quartzo Vela com Lítio");
      expect(keys(result)).toEqual({ pieceType: "drusa", minerals: ["quartzo-inclusoes"] });
    });

    it("Chama de Quartzo Rosa Goiaba -> 'chama' não é tipo de peça reconhecido", () => {
      const result = resolveEducationalBlocks("Chama de Quartzo Rosa Goiaba");
      expect(keys(result)).toEqual({ pieceType: null, minerals: ["quartzo-generico"] });
    });

    it("Obelisco de Pegmatito Gráfico com Granada Natural -> granada não tem texto aprovado (sem keyword própria)", () => {
      const result = resolveEducationalBlocks("Obelisco de Pegmatito Gráfico com Granada Natural");
      expect(keys(result)).toEqual({ pieceType: "obelisco", minerals: ["feldspato-pegmatito"] });
    });

    it("Cianita na base -> 'base' não é tipo de peça reconhecido", () => {
      const result = resolveEducationalBlocks("Cianita na base");
      expect(keys(result)).toEqual({ pieceType: null, minerals: ["cianita"] });
    });

    it("Esfera de Jaspágata Verde Mosqueada com Drusa -> tipo é o mais à esquerda (esfera, antes de drusa)", () => {
      const result = resolveEducationalBlocks("Esfera de Jaspágata Verde Mosqueada com Drusa");
      expect(keys(result)).toEqual({ pieceType: "esfera-ovo", minerals: ["jaspe"] });
    });

    it("Arvore em Ametista", () => {
      const result = resolveEducationalBlocks("Arvore em Ametista");
      expect(keys(result)).toEqual({ pieceType: "coracao-arvore-chapa-escultura", minerals: ["ametista"] });
    });

    it("Coração de Ágata com Calcedônia -> ágata e calcedônia são a mesma entrada (agata-generico)", () => {
      const result = resolveEducationalBlocks("Coração de Ágata com Calcedônia");
      expect(keys(result)).toEqual({ pieceType: "coracao-arvore-chapa-escultura", minerals: ["agata-generico"] });
    });

    it("Esfera de Obsidiana Polida -> tipo primário (esfera) vence o fallback de acabamento (polida)", () => {
      const result = resolveEducationalBlocks("Esfera de Obsidiana Polida");
      expect(keys(result)).toEqual({ pieceType: "esfera-ovo", minerals: ["obsidiana"] });
    });

    it("Obelisco de Turmalina Negra no Feldspato com Quartzo Fumê e Mica -> principal é turmalina (mais à esquerda); 2º por prioridade é feldspato (antes de mica e de fumê); quartzo genérico suprimido por fumê", () => {
      const result = resolveEducationalBlocks("Obelisco de Turmalina Negra no Feldspato com Quartzo Fumê e Mica");
      expect(keys(result)).toEqual({ pieceType: "obelisco", minerals: ["turmalina", "feldspato-pegmatito"] });
    });
  });
});
