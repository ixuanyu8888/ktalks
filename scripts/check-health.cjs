const fs = require('node:fs');
const h = JSON.parse(fs.readFileSync(0, 'utf8'));
if (h.ok !== true || h.database !== true || h.redis !== true) {
  console.error('健康检查未通过', { api: h.ok, database: h.database, redis: h.redis });
  process.exit(1);
}
console.log('健康检查通过，API、PostgreSQL 和 Redis 均可用。');
