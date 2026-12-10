-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "color" TEXT,
ADD COLUMN     "cutTreatment" TEXT,
ADD COLUMN     "gemstoneName" TEXT,
ADD COLUMN     "mlExportedAt" TIMESTAMP(3),
ADD COLUMN     "mlPauseAlertAt" TIMESTAMP(3),
ADD COLUMN     "shape" TEXT;

-- CreateTable
CREATE TABLE "MlTemplate" (
    "id" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "usedAt" TIMESTAMP(3),
    "r2Key" TEXT NOT NULL,
    "sheetName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MlTemplate_pkey" PRIMARY KEY ("id")
);
