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

前端会向 Sorftime 接口发送 `CategoryRequest` 请求描述，并要求返回 `Code`/`Data` 结构。真实数据不足、接口报错或模型没有返回结构化 JSON 时，界面会停在 `NO-GO`，不会生成 ASIN。

“查看演示数据”只用于检查交互和展示，结果会带有演示标记，不能确认进入下一步。
