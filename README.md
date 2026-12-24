# GitPulse

轻量 Chrome 新标签页，集中查看公开事件榜、关键词、应用分类和收藏，内置开发者常用工具。

[下载安装包](https://github.com/librajz/gitpulse-extension/releases/latest) · [版本变更](CHANGELOG.md) · [数据采集](docs/EVENTS-COLLECTION.md) · [隐私说明](docs/PRIVACY.md)

![GitPulse 总览](docs/images/overview.png)

截图使用离线示例数据，展示界面，不代表当前真实排名。

## 安装与更新

下载 Release ZIP，解压到固定目录。在 Chrome 的 `chrome://extensions/` 开启开发者模式，点击“加载已解压的扩展程序”，选择含 `manifest.json` 的目录。源码用户也可直接加载 `extension/`。

更新时覆盖原目录并重新加载原扩展条目，保留收藏与设置。当前固定为 **1.0.0**，修复覆盖当前 Release，同版本重发不触发版本号更新提示，需手动下载替换文件。早期开发预览版的首次迁移也使用上述方式。

## 功能

- 热门榜和总览默认读取维护者 Actions 生成的静态事件结果，切换周期与 Star/Fork 复用一份数据。
- 关键词默认合并查询，原位添加和删除。应用分类在页内管理，收藏不预建文件夹。
- IP、时间、二维码、JSON、测速及 Base64 工具。文本转换在本地完成，工具资源按需加载。

| JSON 工具箱 | 二维码 |
| --- | --- |
| ![JSON 工具箱](docs/images/json.png) | ![二维码样式](docs/images/qr.png) |

![设置](docs/images/settings.png)

## 数据与轻量化

事件从[启用时间](events/config.json)开始累积，不下载启用前的归档。日、周、月采用 UTC+8 的自然周期；启用时尚未采满的周期标记为部分周期。按已采集事件覆盖的全部仓库聚合后排序，没有累计 Star/Fork 下限。

上游公开 Events API 可能漏采，**公开事件榜不承诺 GitHub 全站完整**。新增动作不扣取消 Star 或删除 Fork。事件榜不拿候选快照补齐，尚无事件时显示“采集中”。关键词、语言或分类筛选、应用页保留 GitHub 候选查询；总榜使用 GitHub 累计值。

Actions 流式读取新归档，不保留原始文件或用户资料。计数和去重状态滚动保留 32 天，覆盖 31 天月份。单份状态上限 1 GiB，静态 JSON 上限 2 MiB；缓存保留最近两份及本轮检查点。预算不足或检查点丢失时停止发布，保留旧结果，不切换付费资源。插件只缓存一份静态结果，默认 30 分钟复用；不下载原始事件或数据库。详见[采集与资源边界](docs/EVENTS-COLLECTION.md)。

## 可选 GitHub Token

静态事件榜无需 Token。关键词、应用和累计查询可在“设置 → 数据 → GitHub Token → 获取方法”查看配置步骤。

在 [GitHub 创建 Fine-grained token](https://github.com/settings/personal-access-tokens/new?name=GitPulse&expires_in=30)，选择 Public repositories，无需私有仓库或写入权限。Token 只存本地、只发给 GitHub API，提高配额，不保证搜索完整。

## 开发与发布

需要 Node.js 22+、Python 3.11+。

```sh
npm ci --ignore-scripts
npm test
python3 -m unittest discover -s tests -p '*_test.py'
python3 tools/package-extension.py --tag v1.0.0
```

在 GitHub Actions 中运行 **Publish extension release**，标签需与 manifest 版本一致。组件代码已随扩展打包，无远程脚本。更多说明见[发布流程](docs/PUBLISHING.md)。

仓库不包含开发机历史、个人路径、真实 IP、Token 或浏览器数据。界面与功能测试使用合成数据；公开源核验仅保留汇总。第三方依赖保留许可证，自有代码的开源许可证待维护者选择。
