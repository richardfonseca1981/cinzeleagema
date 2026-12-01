-- Migration aditiva: 3 colunas novas, nullable, sem default diferente de
-- NULL. Nenhuma coluna/tabela existente é alterada, renomeada ou removida.

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "realHeightCm" DECIMAL(10,2),
ADD COLUMN     "realLengthCm" DECIMAL(10,2),
ADD COLUMN     "realWidthCm" DECIMAL(10,2);
