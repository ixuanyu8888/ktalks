#!/bin/bash
# ============================================================
# 开聊口语 · 本地数据库一键启动 + 初始化
# 用法：在项目根目录执行  bash scripts/db-setup.sh
# 作用：启动 PostgreSQL 与 Redis → 创建 ktalk 数据库 → 建表 → 导入初始数据
# ============================================================
set -e
cd "$(dirname "$0")/.."

PG_BIN="/opt/homebrew/opt/postgresql@16/bin"

echo "▶ 1/4 启动 PostgreSQL 与 Redis ..."
if ! command -v brew >/dev/null 2>&1; then
  echo "❌ 没有检测到 Homebrew，请先安装 Homebrew，或改用 Docker（docker compose up -d）"; exit 1
fi
brew list postgresql@16 >/dev/null 2>&1 || brew install postgresql@16
brew list redis >/dev/null 2>&1 || brew install redis
brew services start postgresql@16 >/dev/null
brew services start redis >/dev/null

for i in $(seq 1 20); do
  "$PG_BIN/pg_isready" -h localhost -q && break
  sleep 1
done

echo "▶ 2/4 创建 ktalk 数据库账号与数据库（已存在则跳过）..."
"$PG_BIN/psql" -h localhost -d postgres -v ON_ERROR_STOP=1 -q <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ktalk') THEN
    CREATE ROLE ktalk LOGIN PASSWORD 'ktalk_dev_2026' CREATEDB;
  END IF;
END $$;
SQL
"$PG_BIN/psql" -h localhost -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='ktalk'" | grep -q 1 \
  || "$PG_BIN/createdb" -h localhost -O ktalk ktalk

cd server
[ -f .env ] || cp .env.example .env

echo "▶ 3/4 建表（按 prisma/schema.prisma 同步数据库结构）..."
npx prisma migrate deploy

echo "▶ 4/4 导入初始数据（30 位好友 + 每日单词/句型/阅读）..."
npm run db:seed

echo ""
echo "✅ 数据库已就绪！"
