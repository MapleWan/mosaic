-- AlterTable
ALTER TABLE "users" ADD COLUMN     "must_change_password" BOOLEAN NOT NULL DEFAULT false;

-- 说明：管理员在后台重置密码时置 true，用户端弹出不可关闭的改密弹窗；
-- 用户自行改密成功后由 API 置回 false。存量用户默认 false，不受影响。
