import fs from "fs";
import path from "path";
import { buildCsv } from "../lib/csv";
import {
  computeShipment,
  getExtraShipmentBoxes,
  getShipmentConfig,
  DEFAULT_BOX_LENGTH_CM,
  DEFAULT_BOX_WIDTH_CM,
  DEFAULT_BOX_HEIGHT_CM,
  DEFAULT_PACKAGING_WEIGHT_G,
  DEFAULT_BOX_G2_LENGTH_CM,
  DEFAULT_BOX_G2_WIDTH_CM,
  DEFAULT_BOX_G2_HEIGHT_CM,
  DEFAULT_BOX_G2_PACKAGING_WEIGHT_G,
  DEFAULT_BOX_G3_LENGTH_CM,
  DEFAULT_BOX_G3_WIDTH_CM,
  DEFAULT_BOX_G3_HEIGHT_CM,
  DEFAULT_BOX_G3_PACKAGING_WEIGHT_G,
  DEFAULT_BOX_G4_LENGTH_CM,
  DEFAULT_BOX_G4_WIDTH_CM,
  DEFAULT_BOX_G4_HEIGHT_CM,
  DEFAULT_BOX_G4_PACKAGING_WEIGHT_G,
  DEFAULT_BOX_EXTRA_MARGIN_CM,
  type ShipmentConfig,
  type ShipmentItem,
} from "../lib/shipping/shipment";
import type { ShippingBox } from "../lib/shipping/types";

// Script de REVISÃO (feat/frete-caixa-por-peca) — sugere as 3 medidas reais
// (comprimento/largura/altura) de cada peça a partir do padrão "(LxWxH cm)"
// no NOME (tolera "x"/"×" e espaços), SEM alterar sizeCm/weightGrams.
//
// Modo padrão: lê o catálogo PÚBLICO (GET /api/products, sem auth) — não
// precisa de DATABASE_URL nem de nenhuma credencial, só gera um CSV de
// revisão em tmp/. Importa lib/prisma.ts só dentro de applyToDatabase(),
// de propósito, pra esse modo nunca exigir banco configurado.
//
// Modo --apply: grava realLengthCm/realWidthCm/realHeightCm no banco
// apontado por DATABASE_URL do AMBIENTE (nunca por argumento de linha de
// comando, nunca impressa) — só onde os 3 campos estão nulos E não há
// divergência entre a maior medida extraída e sizeCm (ver isDivergent).
// Peças divergentes (ex.: C47, C09 — ver investigação em CONTEXT.md) ficam
// de fora, para o admin revisar manualmente.
//
// Uso (a partir de backend/):
//   REVISÃO (padrão, só leitura, não precisa de banco):
//     npm run medidas:sugerir
//     npm run medidas:sugerir -- --base-url=https://cinzeleagema-production.up.railway.app
//   APLICAR (grava no banco; defina DATABASE_URL no ambiente, não aqui):
//     npm run medidas:sugerir -- --apply

const DEFAULT_BASE_URL = "http://localhost:3334";
const DEFAULT_OUTPUT = "tmp/sugestoes-medidas-reais.csv";
const BOM = "﻿";
// Mesma tolerância usada na investigação que encontrou C47/C09 divergentes.
const DIVERGENCE_TOLERANCE_CM = 0.05;

interface PublicProduct {
  id: string;
  sku: string | null;
  name: string | null;
  sizeCm: string;
  weightGrams: string;
  price: string | null;
  active: boolean;
  realLengthCm: string | null;
  realWidthCm: string | null;
  realHeightCm: string | null;
}

export interface ExtractedDims {
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}

// Tolera "x" ou "×", com ou sem espaço ao redor, decimal com vírgula ou ponto.
const DIM_PATTERN = /\(\s*([\d.,]+)\s*[x×]\s*([\d.,]+)\s*[x×]\s*([\d.,]+)\s*cm\s*\)/i;

export function extractDimsFromName(name: string | null | undefined): ExtractedDims | null {
  if (!name) return null;
  const match = name.match(DIM_PATTERN);
  if (!match) return null;

  const [lengthCm, widthCm, heightCm] = [match[1], match[2], match[3]].map((v) => Number(v.replace(",", ".")));
  if (![lengthCm, widthCm, heightCm].every((v) => Number.isFinite(v) && v > 0)) return null;

  return { lengthCm, widthCm, heightCm };
}

// Divergente = a maior das 3 medidas extraídas não bate com sizeCm (dentro
// da tolerância) — ex.: C47 (nome diz 41x50x10, sizeCm gravado é 41, não a
// maior medida real, 50).
export function isDivergent(dims: ExtractedDims, sizeCm: number): boolean {
  const maxDim = Math.max(dims.lengthCm, dims.widthCm, dims.heightCm);
  return Math.abs(maxDim - sizeCm) > DIVERGENCE_TOLERANCE_CM;
}

// "caixa_prevista" (feat/frete-caixa-por-peca, rodada de verificação) — monta
// o MESMO ShipmentConfig que o backend usa (getShipmentConfig/
// getExtraShipmentBoxes de lib/shipping/shipment.ts) a partir de process.env
// diretamente, sem passar por lib/env.ts: esse módulo exige DATABASE_URL
// (zod, sem default) e quebraria a garantia do modo padrão deste script
// (só leitura, catálogo público, sem precisar de banco). Os valores padrão
// usados aqui são os mesmos DEFAULT_BOX_* exportados por shipment.ts.
function numberFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function shipmentConfigFromProcessEnv(): ShipmentConfig {
  const { box, packagingWeightG } = getShipmentConfig({
    SHIPPING_BOX_LENGTH_CM: numberFromEnv("SHIPPING_BOX_LENGTH_CM", DEFAULT_BOX_LENGTH_CM),
    SHIPPING_BOX_WIDTH_CM: numberFromEnv("SHIPPING_BOX_WIDTH_CM", DEFAULT_BOX_WIDTH_CM),
    SHIPPING_BOX_HEIGHT_CM: numberFromEnv("SHIPPING_BOX_HEIGHT_CM", DEFAULT_BOX_HEIGHT_CM),
    SHIPPING_PACKAGING_WEIGHT_G: numberFromEnv("SHIPPING_PACKAGING_WEIGHT_G", DEFAULT_PACKAGING_WEIGHT_G),
  });
  const extraBoxes = getExtraShipmentBoxes({
    SHIPPING_BOX_G2_LENGTH_CM: numberFromEnv("SHIPPING_BOX_G2_LENGTH_CM", DEFAULT_BOX_G2_LENGTH_CM),
    SHIPPING_BOX_G2_WIDTH_CM: numberFromEnv("SHIPPING_BOX_G2_WIDTH_CM", DEFAULT_BOX_G2_WIDTH_CM),
    SHIPPING_BOX_G2_HEIGHT_CM: numberFromEnv("SHIPPING_BOX_G2_HEIGHT_CM", DEFAULT_BOX_G2_HEIGHT_CM),
    SHIPPING_BOX_G2_PACKAGING_WEIGHT_G: numberFromEnv(
      "SHIPPING_BOX_G2_PACKAGING_WEIGHT_G",
      DEFAULT_BOX_G2_PACKAGING_WEIGHT_G
    ),
    SHIPPING_BOX_G3_LENGTH_CM: numberFromEnv("SHIPPING_BOX_G3_LENGTH_CM", DEFAULT_BOX_G3_LENGTH_CM),
    SHIPPING_BOX_G3_WIDTH_CM: numberFromEnv("SHIPPING_BOX_G3_WIDTH_CM", DEFAULT_BOX_G3_WIDTH_CM),
    SHIPPING_BOX_G3_HEIGHT_CM: numberFromEnv("SHIPPING_BOX_G3_HEIGHT_CM", DEFAULT_BOX_G3_HEIGHT_CM),
    SHIPPING_BOX_G3_PACKAGING_WEIGHT_G: numberFromEnv(
      "SHIPPING_BOX_G3_PACKAGING_WEIGHT_G",
      DEFAULT_BOX_G3_PACKAGING_WEIGHT_G
    ),
    SHIPPING_BOX_G4_LENGTH_CM: numberFromEnv("SHIPPING_BOX_G4_LENGTH_CM", DEFAULT_BOX_G4_LENGTH_CM),
    SHIPPING_BOX_G4_WIDTH_CM: numberFromEnv("SHIPPING_BOX_G4_WIDTH_CM", DEFAULT_BOX_G4_WIDTH_CM),
    SHIPPING_BOX_G4_HEIGHT_CM: numberFromEnv("SHIPPING_BOX_G4_HEIGHT_CM", DEFAULT_BOX_G4_HEIGHT_CM),
    SHIPPING_BOX_G4_PACKAGING_WEIGHT_G: numberFromEnv(
      "SHIPPING_BOX_G4_PACKAGING_WEIGHT_G",
      DEFAULT_BOX_G4_PACKAGING_WEIGHT_G
    ),
  });
  return {
    box,
    packagingWeightG,
    extraBoxes,
    extraBoxMarginCm: numberFromEnv("SHIPPING_BOX_EXTRA_MARGIN_CM", DEFAULT_BOX_EXTRA_MARGIN_CM),
  };
}

function sameBox(a: ShippingBox, b: ShippingBox): boolean {
  return a.lengthCm === b.lengthCm && a.widthCm === b.widthCm && a.heightCm === b.heightCm;
}

// Rótulo de cada posição de config.extraBoxes, na mesma ordem em que
// getExtraShipmentBoxes() as monta (G2, G3, G4) — só para exibição no CSV;
// a escolha em si é inteiramente feita por computeShipment.
const EXTRA_BOX_LABELS = ["G2", "G3", "G4"] as const;

export interface BoxPrediction {
  label: "M" | (typeof EXTRA_BOX_LABELS)[number] | "nenhuma";
  chargedWeightG: number | null;
}

// Chama a MESMA função de escolha de caixa do backend (computeShipment),
// como um pedido de 1 peça, quantidade 1, com as 3 medidas EXTRAÍDAS do nome
// (não as gravadas no banco) — reproduz exatamente o que a cotação real faria
// se essas medidas estivessem cadastradas como realLengthCm/WidthCm/HeightCm.
export function predictBox(
  product: { weightGrams: number; sizeCm: number; unitPriceBRL: number },
  dims: ExtractedDims,
  config: ShipmentConfig
): BoxPrediction {
  const item: ShipmentItem = {
    weightGrams: product.weightGrams,
    sizeCm: product.sizeCm,
    quantity: 1,
    unitPriceBRL: product.unitPriceBRL,
    realLengthCm: dims.lengthCm,
    realWidthCm: dims.widthCm,
    realHeightCm: dims.heightCm,
  };
  const result = computeShipment([item], config);
  if (!result.ok) return { label: "nenhuma", chargedWeightG: null };

  const { box: chosenBox } = result.shipment;
  const extraBoxes = config.extraBoxes ?? [];
  let label: BoxPrediction["label"] = "nenhuma";
  if (sameBox(chosenBox, config.box)) {
    label = "M";
  } else {
    const tierIndex = extraBoxes.findIndex((tier) => sameBox(chosenBox, tier.box));
    if (tierIndex >= 0 && EXTRA_BOX_LABELS[tierIndex]) label = EXTRA_BOX_LABELS[tierIndex];
  }

  return { label, chargedWeightG: result.shipment.weightGrams };
}

async function fetchAllProducts(baseUrl: string): Promise<PublicProduct[]> {
  const pageSize = 100;
  let page = 1;
  let all: PublicProduct[] = [];
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const res = await fetch(`${baseUrl}/api/products?page=${page}&pageSize=${pageSize}`);
    if (!res.ok) throw new Error(`Catálogo público respondeu HTTP ${res.status} (${baseUrl})`);
    const json = (await res.json()) as { items: PublicProduct[]; total: number };
    all = all.concat(json.items);
    if (json.items.length === 0 || all.length >= json.total) break;
    page += 1;
  }
  return all;
}

function parseArgs(argv: string[]) {
  const apply = argv.includes("--apply");
  const baseUrlArg = argv.find((a) => a.startsWith("--base-url="));
  const outputArg = argv.find((a) => a.startsWith("--output="));
  return {
    apply,
    baseUrl: baseUrlArg ? baseUrlArg.slice("--base-url=".length) : DEFAULT_BASE_URL,
    output: outputArg ? outputArg.slice("--output=".length) : DEFAULT_OUTPUT,
  };
}

async function generateCsv(baseUrl: string, output: string): Promise<void> {
  const products = await fetchAllProducts(baseUrl);
  const shipmentConfig = shipmentConfigFromProcessEnv();

  const rows: string[][] = [];
  for (const p of products) {
    const dims = extractDimsFromName(p.name);
    if (!dims) continue; // nada pra revisar nesta peça

    const sizeCm = Number(p.sizeCm);
    const divergent = isDivergent(dims, sizeCm);
    const prediction = predictBox(
      { weightGrams: Number(p.weightGrams), sizeCm, unitPriceBRL: Number(p.price ?? 0) },
      dims,
      shipmentConfig
    );
    rows.push([
      p.sku ?? "",
      p.name ?? "",
      dims.lengthCm.toString(),
      dims.widthCm.toString(),
      dims.heightCm.toString(),
      sizeCm.toString(),
      divergent ? "sim" : "não",
      p.active ? "sim" : "não",
      p.realLengthCm ?? "",
      p.realWidthCm ?? "",
      p.realHeightCm ?? "",
      prediction.label,
      prediction.chargedWeightG !== null ? prediction.chargedWeightG.toString() : "",
    ]);
  }

  const header = [
    "sku",
    "nome",
    "medidaExtraidaComprimentoCm",
    "medidaExtraidaLarguraCm",
    "medidaExtraidaAlturaCm",
    "sizeCm",
    "divergente",
    "ativa",
    "realLengthCmAtual",
    "realWidthCmAtual",
    "realHeightCmAtual",
    "caixa_prevista",
    "pesoCobradoPrevistoG",
  ];

  const outputPath = path.resolve(__dirname, "../..", output);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, BOM + buildCsv([header, ...rows]), "utf8");

  const divergentCount = rows.filter((r) => r[6] === "sim").length;
  const boxCounts = rows.reduce<Record<string, number>>((acc, r) => {
    const label = r[11];
    acc[label] = (acc[label] ?? 0) + 1;
    return acc;
  }, {});
  console.log(`${products.length} peça(s) no catálogo (${baseUrl}).`);
  console.log(`${rows.length} com as 3 medidas no nome (${divergentCount} divergente(s) de sizeCm — ficam para revisão manual).`);
  console.log(`caixa_prevista: ${JSON.stringify(boxCounts)}`);
  console.log(`CSV de revisão salvo em: ${outputPath}`);
}

// DATABASE_URL é lida pelo módulo lib/prisma.ts (via lib/env.ts/dotenv) —
// nunca por argumento de linha de comando, nunca impressa aqui. Import
// dinâmico de propósito: o modo padrão (CSV) nunca carrega este módulo nem
// exige banco configurado.
async function applyToDatabase(): Promise<void> {
  const { prisma } = await import("../lib/prisma");

  const products = await prisma.product.findMany({
    select: { id: true, sku: true, name: true, sizeCm: true, realLengthCm: true, realWidthCm: true, realHeightCm: true },
  });

  let updated = 0;
  let skippedAlreadyFilled = 0;
  let skippedDivergent = 0;
  let skippedNoMatch = 0;

  for (const p of products) {
    const dims = extractDimsFromName(p.name);
    if (!dims) {
      skippedNoMatch += 1;
      continue;
    }

    if (p.realLengthCm !== null || p.realWidthCm !== null || p.realHeightCm !== null) {
      skippedAlreadyFilled += 1;
      continue;
    }

    if (isDivergent(dims, Number(p.sizeCm))) {
      skippedDivergent += 1;
      console.warn(
        `  - [${p.sku ?? p.id}] "${p.name}" divergente (maior medida extraída difere de sizeCm=${p.sizeCm}) — deixada para o admin.`
      );
      continue;
    }

    await prisma.product.update({
      where: { id: p.id },
      data: {
        realLengthCm: dims.lengthCm.toFixed(2),
        realWidthCm: dims.widthCm.toFixed(2),
        realHeightCm: dims.heightCm.toFixed(2),
      },
    });
    updated += 1;
  }

  console.log(`\n${updated} peça(s) atualizada(s).`);
  console.log(`${skippedAlreadyFilled} já tinham algum dos 3 campos preenchido (não tocadas).`);
  console.log(`${skippedDivergent} divergente(s) (deixadas para o admin revisar manualmente).`);
  console.log(`${skippedNoMatch} sem as 3 medidas no nome (nada a aplicar).`);

  await prisma.$disconnect();
}

async function main(): Promise<void> {
  const { apply, baseUrl, output } = parseArgs(process.argv.slice(2));

  if (apply) {
    console.log("Modo --apply: gravando no banco (DATABASE_URL do ambiente)...\n");
    await applyToDatabase();
  } else {
    console.log(`Modo revisão (padrão, só leitura): lendo o catálogo público em ${baseUrl}...`);
    await generateCsv(baseUrl, output);
  }
}

// Guarda de execução: só dispara ao rodar o script diretamente (`npm run
// medidas:sugerir`) — importar predictBox/extractDimsFromName/isDivergent em
// teste (ou em outro módulo) nunca deve tentar uma chamada de rede sozinho.
if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
