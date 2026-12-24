<div align="center">
  <img src="extension/icons/icon128.png" width="64" height="64" alt="DevDeck 图标">
  <h1>DevDeck</h1>
  <p>将 GitHub 增量榜、RSS、Atom、JSON API、收藏和开发工具组合成自己的 Chrome 工作台。</p>

  [![验证](https://github.com/librajz/devdeck-extension/actions/workflows/ci.yml/badge.svg)](https://github.com/librajz/devdeck-extension/actions/workflows/ci.yml)
  [下载安装包](https://github.com/librajz/devdeck-extension/releases/tag/v1.0.0) · [功能](#功能) · [数据口径](#数据口径) · [开发](#开发) · [反馈](https://github.com/librajz/devdeck-extension/issues)
</div>

![DevDeck 总览](docs/images/overview.png)

*界面图使用离线示例数据，不代表实时排名。*

## 安装

需要 Chrome 110 或更新版本，无需部署服务器。

1. 从 [当前 Release](https://github.com/librajz/devdeck-extension/releases/tag/v1.0.0) 下载 `gitpulse-extension-1.0.0.zip`，解压到固定目录。
2. 打开 `chrome://extensions/`，开启“开发者模式”。
3. 点击“加载已解压的扩展程序”，选择包含 `manifest.json` 的目录。
4. 打开新标签页即可使用。源码安装请选择仓库的 `extension/`。

> [!NOTE]
> 当前固定为 **1.0.0**，修复覆盖同一 Release。更新时下载新包、覆盖原目录，并重新加载原扩展条目；同版本不会触发版本号更新提示。保留原目录和扩展条目可沿用收藏与设置。

## 功能

在总览右上角点 **模板**，选择卡片即可添加。模板包含少数派、IT之家、Hacker News 首页、V2EX、Vue、VS Code、DEV、Hacker News 热度和 Node.js。点击模块右上角的笔形按钮可调整字段、条数和刷新间隔。

浏览模板库不会连接外站。添加后如果站点限制跨域读取，可在模块内选择「允许访问」并核对 Chrome 提示中的域名。移除过的模板可以一键恢复原配置。

![数据源模板](docs/images/templates.png)

在总览右上角点 **自定义**。拖动把手调整顺序，也可用上下按钮或方向键。选中模块后可修改标题、宽度或显示内容。点击「保存」应用布局，「取消」放弃修改。

默认保留数据概览、热门榜单、关注关键词和仓库列表。可添加收藏与快捷工具，六种内置模块各放一份，也能添加多个自定义数据源。移除模块保留原有数据，「恢复默认」只重置布局。工作台按当前浏览器配置保存。

![自定义工作台](docs/images/editor.png)

| 模块 | 可以做什么 |
| --- | --- |
| 公开事件榜 | 切换今日、本周、本月及 Star/Fork，按已采集新增事件排名 |
| [自定义数据源](#接入-rss-和-json-api) | RSS、Atom 和 JSON API，支持字段映射、预览与独立刷新 |
| 关注关键词 | 匹配名称、简介和 Topics，在全部已采集仓库中先筛选再排名；支持全部关键词合并查看 |
| 仓库列表 | 同时查看增量、累计值、简介、语言和趋势；分页、筛选、收藏 |
| 应用与收藏 | Android、iOS、Web、Linux 分类，页内维护自定义规则与收藏夹 |
| 本地工具 | 时间与时间戳、二维码、JSON、Base64；文本和文件转换在本地完成 |
| 网络工具 | 公网地址与 HTTPS 出口信息、IP 查询、网速及延迟测试 |
| 个性设置 | 主题、语言、行距、抓取量、分页与刷新间隔，固定尺寸设置弹框及关于页 |

| JSON 工具箱 | 二维码 |
| --- | --- |
| ![JSON 工具箱](docs/images/json.png) | ![二维码](docs/images/qr.png) |

![设置与关于](docs/images/settings.png)

## 接入 RSS、Atom 和 JSON API

1. 打开「总览 → 自定义」，在「新建数据源」里选择 **RSS / Atom** 或 **JSON API**，填入名称和公开 HTTPS 地址。
2. 点击「测试并预览」。常用字段留空可自动识别，修改映射会复用上次响应。配置多个源时，每个源可单独命名、排序和刷新。
3. 在「展示与刷新」选择列表、卡片或单值指标。可选原序、按时间倒序或按数值倒序。保存后模块加入工作台。
4. 点击卡片上的铅笔继续编辑。移除模块会保留配置，点击「添加模块」可重新加入。彻底删除时在编辑区点垃圾桶，确认后保存。

| 来源 | 列表路径 | 标题 | 链接 | 摘要 | 数值 |
| --- | --- | --- | --- | --- | --- |
| RSS / Atom | 留空 | 留空 | 留空 | 留空 | 可选 |
| 嵌套 JSON | `data.items` | `name` | `url` | `author.name` | `score` |
| 根对象指标 | `$` | 可选 | 可选 | 可选 | `data.count` |

支持 JSON 点路径、数组下标和 XML 子元素、属性，例如 `items[0].name`、`link.@href`。列表内的字段相对于单条记录读取。规则不执行脚本，远端内容仅按文本显示。

![映射 JSON 字段](docs/images/feed-editor.png)

![RSS 列表、JSON 卡片与单值指标](docs/images/feeds-only.png)

每个浏览器配置最多保存 12 个源，单模块显示 1–20 条，指标模式显示一项。最多取响应的前 1,000 条记录参与解析和排序，响应上限 1 MiB。每个源默认 30 分钟刷新，可设为 5–1440 分钟。填 0 表示初次加载后手动刷新。自动刷新受全局开关控制，工作台不可见时暂停定时请求。

请使用可直接返回数据的公开 HTTPS 域名地址。只支持匿名 GET，不跟随重定向，不要填写带有密钥的 URL。允许跨域读取的站点可直接使用。如站点限制跨域读取，可以点击「允许访问」为该域名单独授予 Chrome 站点权限。连接失败也可能来自地址失效、重定向或网络异常，授权不能解决这些问题。

## 数据口径

| 数据 | 统计方式 |
| --- | --- |
| 今日 / 本周 / 本月 | UTC+8 零点 / 周一零点 / 月初，截止时刻以页面标注为准 |
| Star / Fork 增量 | 去重后的公开新增动作数；取消 Star、删除 Fork 不扣减 |
| 累计 Star / Fork | GitHub 仓库元数据中的累计值，独立更新，不用于筛选增量候选 |
| 关键词 | 名称、简介和 Topics 的不区分大小写文本匹配；支持 `topic:rag`、`language:Python`、`repo:owner/name` |
| 小时趋势 | 最近已采集小时的新增动作分布；不伪造历史累计曲线 |
| 总榜、应用和条件筛选 | GitHub 累计查询或候选数据，保留对应来源与部分结果标记 |

关键词事件榜扫描完整的已发布仓库索引后再排序，不从全局前 1,000 名里二次筛选，不使用累计 Star/Fork 下限，也不依赖 GitHub Search 来决定匹配仓库。新增或修改关键词无需维护者调整工作流。

> [!IMPORTANT]
> **“全部已采集仓库”不等于“GitHub 全站完整”。** 数据从[启用时间](events/config.json)开始积累，不补启用前历史。上游可能漏采、迟到或暂停；简介和 Topics 批量补采也有延迟。页面用 `≈`、采集截止时间和元数据待补数量说明范围，不能确认的数据不编造、不拿候选榜补齐。

### 轻量化与资源边界

维护者的 GitHub Actions 流式聚合公开归档，安装者只读取静态 JSON。标准公开 runner，不启用付费云查询、数据库或 CDN。

- 新标签页只加载页面和榜单所需脚本。六个工具首次使用时才加载本地依赖，JSON 与 Base64 共用转换模块。切换工具保留本次弹框内的草稿，关闭后释放资源。
- 相同查询复用正在执行的请求，公开事件数据不携带 GitHub Token。清除缓存后，旧请求不能覆盖新结果。
- 去重和每日计数滚动保留 32 天，状态上限 1 GiB，沿用 9 GiB 缓存安全线。
- 常规榜单单份不超过 2 MiB。关键词索引 gzip 分片，总解压预算 32 MiB；插件按块扫描、最多并发两片，不保存原始索引。
- 插件仅持久化一份有界静态缓存，关键词各周期结果与之共用预算；超限时不持久化额外结果。转换工具输入不持久化。
- 元数据每 10 分钟调度，先补缺失仓库，兼顾六类增量榜和积压队列；每批 50 个仓库、串行间隔 1 秒，每轮最多 5 分钟、每小时自限 400 点，遇到限流自动冷却。调度可能延迟。
- 名称、简介和完整 Topics 一起匹配。待补仓库的真实增量上界低于当前榜单末位时，才确认其不会影响前 N 名；否则保留待补提示。设置“数据”页显示进度和基于实测速度的条件预计时间。

完整流程见[采集说明](docs/EVENTS-COLLECTION.md)和[公开数据核验](docs/EVENTS-FEASIBILITY.md)。

## 可选 GitHub Token

事件榜和关键词静态查询无需 Token。总榜、应用及 GitHub 条件查询可配置 Token 提高配额。

进入“设置 → 数据 → GitHub Token → 获取方法”，或打开 [GitHub Fine-grained token 创建页](https://github.com/settings/personal-access-tokens/new?name=DevDeck&expires_in=30)。选择 Public repositories，无需私有仓库或写入权限。Token 仅存本机，仅发给 GitHub API；提高配额不等于保证搜索完整。

## 隐私

收藏、关键词、设置和快照保存在浏览器本地。事件关键词在本地匹配，不把关键词发送到维护者。GitHub 条件查询会将查询条件发送给 GitHub；网络工具按功能访问固定接口，受系统和 VPN 路由影响。没有账号系统、广告、使用分析、第三方工具嵌入页或远程脚本。

详见[隐私说明](docs/PRIVACY.md)，权限清单见 [manifest.json](extension/manifest.json)。

## 开发

需要 Node.js 22+ 和 Python 3.11+。已打包组件可直接使用，安装插件无需运行以下命令。

```sh
npm ci --ignore-scripts
npm test
python3 -m unittest discover -s tests -p '*_test.py'
python3 tools/package-extension.py --tag v1.0.0
```

产物位于 `dist/`，包含安装 ZIP 和 SHA-256 校验文件。离线界面预览可运行 `node tests/preview.mjs`，再打开生成的 `preview.html`，无需启动本地服务。

```text
extension/   新标签页、后台数据模块与本地工具
events/      事件聚合、仓库元数据及静态索引发布
tests/       模拟外部依赖的逻辑与界面测试
docs/        界面图、数据口径和隐私说明
tools/       组件构建、打包与发布
```

### 扩展模块

工作台在 `extension/workspace.js` 声明内置模块、布局规则和数据依赖。`workspace-editor.js` 仅在打开编辑器时加载。布局保存在独立的本地键中，沿用 GitPulse 的数据命名空间与 GitHub 地址，便于原地更新。

| 改动 | 入口与约定 |
| --- | --- |
| 新工具 | 在 `extension/toolbox.js` 注册唯一 ID、图标、双语名称、本地依赖和面板。面板按需实现 `show`、`hide`、`dispose`，把定时器和请求的清理放在对应生命周期内。 |
| 新数据源 | 在 `extension/core.js` 定义查询计划和独立缓存键，在 `extension/sources.js` 注册工厂及 `query`。GitHub API 通过 `transport.js` 统一排队，匿名数据源单独请求。 |
| 新偏好 | 在 `extension/config.js` 声明默认值、范围及旧字段映射。表单和后台共用校验，读取旧数据时不自动回写。 |

`runtime.js` 提供模块注册和请求复用，`boards.js` 负责页面查询与结果合并，`newtab.js` 负责交互与渲染。所有可执行模块跟随安装包发布，不从远端加载脚本。

主分支中的运行文件或发布脚本变更会触发验证，并覆盖当前 `v1.0.0` 安装包。发布前校验源码提交与当前标签，避免旧任务覆盖新包。详见[发布流程](docs/PUBLISHING.md)与[版本记录](CHANGELOG.md)。

第三方组件的许可证随包保留。项目自有源码的开源许可证尚待维护者选择。
