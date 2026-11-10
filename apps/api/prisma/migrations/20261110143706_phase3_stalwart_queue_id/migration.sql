-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "stalwartQueueId" TEXT;

-- CreateIndex
CREATE INDEX "messages_stalwartQueueId_idx" ON "messages"("stalwartQueueId");
