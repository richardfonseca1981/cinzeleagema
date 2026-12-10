import { escapeXmlText } from "./xlsxWorkbook";

export type MlCellValue = { type: "string"; value: string } | { type: "number"; value: number };
export type MlRowValues = Record<string, MlCellValue>; // coluna (ex.: "B", "AA") -> valor

export interface ProductRowInput {
  rowNumber: number;
  values: MlRowValues;
}

export interface WriteRowsResult {
  sheetXml: string;
  sharedStringsXml: string;
}

// A->1, Z->26, AA->27, ... — necessário para reordenar as células de uma
// linha depois de inserir colunas que não existiam (ver comentário no topo
// de xlsxGenerator.ts sobre quais colunas pré-existem em toda linha do
// modelo em branco).
function columnLetterToIndex(letters: string): number {
  let index = 0;
  for (const ch of letters) index = index * 26 + (ch.charCodeAt(0) - 64);
  return index;
}

interface ParsedCell {
  col: string;
  rawXml: string;
}

// Divide o XML interno de uma <row> em células, sem usar regex "greedy" que
// quebraria nas fórmulas com CDATA (contêm "<"/"<>" literais) — mesma
// estratégia usada para inspecionar a fixture manualmente.
function splitRowCells(rowInnerXml: string): ParsedCell[] {
  const starts: number[] = [];
  let searchFrom = 0;
  while (true) {
    const idx = rowInnerXml.indexOf('<c r="', searchFrom);
    if (idx === -1) break;
    starts.push(idx);
    searchFrom = idx + 1;
  }

  const cells: ParsedCell[] = [];
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i];
    const end = i + 1 < starts.length ? starts[i + 1] : rowInnerXml.length;
    const rawXml = rowInnerXml.slice(start, end);
    const colMatch = rawXml.match(/^<c r="([A-Z]+)\d+"/);
    if (!colMatch) continue;
    cells.push({ col: colMatch[1], rawXml });
  }
  return cells;
}

function extractStyleAttr(cellOpenTag: string): string {
  const match = cellOpenTag.match(/\ss="(\d+)"/);
  return match ? ` s="${match[1]}"` : "";
}

function buildCellXml(col: string, rowNumber: number, value: MlCellValue, styleAttr: string): string {
  const ref = `${col}${rowNumber}`;
  if (value.type === "number") {
    return `<c r="${ref}"${styleAttr} t="n"><v>${value.value}</v></c>`;
  }
  return `<c r="${ref}"${styleAttr} t="s"><v>__SHARED_STRING_INDEX__</v></c>`;
}

// Cria um pool de shared strings NOVO para esta geração: reaproveita índices
// só entre valores desta mesma rodada (não procura no pool pré-existente do
// arquivo) — confirmado como o comportamento real aceito pela ML (a fixture
// de 8 peças aceitas tem "Clássico" num índice novo, mesmo já existindo um
// idêntico no pool original da aba oculta "extra info"; e o atributo
// `count` do <sst> só cresce pelo número de strings NOVAS, não pelo total
// de referências — ML não valida esse número com rigor).
class SharedStringPool {
  private readonly newStrings: string[] = [];
  private readonly indexByText = new Map<string, number>();

  constructor(private readonly existingCount: number) {}

  indexFor(text: string): number {
    const cached = this.indexByText.get(text);
    if (cached !== undefined) return cached;
    const index = this.existingCount + this.newStrings.length;
    this.newStrings.push(text);
    this.indexByText.set(text, index);
    return index;
  }

  get added(): readonly string[] {
    return this.newStrings;
  }
}

function appendSharedStrings(sharedStringsXml: string, newStrings: readonly string[]): string {
  if (newStrings.length === 0) return sharedStringsXml;

  const newEntries = newStrings.map((text) => `<si><t xml:space="preserve">${escapeXmlText(text)}</t></si>`).join("");
  const withEntries = sharedStringsXml.replace("</sst>", `${newEntries}</sst>`);

  return withEntries.replace(/<sst([^>]*)count="(\d+)"([^>]*)uniqueCount="(\d+)"/, (_match, pre, count, mid, uniqueCount) => {
    const newCount = Number(count) + newStrings.length;
    const newUniqueCount = Number(uniqueCount) + newStrings.length;
    return `<sst${pre}count="${newCount}"${mid}uniqueCount="${newUniqueCount}"`;
  });
}

export function writeProductRows(
  sheetXml: string,
  sharedStringsXml: string,
  existingSharedStringsCount: number,
  rows: ProductRowInput[]
): WriteRowsResult {
  const pool = new SharedStringPool(existingSharedStringsCount);
  let nextSheetXml = sheetXml;

  for (const { rowNumber, values } of rows) {
    const rowTagMatch = nextSheetXml.match(new RegExp(`<row r="${rowNumber}"[^>]*>`));
    if (!rowTagMatch) {
      throw new Error(`Linha ${rowNumber} não existe no modelo (fora da faixa de linhas pré-construídas)`);
    }
    const rowOpenTag = rowTagMatch[0];
    const rowStart = rowTagMatch.index!;
    const innerStart = rowStart + rowOpenTag.length;
    const closeIdx = nextSheetXml.indexOf("</row>", innerStart);
    const rowInnerXml = nextSheetXml.slice(innerStart, closeIdx);

    const cells = splitRowCells(rowInnerXml);
    const cellByCol = new Map(cells.map((c) => [c.col, c.rawXml]));

    for (const [col, value] of Object.entries(values)) {
      const existingRaw = cellByCol.get(col);
      const styleAttr = existingRaw ? extractStyleAttr(existingRaw) : "";
      let cellXml = buildCellXml(col, rowNumber, value, styleAttr);
      if (value.type === "string") {
        cellXml = cellXml.replace("__SHARED_STRING_INDEX__", String(pool.indexFor(value.value)));
      }
      cellByCol.set(col, cellXml);
    }

    const newInnerXml = Array.from(cellByCol.entries())
      .sort(([a], [b]) => columnLetterToIndex(a) - columnLetterToIndex(b))
      .map(([, xml]) => xml)
      .join("");

    nextSheetXml = nextSheetXml.slice(0, innerStart) + newInnerXml + nextSheetXml.slice(closeIdx);
  }

  const nextSharedStringsXml = appendSharedStrings(sharedStringsXml, pool.added);

  return { sheetXml: nextSheetXml, sharedStringsXml: nextSharedStringsXml };
}
