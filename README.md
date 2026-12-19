# Cross-border Decision Cockpit

第 01 步“选品调研”的可视化决策工作台。当前实现包含输入校验、AI 模型配置、Sorftime 数据源配置、结果展示和第 01 步确认门禁。

## 运行预览

需要 Node.js 18 或更高版本。

```bash
npm run dev
```

然后打开 `http://127.0.0.1:4173`。

## 数据连接

实时分析需要在界面中配置：

- Sorftime 接口地址与 Account-SK
- AI 模型名称、API 地址与 API Key

浏览器只调用本地分析代理，由代理负责 Sorftime 鉴权、压缩响应解码和 AI API 请求，避免浏览器跨域导致的 `Failed to fetch`。Sorftime 地址可以填写 `https://cli.sorftime.com/api`，也可以填写 Sorftime 官网地址，系统会自动改用官方 API 网关。

Amazon US 大类会调用 Sorftime `CategoryRequest`，自定义方向会调用 `ProductSearchFromName`。接口要求返回 `Code`/`Data` 结构。Sorftime 返回候选后，即使 AI API 暂时不可用，界面仍会保留真实 ASIN/指标并显示规则初筛；AI 未完成时结论固定为 `NO-GO`，不能确认进入下一步，也不会编造数据。

Sorftime 的 Account-SK 和模型 API Key 只在当前浏览器会话中发送到本机代理，不写入仓库或本地配置文件。正式部署时应将代理放到受控后端，并使用环境变量或密钥管理服务。

“查看演示数据”只用于检查交互和展示，结果会带有演示标记，不能确认进入下一步。
