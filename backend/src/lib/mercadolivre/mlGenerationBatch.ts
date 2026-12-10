import { randomUUID } from "crypto";
import fs from "fs/promises";
import os from "os";
import path from "path";

// Guarda o .xlsx já gerado em DISCO (tmpdir, não em memória — um buffer de
// alguns MB mantido vivo e servido depois por res.end()/res.send() trava a
// resposta em testes com supertest; o mesmo problema não existe streamando
// de um arquivo, e é o padrão já usado por catalogJobs.ts) entre o POST
// /generate (que devolve as peças incluídas/puladas) e o GET
// /generate/:id/download (que baixa de fato). Sem progresso/polling: gerar
// o .xlsx para um lote de peças é sempre síncrono.
const BATCH_TTL_MS = 30 * 60 * 1000;

interface BatchRecord {
  filePath: string;
  includedProductIds: string[];
  ttlTimer: ReturnType<typeof setTimeout>;
}

const batches = new Map<string, BatchRecord>();

export async function storeMlGenerationBatch(buffer: Buffer, includedProductIds: string[]): Promise<string> {
  const id = randomUUID();
  const filePath = path.join(os.tmpdir(), `mercadolivre-export-${id}.xlsx`);
  await fs.writeFile(filePath, buffer);

  const ttlTimer = setTimeout(() => {
    batches.delete(id);
    fs.unlink(filePath).catch(() => {});
  }, BATCH_TTL_MS);
  batches.set(id, { filePath, includedProductIds, ttlTimer });
  return id;
}

export function getMlGenerationBatch(id: string): { filePath: string; includedProductIds: string[] } | null {
  const record = batches.get(id);
  return record ? { filePath: record.filePath, includedProductIds: record.includedProductIds } : null;
}

export function __resetMlGenerationBatchesForTests(): void {
  for (const record of batches.values()) {
    clearTimeout(record.ttlTimer);
    fs.unlink(record.filePath).catch(() => {});
  }
  batches.clear();
}
