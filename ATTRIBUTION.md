# 来源与致谢 / Attribution

## 派生关系

本项目「卖家雷达」是基于上游开源项目 **[KKKKhazix/AIHOT](https://github.com/KKKKhazix/AIHOT)** 二次开发而来。

| 项目 | 说明 |
|---|---|
| 上游仓库 | https://github.com/KKKKhazix/AIHOT |
| 派生基线 | 上游提交 `9acad0c3d7687d9210c2b7774f83799dfd36734b` |
| 上游许可证 | MIT License，Copyright (c) 2026 数字生命卡兹克 |
| 本项目改动 | 面向 Amazon 北美与欧洲卖家情报场景改造：新增 `modules/seller-impact/` 卖家影响与行动模块、行业配置（`industry/`）、站点文案与品牌（`site/`）、相关文档与验收记录 |

本项目固定基于上述上游提交改造，不自动跟随上游 main；上游更新按月人工审查、备份并完整测试后再决定是否合并。

## 许可与商标

- 代码沿用仓库根目录的 [MIT License](LICENSE)，上游原始版权声明见 [NOTICE](NOTICE)。
- 上游项目名称 “AIHOT” 与 AIHOT Logo **不在** MIT 许可范围内。本项目对外品牌为「卖家雷达」，不使用 AIHOT 的名称与 Logo；此处提及仅为标注来源与保留上游版权声明，符合 MIT 许可要求。
- 「卖家雷达」不是 Amazon 官方服务，不使用 Amazon Logo。

## 第三方材料

- `assets/og-fonts/`：Noto Sans SC，SIL Open Font License 1.1，见 [assets/og-fonts/LICENSE](assets/og-fonts/LICENSE)。
- `industry/sources.json` 中的演示信源为各发布方的公开订阅源，内容归各发布方所有；站点默认只展示摘要与原文链接。
