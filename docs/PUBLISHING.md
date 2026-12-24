# 发布与更新

## GitHub Release

发布账号及目标仓库为 librajz/gitpulse-extension。按维护者要求，版本固定为 1.0.0，manifest 和 package.json 保持一致，不自动递增。

每次修改完成先运行测试，在本地生成同名 ZIP 和 SHA-256，再提交整理后的公开源码。主分支中运行文件或发布脚本变动会触发 Release 工作流，重新测试和打包，覆盖当前 v1.0.0 Release 的 ZIP、校验文件与说明，不新增版本。发布前确认当前正式 Release 标签及 main 提交，防止覆盖其他版本；同步标签到本次验证的源码。不要把源码 ZIP、研究原始事件或浏览器数据混入扩展包。

也可在 GitHub Actions 中打开 Publish extension release，点击 Run workflow，在主分支输入 v1.0.0，重发当前版本。仅主分支允许替换当前正式版本，草稿和其他标签不能覆盖。发布任务串行执行，落后于当前 main 的任务停止，避免旧包覆盖新包。

插件读取公开的 releases/latest 元信息。打开新标签页或设置时，最多每天自动请求一次。手动检查也保留一分钟间隔并遵守错误冷却与 GitHub 限流。仅缓存一条版本记录，发现新版本时设置按钮显示圆点。不会下载或执行远程代码。

尚无 Release 时显示“尚无正式版本”。草稿与预发布版本不会作为正式更新。提交源码与发布 Release 是两个步骤，本地检查不代表正式安装包已经上线。

## 已解压安装

Chrome 无法让已解压扩展自行覆盖安装目录。查看更新后需下载 Release 包、覆盖原目录并在扩展管理页重新加载。保留目录、Chrome 配置和扩展条目可沿用本地数据。不要卸载后重装或改用新目录。

开发预览版曾使用更大的版本号，首次迁移到正式 1.0.0 需手动下载并覆盖。同版本重发也不会触发版本号更新提示，需从当前 Release 下载并覆盖、重新加载。正式版不会删除收藏和历史观测数据。

## Chrome 应用商店准备

本版的 ZIP 可以作为应用商店上传包。manifest 使用有效的四段以内数字版本、Manifest V3 和本地打包脚本，不添加自托管 update_url。

后续需维护者注册开发者账号、填写隐私披露、上传隐私政策和截图、提交审核。完成商店分发后，由 Chrome 管理自动更新。首次从已解压版本切换到商店版本可能改变扩展 ID，须另做数据导入导出或迁移验证。本轮未提交商店，也未测试跨 ID 数据迁移。

官方边界见 [Chrome 分发说明](https://developer.chrome.com/docs/extensions/how-to/distribute/host-on-linux)及 [runtime 更新 API](https://developer.chrome.com/docs/extensions/reference/api/runtime)。
