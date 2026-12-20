# Cross-border Decision Cockpit

第 01 步“选品调研”的可视化决策工作台。当前实现包含输入校验、AI 模型配置、Sorftime 数据源配置、严格证据链编排、结果展示和第 01 步确认门禁。

## 运行预览

需要 Node.js 18 或更高版本。在项目目录中使用允许访问外网的终端启动，后端需要通过 HTTPS 访问 `cli.sorftime.com:443`。修改 `server.mjs` 后请先停止旧进程，再重新启动。

```bash
npm run dev
```

然后打开 `http://127.0.0.1:4173`，不要直接打开 `index.html`。`http://127.0.0.1:4173/api/health` 仅检查本地服务是否在运行，不能证明 Sorftime 可用。

## 数据连接

实时分析需要在界面中配置：

- Sorftime 接口地址与 Account-SK
- AI 模型名称、API 地址与 API Key

浏览器只调用本地分析代理，由代理负责 Sorftime 鉴权、压缩响应解码和 AI API 请求，避免浏览器跨域导致的 `Failed to fetch`。Sorftime 地址可以填写 `https://cli.sorftime.com/api`，也可以填写 Sorftime 官网地址，系统会自动改用官方 API 网关。

“验证连接”只请求 `CoinQuery` 查询余额，不查询商品或调用模型。请使用 Sorftime 开放平台 API/CLI 服务的 Account-SK，不是 MCP 密钥。更换密钥或地址后需要重新验证。

- **网络异常**：检查运行 Node.js 的终端是否允许联网、DNS、代理和证书。若系统禁止联网，请在允许联网的环境重启服务，刷新页面再验证。
- **认证失败**：检查当前账号的 Account-SK；权限受限时检查对应接口是否已开通和 IP 白名单。
- **已连接 · 额度不足**：账号认证成功，但积分为零或负数。实时分析已暂停，恢复额度或更换账号后重新验证。
- **已连接**：余额为正。实际查询能否成功仍取决于当次所需积分和接口权限；返回 `Code=694` 时需同时检查这两项。

点击“开始第 01 步分析”后，后端按线性顺序执行并保留阶段证据：

1. 通过 `CategorySearchFromName`（必要时）解析真实 Amazon `NodeId`。
2. 调用 `CategoryRequest`、`CategoryProductsReport` 和 `CategoryTrend`，取得类目快照、销量趋势和价格/新品/集中度指标。
3. 用 5 个关键词遍历分页 `KeywordSearchResults`，合并去重，少于 100 个 ASIN 时阻断。
4. 批量调用 `ProductRequest`，记录排除原因并保留 10–20 个真实竞品。
5. 调用 1688 `ProductSearchFromName`（domain `601`）核验报价，调用 `PatentSearchFromKeyword` 做专利风险初判。
6. 按 7 维矩阵和一票否决规则生成门禁结果，再让用户配置的 AI 只解释已取得的证据。

每个阶段都带有 `missing`、`running`、`complete` 或 `blocked` 状态。缺少 100+ ASIN、完整 7 维评分、全费用净利率、供应链报价/ MOQ /交期、专利检索或其他硬证据时，决策固定为 `NO-GO`，不能确认进入下一步，也不会编造数据。页面将模型置信度和证据覆盖率分开显示；`0–1` 置信度会自动转换为百分比。

Sorftime 的 Account-SK 和模型 API Key 只在当前浏览器会话中发送到本机代理，不写入仓库或本地配置文件。正式部署时应将代理放到受控后端，并使用环境变量或密钥管理服务。

“查看演示数据”只用于检查交互和展示，结果会带有演示标记，不能确认进入下一步。

## 测试

运行 `npm test` 测试本地 Sorftime 代理。测试使用模拟的上游响应，不需要真实密钥，也不会消耗积分。
