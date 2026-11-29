![项目 banner](banner.png)

# 卖家雷达

Amazon 北美与欧洲卖家情报内部站：采集公开来源，用中文归纳变化，保留行业热度榜，并按经营影响与紧迫度生成卖家行动排序。

> **上游与来源**：本项目是基于开源项目 [KKKKhazix/AIHOT](https://github.com/KKKKhazix/AIHOT)（MIT License）二次开发而来，站点品牌“卖家雷达”与上游项目及其 Logo 无关。完整派生关系与版权声明见 [ATTRIBUTION.md](ATTRIBUTION.md)。

> 当前状态：**PROVISIONAL**。尚未完成 120 条真实样本校准与本地连续 7 天稳定运行，因此正式即时提醒和迁云均保持关闭。

卖家雷达不是 Amazon 官方服务，不使用 Amazon Logo，也不登录 Seller Central、保存 Amazon Cookie 或修改任何卖家账号数据。

## MVP 范围

- 市场：美国、加拿大、墨西哥、英国、德国、法国、意大利、西班牙、荷兰、瑞典、波兰、比利时，以及 NA/EU/GLOBAL。
- 分类：平台政策与账号、费用与物流、广告与流量、Listing 与品牌、合规与税务、市场与工具。
- 双榜：框架原生行业热度榜，以及 /impact 卖家影响/行动榜。
- 信源：50 个候选源；当前配置启用 34 个，16 个因登录、动态渲染、HTTP 错误、超时或内容不稳定处于 HOLD。逐源结果和验证时间见 research/source-validation.json。
- 模型：后台“模型与评测”可添加 OpenAI 兼容服务、文本/图片理解模型和向量模型，并逐任务分配；原有百炼配置保留为部署默认。见 [模型配置](docs/models.md)。
- 出刊：北京时间每天 08:00 生成早报；仅满足严格门槛的 T1 官方重大变化才有资格即时提醒。
- 私有通知：只允许在浏览器端脱敏后提交，只进入内部影响榜与早报，不进入公开 RSS、MCP、原生热点榜或公开 API。

完整边界见[调研与基线审计](research/2026-10-05-AIHOT亚马逊热点站-调研报告.md)。历史验收见[本地运行验收](research/2026-10-22-本地运行验收.md)和[模型管理验收](research/2026-11-09-模型配置与启动验收.md)。在项目目录运行 `docker compose ps` 可查看本机服务当前状态，启动步骤见[卖家雷达运维手册](docs/seller-radar-operations.md)。

## 安全启动

需要 Node.js 24、Docker Desktop 与 Docker Compose。

~~~powershell
node scripts/init-env.ts
~~~

初始化会生成本机随机数据库密码、管理员密码与签名密钥，拒绝覆盖现有配置，也不输出密钥。管理员密码只在本机查看 .credentials/auth.env。后续只在本机编辑 .credentials/：

- .credentials/database.env：已生成数据库密码、DATABASE_URL 和 TEST_DATABASE_URL；
- .credentials/auth.env：管理员密码、会话签名和图片代理签名；
- .credentials/models.env：部署默认模型的凭据；也可在后台添加独立服务连接。

首次启动必须保留：

~~~dotenv
COLLECT_ENABLED=false
MODEL_CALLS_ENABLED=false
SELLER_IMPACT_FEISHU_MODE=off
~~~

然后运行：

~~~powershell
docker compose up -d --build
~~~

本机入口为 <http://127.0.0.1:3000>，后台为 /admin，卖家影响榜为 /impact。数据库没有宿主机端口映射。

## 验证

~~~powershell
npm ci
npm run typecheck
node --test modules/seller-impact/tests/source-catalog.test.ts
npm run build -w @aihot/web
node --test apps/web/tests/*.test.ts
~~~

上面的信源检查使用本地模拟服务。需要重新探测真实信源时，单独运行 `npm run sources:validate`，结果会更新到 `research/source-validation.json`。

数据库测试要求一个名称以 _test 或 _ci 结尾、且测试账号可以创建数据库的 PostgreSQL 连接：

~~~powershell
docker compose --profile test run --rm --build test

# 或使用本机独立 PostgreSQL：
$env:DATABASE_URL = "postgres://127.0.0.1:5432/seller_radar_test"
npm test
~~~

站点启动后运行：

~~~powershell
node scripts/smoke.ts --base http://127.0.0.1:3000
node --env-file=.env modules/seller-impact/scripts/smoke.ts --base http://127.0.0.1:3000
node --env-file=.env modules/seller-impact/scripts/browser-smoke.ts --base http://127.0.0.1:3000
~~~

站点启动保持采集、模型和飞书关闭。Docker 测试容器在无外网出口的私网里打开采集/模型开关，只连接本地假模型、假向量服务和假飞书端点。

## 校准与 READY

将 120 条真实标注保存为 .data/seller-impact/calibration.jsonl，格式参考 industry/seller-impact-calibration.example.jsonl，再运行：

~~~powershell
npm run impact:evaluate
~~~

程序把结果写入 .data/seller-impact/readiness.json。只有同时满足以下条件才可转为 READY：

- 90 条开发集、30 条留出集，留出集覆盖北美、欧洲和至少 10 条高影响 T1 官方材料；
- 高影响 T1 官方材料召回率 100%；
- 精选准确率不低于 90%；
- 市场标签准确率不低于 95%；
- 即时提醒测试无二手消息误报；
- 本地连续运行 7 天，无重复提醒、密钥泄露或未解释任务堆积。

在此之前，live 飞书模式会被程序拒绝。

## 目录

| 路径 | 内容 |
|---|---|
| industry/ | 分类、主题、50 个候选源、筛选与写作提示词 |
| site/ | 卖家雷达站点文案、品牌、模型与模块注册 |
| modules/seller-impact/ | 影响评分、审核、私有通知、提醒与页面 |
| research/ | 基线审计和逐源验证证据 |
| docs/seller-radar-operations.md | 本机运行、校准、提醒、迁云和备份操作 |

## 上游与许可

本项目固定基于上游仓库 [KKKKhazix/AIHOT](https://github.com/KKKKhazix/AIHOT) 的提交 9acad0c3d7687d9210c2b7774f83799dfd36734b 改造，不自动跟随 main。上游更新按月人工审查、备份并完整测试后再决定是否合并。

代码遵循仓库中的 [MIT License](LICENSE)。站名“卖家雷达”和本项目品牌图形不代表 Amazon，也不代表上游项目。
