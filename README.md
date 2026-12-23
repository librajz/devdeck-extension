# GitPulse

本地 Chrome 新标签页扩展，提供 GitHub 数据看板、分类、收藏、关键词与开发者工具。

## 安装

从 Releases 下载扩展包，解压到固定目录。在 Chrome 的 chrome://extensions/ 开启开发者模式，选择“加载已解压的扩展程序”，选中包含 manifest.json 的目录。也可直接加载本仓库的 extension 目录。

更新时保留原目录和扩展条目，覆盖文件后重新加载。收藏、关键词和设置保留，无需迁移。设置中支持版本检查与 Release 入口。已解压安装不能自动覆盖本地文件，商店分发与自动更新准备见[发布说明](docs/PUBLISHING.md)。

## GitHub Token

可选。在设置 → 数据 → GitHub Token 旁点击“获取方法”。

1. 打开 [Fine-grained token 创建页](https://github.com/settings/personal-access-tokens/new?name=GitPulse&expires_in=30)。
2. 名称填写 GitPulse，设置有效期，Resource owner 选择自己。
3. Repository access 选择 Public repositories，无需私有仓库或写入权限。
4. Generate token，复制进插件并保存。

Token 只存本地、只发给 GitHub API。留空保存会保留已有 Token。不要分享。它提高配额，不能保证搜索完整。

## 数据口径

当前安装包中的 GitHub 榜单仍标记候选范围，不能保证全站日、周、月增量完整。当前没有启用宣称全站完整的事件榜，详见[事件核验与成本](docs/EVENTS-ACTIONS.md)。

真实 GitHub 时间记录、快照净变化和 Trending 有独立来源标记，缺少数据不当作 0。自然日、本周和本月按本地时区边界计算。

## 工具与隐私

IP、时间、二维码、JSON、网速和 Base64 工具共用固定尺寸窗口。文本、文件与工具记录不持久化。IP 和测速使用必要外部服务，详见[隐私说明](docs/PRIVACY.md)。

## 开发与发布

需要 Node.js 22 以上、Python 3.11 以上。

```sh
npm ci --ignore-scripts
npm test
python3 -m unittest discover -s tests -p '*_test.py'
python3 tools/package-extension.py
```

运行包内已包含控件和二维码依赖。仅在修改这些组件时安装可选编译依赖，再运行对应构建脚本。

```sh
npm install --no-save --ignore-scripts react@18.3.1 react-dom@18.3.1 @radix-ui/react-select@2.2.6 esbuild@0.27.3 qrcode@1.5.4 qrcode-reader@1.0.4 fflate@0.7.4
npm run build:controls
npm run build:qr
```

遵循相应依赖许可证。发布标签必须与 manifest 版本一致，Release 工作流会先验证再打包。第三方 Actions 已固定到核对过的提交。

也可从 GitHub Actions → Publish extension release → Run workflow 手动发布，输入与 manifest 对应的标签。

本仓库不包含开发机历史、测试截图、实网 IP、浏览器数据或维护者 Token。所有演示与测试数据均为合成样本。自有源码的开源许可证尚待维护者选择，第三方依赖保留各自许可证。
