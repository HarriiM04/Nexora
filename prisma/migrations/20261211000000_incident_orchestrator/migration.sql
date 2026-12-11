-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "severity" TEXT NOT NULL DEFAULT 'P2',
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'OPEN',
ADD COLUMN     "service" TEXT NOT NULL DEFAULT 'api';

-- AlterTable
ALTER TABLE "JobLog" ADD COLUMN     "httpStatus" INTEGER,
ADD COLUMN     "durationMs" INTEGER,
ADD COLUMN     "signature" TEXT;
