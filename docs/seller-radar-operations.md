# 卖家雷达运维手册

本文是内部 MVP 的执行清单。默认状态是 PROVISIONAL，所有外部副作用开关均关闭。不要把“服务能启动”解释为“已达到 READY”。

## 本机使用记录（2026-11-24）

- 本机 Web 地址为 http://127.0.0.1:3000，数据库没有宿主机端口映射。已开启自动采集和模型调用，飞书推送及 IndexNow 保持关闭。
- 后台“模型与评测”中配置了腾讯 TokenHub 连接和 `hy4-flash`，11 个文本任务使用该模型。模型选择保存在数据库中，连接密钥加密后存储，恢复时需要原来的 `SESSION_SECRET`。向量模型未配置，事件候选使用文字相似度。
- 每日模型预算设为 10 元，套餐调用没有填写按量价格，每次调用按至少 0.02 元估算预留。这个数用于限制项目调用次数，不能代表腾讯套餐积分或实际账单。首次导入当天达到预算后，剩余资料等待后续重试。
- 已向使用者说明腾讯 Token Plan 个人版对自动化后台调用的限制，使用者选择继续使用现有套餐。腾讯说明违规使用可能影响套餐或密钥。详见[腾讯云套餐说明](https://cloud.tencent.cn/document/product/1823/130060)。
- 2026-11-24 启用前复验 34 个在用信源，全部通过。项目仍为 PROVISIONAL，正式即时提醒需要真实样本校准与连续运行记录。

查看实时开关和任务状态时，以 `.env`、容器状态与后台为准。

## 1. 固定基线与更新

- 上游远端：upstream。
- 固定基线：9acad0c3d7687d9210c2b7774f83799dfd36734b。
- 禁止自动跟随 main；每月最多做一次人工审查。
- 合并上游前先备份数据库和附件，查看迁移差异，运行本文全部验证，再决定是否合并。

核对命令：

~~~powershell
git remote -v
git rev-parse HEAD
git diff --check
~~~

## 2. 本机凭据

真实凭据只能放在被 Git 忽略的 .credentials/。首次初始化自动生成本机随机密码和签名密钥，拒绝覆盖现有配置，也不输出密钥：

~~~powershell
node scripts/init-env.ts
~~~

文件职责：

| 文件 | 字段 |
|---|---|
| auth.env | ADMIN_PASSWORD、SESSION_SECRET、IMG_PROXY_SIGN_SECRET、SELLER_RADAR_GATE_TOKEN |
| models.env | DASHSCOPE_API_KEY；必要时才填 LLM_API_KEY |
| integrations.env | 飞书测试/正式 webhook、内部应用与登录凭据 |
| collectors.env | V1 保持为空 |
| database.env | POSTGRES_USER、POSTGRES_PASSWORD、POSTGRES_DB、DATABASE_URL、TEST_DATABASE_URL |
| caddy.env | SITE_BASIC_AUTH_HASH、与 auth.env 相同的 gate token |

database.env 中 DATABASE_URL 的 Docker 主机名是 db，例如：

~~~dotenv
POSTGRES_USER=seller_radar
POSTGRES_PASSWORD=<随机密码>
POSTGRES_DB=seller_radar
DATABASE_URL=postgres://seller_radar:<同一个随机密码>@db:5432/seller_radar
TEST_DATABASE_URL=postgres://seller_radar:<同一个随机密码>@db:5432/seller_radar_test
~~~

不要在聊天、工单、日志或 Git 中粘贴实际值。数据库服务没有宿主机端口映射；后端以只读方式挂载 .credentials/。

## 3. 零副作用首次启动

确认 .env 中以下值未改：

~~~dotenv
COLLECT_ENABLED=false
MODEL_CALLS_ENABLED=false
FEISHU_CONTENT_PUSH_ENABLED=false
FEISHU_INTERNAL_ENABLED=false
INDEXNOW_SUBMIT_ENABLED=false
SELLER_IMPACT_FEISHU_MODE=off
SELLER_RADAR_REQUIRE_GATE=false
~~~

启动：

~~~powershell
docker compose config --quiet
docker compose up -d --build
docker compose ps
docker compose logs --tail 200 setup api worker web
~~~

本机只应访问 http://127.0.0.1:3000。检查：

~~~powershell
node scripts/smoke.ts --base http://127.0.0.1:3000
node --env-file=.env modules/seller-impact/scripts/smoke.ts --base http://127.0.0.1:3000
node --env-file=.env modules/seller-impact/scripts/browser-smoke.ts --base http://127.0.0.1:3000
~~~

此阶段只验证迁移、页面、管理员登录和模块路由，不采集、不调模型、不发飞书。浏览器 smoke 需本机已有 Playwright Chromium（项目开发依赖）；只输入虚构标记，并拦截通知提交，不会向运行库写入测试通知。

2026-10-22 本机首次验收时文章与评估为空，采集和模型均已关闭。完整记录见[本地运行验收](../research/2026-10-22-本地运行验收.md)和[后续模型管理验收](../research/2026-11-09-模型配置与启动验收.md)。本机服务的当前状态以 `docker compose ps` 和站点健康检查为准。

## 4. 验证顺序

2026-11-24 在独立 PostgreSQL 17、临时凭据和无外网出口的测试网络中完成后端回归，734 项全部通过。本机 Web 构建通过，浏览器及 Web 测试 50 项通过、1 项按既有 Windows WebKit 条件跳过。临时站点的 30 项 smoke、MCP 契约、管理员登录、影响榜筛选和浏览器脱敏检查均通过。Docker Hub 当次连接超时，测试镜像使用本机已有的依赖层与本次源码。正式提醒仍待样本校准与连续运行记录。

每次影响逻辑、迁移、鉴权或部署配置变更后执行：

~~~powershell
npm ci
npm run typecheck
node --test modules/seller-impact/tests/source-catalog.test.ts
npm run build -w @aihot/web
node --test apps/web/tests/*.test.ts
~~~

首选在 Docker 无外网出口的 validation 私网运行完整数据库套件；不会开放宿主机 5432，也不会把模型或飞书凭据传入测试容器。测试容器单独打开采集/模型开关以运行本地假服务测试；运行站点的 api/worker 开关仍关闭。测试镜像包含 Git 与 PostgreSQL 客户端，使用非 root 用户；其中的 Git 索引只为文件清单断言服务，不代表上游提交历史：

~~~powershell
docker compose --profile test run --rm --build test
~~~

也可以使用本机独立 PostgreSQL 或可创建数据库的测试账号；数据库名必须以 _test 或 _ci 结尾：

~~~powershell
$env:DATABASE_URL = "postgres://<测试账号>:<密码>@127.0.0.1:5432/seller_radar_test"
npm test
~~~

测试环境不得配置真实模型 key 或真实飞书 webhook。卖家影响测试会启动本地假模型和假飞书端点。

## 5. 信源

候选清单在 industry/sources.json，逐源证据在 research/source-validation.json。

~~~powershell
npm run sources:validate
~~~

验收输出必须满足：

- candidates 为 35–50；
- configuredEnabled 至少 30；
- failingEnabled 为 0；
- HOLD 来源保留具体原因，不得静默降级到付费渲染；
- 全部来源保持 site_fulltext=false 和 syndicate_fulltext=false。

当前配置是 50 个候选、34 个启用、16 个 HOLD。2026-11-24 联网复验时，34 个启用信源全部通过；逐源结果见 research/source-validation.json。2026-10-22 加拿大竞争局来源连续两轮复验返回 503，已明确暂停并保留人工转入入口；FTC 与荷兰 ACM 的前次读取异常在复验中恢复。网络状态会变化，迁云前和每月维护时应重跑。

## 6. 分阶段打开采集和模型

先只打开采集：

~~~dotenv
COLLECT_ENABLED=true
MODEL_CALLS_ENABLED=false
~~~

观察 worker 日志、来源失败记录、发布时间/时区/市场和原文链接。连续失败必须进入人工检查；不要把抓取失败当作“没有新闻”。

确认采集稳定后再填写 models.env，并单独打开模型：

~~~dotenv
MODEL_CALLS_ENABLED=true
SELLER_RADAR_MODEL_DAILY_CNY=10
SELLER_IMPACT_FEISHU_MODE=off
~~~

默认配置使用 Qwen Flash 和 text-embedding-v4；后台可添加其他兼容服务并逐任务切换，详见 [模型配置](models.md)。所有模型与向量付费请求（包括 default 模型）都经过回执，共享每日人民币预算与并发预留；达到 10 元估算上限后停止新增调用并产生告警。

自定义模型在后台填写每百万 token 的人民币输入/输出价格；部署预设使用 service_prices 中对应服务和模型的 CNY 价格。未定价的调用按最低每次预留额计入预算，不能视为准确账单。月度服务器预算不超过 200 元，总成本不超过 500 元。

## 7. 私有通知

入口：/admin/seller-impact。

1. 把 Seller Central 通知粘贴到浏览器表单。
2. 浏览器执行规则脱敏并显示预览。
3. 人工检查卖家 ID、Merchant Token、订单/货件/Case ID、邮箱、电话、地址、SKU、ASIN 和姓名。
4. 继续手工编辑，确认后才提交。
5. 在待审核页批准、修正或驳回评估。

原文不应离开浏览器，也没有对应数据库字段。服务器只接收 redactedText。私有通知不得进入公开 RSS、MCP、原生热点榜或公开 /api/v1。

## 8. 影响评分与人工审核

两次独立模型抽取后，每个维度取较低值：

| 维度 | 权重 |
|---|---:|
| 利润与成本 | 30% |
| 账号与合规风险 | 25% |
| 流量与收入 | 15% |
| 库存与运营 | 15% |
| 影响范围 | 15% |

最终优先级 = 影响分 × 75% + 紧迫度 × 25%。紧迫度只由已核实生效日期计算：已生效或 3 天内 100、7 天内 90、14 天内 75、30 天内 60、更晚 40、未知 30。

以下情况必须人工审核且不得即时提醒：

- 任一维度两次评分相差超过 2；
- 适用市场或生效日期冲突，包括一方有日期、另一方未知；
- 缺少支持结论的连续原文证据；
- 只有社区或单一二手消息。

即时提醒还必须同时满足 T1 官方、影响分不低于 80、紧迫度不低于 75 或账号合规项为 5、两次判断一致。提醒指纹包含事件、市场、生效日期、受影响对象和建议动作；只有这些内容实质变化时才允许再次提醒。

## 9. 校准与连续运行

复制样例并扩展为 120 条真实资料：

~~~powershell
New-Item -ItemType Directory -Force .data/seller-impact
Copy-Item industry/seller-impact-calibration.example.jsonl .data/seller-impact/calibration.jsonl
~~~

要求 90 条 development、30 条 holdout。留出集必须覆盖北美、欧洲，并包含至少 10 条高影响 T1 官方材料。

连续运行记录写入 .data/seller-impact/soak.json：

~~~json
{
  "soakDays": 7,
  "duplicateAlerts": 0,
  "secretLeaks": 0,
  "unexplainedBacklog": 0
}
~~~

只有基于真实观察填写后才能运行：

~~~powershell
npm run impact:evaluate
~~~

结果写入 .data/seller-impact/readiness.json。Compose 已把宿主机 .data/seller-impact/ 只读挂载给 API 和 worker；本机评估后运行容器会读取同一份验收记录，不需要把它打进镜像。

READY 需要同时达到：

- 高影响 T1 官方材料召回率 100%；
- 精选准确率至少 90%；
- 市场标签准确率至少 95%；
- 二手来源即时提醒误报为 0；
- 连续运行 7 天且重复提醒、密钥泄露、未解释堆积均为 0。

缺任何一项都保持 PROVISIONAL；验收文件损坏时状态变为 HOLD。

## 10. 飞书

默认：

~~~dotenv
SELLER_IMPACT_FEISHU_MODE=off
~~~

校准期间只允许测试群：

~~~dotenv
SELLER_IMPACT_FEISHU_MODE=test
~~~

测试 webhook 写入 integrations.env。有公开精选时，worker 在当天 08:00 日报落库后发送早报：通常在 08:05，若首轮出刊失败则在 08:30 重试出刊后于 08:35 再检查。若该期没有公开精选，但有已审核私有通知，可独立出“仅含私有通知”的内部早报。均取截至 08:00 的 24 小时窗口及每个目标的最新版本；新版待审或驳回不会恢复旧版审批。撤稿、隔离来源与被替代评估不会进入影响榜或重新投递即时提醒。同日投递按指纹去重，送达状态未知时不自动重发。

live 只有 readiness.json 为 READY 时才能发送，否则程序返回 gated。原生“所有 T1/T1.5 精选推送”保持关闭，不与模块推送并行。

## 11. 迁云

只有 READY 后执行。主机至少 2 核 4 GB，使用 Docker、HTTPS 和 Caddy。

1. 备份本机数据库与附件。
2. 在云主机创建 .env 和 .credentials/，权限仅限部署账号。
3. 生成 Caddy Basic Auth 哈希，写入 caddy.env。
4. 生成高强度随机 gate token，同时写入 auth.env 和 caddy.env。
5. 设置 SITE_DOMAIN、SITE_URL=https://实际域名、TRUST_PROXY=true、SELLER_RADAR_REQUIRE_GATE=true。
6. 运行 docker compose --profile https up -d --build。
7. 验证未通过 Basic Auth 时全站不可访问；通过后管理员写接口仍要求应用会话和 CSRF。
8. 复跑 smoke、管理员鉴权、影响榜筛选和测试群消息。

Web 宿主机端口保持 127.0.0.1:3000，数据库不开放端口。

## 12. 备份与恢复演练

至少备份 PostgreSQL 和 data 卷。恢复演练必须在独立临时数据库/临时卷中完成，不得直接覆盖生产。

2026-10-22 完整测试已执行真实 pg_dump / pg_restore，并在新进程读回恢复的反馈记录和截图字节；附件归档恢复用例也通过。该结果属于本地组件级验证，不能替代下面含真实卖家业务数据、独立服务启动与 smoke 的部署恢复演练。

最低验收：

- pg_dump 能成功生成且非空；
- 在新数据库中恢复后迁移账本、公开内容、私有通知、影响评估和投递记录数量一致；
- data 卷附件可读取；
- 用恢复环境启动 API 和 Web，smoke 通过；
- 记录演练日期、备份标识、恢复耗时与差异。

演练完成前不得把“已有备份”标记为“可恢复”。

## 13. 停止与故障处理

2026-10-22 的 Windows socket 故障在处理运行目录并重新启动 Docker 后恢复。下方步骤适用于日志中出现相同错误的情况。

紧急停止外部副作用时：

~~~dotenv
COLLECT_ENABLED=false
MODEL_CALLS_ENABLED=false
SELLER_IMPACT_FEISHU_MODE=off
FEISHU_CONTENT_PUSH_ENABLED=false
FEISHU_INTERNAL_ENABLED=false
INDEXNOW_SUBMIT_ENABLED=false
~~~

重启 api 和 worker 后核对后台运行记录。飞书 delivery 状态为 unknown 时先人工查群，不自动补发；模型预算熔断后先核对回执和当日费用，不通过提高上限掩盖异常。

Windows 上如果 Docker Desktop 日志报告某个 `.sock` “The file cannot be accessed by the system”，先停止 Docker Desktop，核对日志给出的准确路径。2026-10-21 本机曾通过保留并重命名仅含失效 socket 的运行目录恢复引擎，随后 WSL 异常中断。2026-10-22 新的 `docker-secrets-engine` 带 Encrypted 属性，Windows 拒绝重命名、WSL 无法读取，需要在用户自己的 Windows 会话中处理；不自动解密或修改 ACL。备份目录保留不删，不能把此操作扩展到 Docker 数据目录、镜像、卷或数据库。详细证据见[本地验收记录](../research/2026-10-22-验收续进与阻塞说明.md)。不要执行 factory reset。恢复后先运行 `docker info`，再继续测试。

若首次构建网络超时，可在已经配置本机代理的情况下，对单次构建显式传入 `HTTP_PROXY` / `HTTPS_PROXY` build arg；容器内宿主机地址使用 `host.docker.internal`，不能写 `127.0.0.1`。代理端口按本机实际配置，不写入镜像或全局配置。验收测试容器仍在无外网出口的 validation 私网运行。
