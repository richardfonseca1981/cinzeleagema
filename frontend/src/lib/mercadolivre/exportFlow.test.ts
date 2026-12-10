import { describe, expect, it } from "vitest";
import {
  buildConfirmFieldsPayload,
  fieldsStateFromPreview,
  formatPendencyReasons,
  mergeSuggestionsIntoFields,
  pickReadyProductIds,
} from "./exportFlow";
import type { MlPreviewItem } from "../../types";

function makeItem(overrides: Partial<MlPreviewItem> & { productId: string }): MlPreviewItem {
  return {
    name: "Peça",
    thumbnailUrl: null,
    price: "100",
    color: null,
    gemstoneName: null,
    shape: null,
    cutTreatment: null,
    blocking: false,
    reasons: [],
    ...overrides,
  };
}

describe("pickReadyProductIds", () => {
  it("devolve só os ids sem pendência bloqueante", () => {
    const items = [makeItem({ productId: "p1", blocking: false }), makeItem({ productId: "p2", blocking: true })];
    expect(pickReadyProductIds(items)).toEqual(["p1"]);
  });

  it("lista vazia quando todas têm pendência", () => {
    expect(pickReadyProductIds([makeItem({ productId: "p1", blocking: true })])).toEqual([]);
  });
});

describe("fieldsStateFromPreview", () => {
  it("usa os valores já gravados na peça (não começa vazio se já havia dado)", () => {
    const items = [makeItem({ productId: "p1", color: "Rosa", gemstoneName: "Quartzo rosa", shape: "Esfera", cutTreatment: "Lapidado" })];
    expect(fieldsStateFromPreview(items)).toEqual({
      p1: { color: "Rosa", gemstoneName: "Quartzo rosa", shape: "Esfera", cutTreatment: "Lapidado" },
    });
  });
});

describe("mergeSuggestionsIntoFields", () => {
  it("preenche só os campos vazios, nunca sobrescreve o que o admin já tinha confirmado/editado", () => {
    const current = { p1: { color: "Rosa", gemstoneName: null, shape: null, cutTreatment: null } };
    const suggestions = { p1: { color: "Azul", gemstoneName: "Ametista", shape: "Ponta bruta", cutTreatment: "Lapidado" as const } };

    const result = mergeSuggestionsIntoFields(current, suggestions);

    expect(result.p1).toEqual({ color: "Rosa", gemstoneName: "Ametista", shape: "Ponta bruta", cutTreatment: "Lapidado" });
  });

  it("não muta o objeto 'current' recebido", () => {
    const current = { p1: { color: null, gemstoneName: null, shape: null, cutTreatment: null } };
    mergeSuggestionsIntoFields(current, { p1: { color: "Azul", gemstoneName: null, shape: null, cutTreatment: null } });
    expect(current.p1.color).toBeNull();
  });

  it("peça sem estado anterior (nunca passou pelo preview): cria do zero a partir da sugestão", () => {
    const result = mergeSuggestionsIntoFields({}, { p1: { color: "Verde", gemstoneName: null, shape: null, cutTreatment: null } });
    expect(result.p1).toEqual({ color: "Verde", gemstoneName: null, shape: null, cutTreatment: null });
  });
});

describe("buildConfirmFieldsPayload", () => {
  it("monta um item por productId, na ordem pedida", () => {
    const fields = { p1: { color: "Rosa", gemstoneName: "Ametista", shape: null, cutTreatment: null } };
    expect(buildConfirmFieldsPayload(fields, ["p1"])).toEqual([
      { productId: "p1", color: "Rosa", gemstoneName: "Ametista", shape: null, cutTreatment: null },
    ]);
  });

  it("peça sem estado na grade vira tudo null (nunca quebra)", () => {
    expect(buildConfirmFieldsPayload({}, ["p1"])).toEqual([{ productId: "p1", color: null, gemstoneName: null, shape: null, cutTreatment: null }]);
  });
});

describe("formatPendencyReasons", () => {
  it("junta as mensagens com '; '", () => {
    expect(formatPendencyReasons([{ message: "Sem foto" }, { message: "Sem preço" }])).toBe("Sem foto; Sem preço");
  });

  it("lista vazia vira string vazia", () => {
    expect(formatPendencyReasons([])).toBe("");
  });
});
