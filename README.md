# clash-chain-auto-switch

[简体中文](#简体中文) · [English](#english)

## 简体中文

Clash Verge Rev 全局扩展脚本：以机场节点作为前置入口，通过住宅 SOCKS5 访问目标网站，支持入口自动优选、手动选择和可开关的诊断日志。

脚本文件：[clash-chain-auto-switch.js](./clash-chain-auto-switch.js)。

### 连接路径与功能

```text
你的电脑
  → 🔗 前置节点选择
      → 🔗 前置节点 (自动优选)，或手动指定的机场节点
  → 🏠 静态住宅 IP - 链式
  → 目标网站
```

住宅代理通过 `dialer-proxy` 指向前置选择组，实际网络连接依次经过机场和住宅代理。对走这条链路的请求，目标网站通常看到住宅服务的出口 IP。出口是否固定取决于服务商配置；脚本不会将轮换代理变成静态 IP。

脚本会创建两个前置策略组，将住宅节点放在顶层节点列表首位，并将其加入符合条件的手动选择组和 `GLOBAL` 的候选首位。广告、拦截、直连、国内等名称的组会被排除，原有非手动选择组不会被注入。

**候选置顶不等于实际选中。** 软件可能恢复此前保存的选择，脚本不会自动切换代理模式。只有实际选中住宅节点的流量才使用这条链路。

### 使用方法

1. 准备 Clash Verge Rev、支持 `dialer-proxy` 的 Mihomo 内核、可用的机场订阅和住宅 SOCKS5 账户。
2. 打开脚本，在顶部 `RESIDENTIAL` 中填写住宅服务器、端口、用户名和密码。`server` 只填主机名或 IP，不加 `socks5://`；端口使用整数。
3. 将整个脚本粘贴到 Clash Verge Rev 的全局扩展脚本中，保存并应用配置。
4. 在 `🔗 前置节点选择` 中选择 `🔗 前置节点 (自动优选)`，或手动指定机场节点。
5. 规则模式下，在目标流量命中的策略组中选中住宅节点；全局模式下，在 `GLOBAL` 中选中住宅节点。
6. 发起新的网页请求，检查出口 IP 和连接日志，确认链路实际生效。

参数填写示例，`1080` 仅为示例端口：

```js
const RESIDENTIAL = {
  server: "YOUR_RESIDENTIAL_HOST",
  port: 1080,
  username: "YOUR_USERNAME",
  password: "YOUR_PASSWORD"
};
```

仅修改自己本地使用的副本。提交仓库前移除真实凭据，并排除包含账户信息的临时文本文件。诊断日志的脱敏不会清除源文件中的凭据。

### 当前参数与自动切换机制

以下为仓库脚本当前使用的值。只有新建前置自动组时，这些参数才会被写入；输入配置已有同名组时，脚本保留原组，不刷新参数或候选列表。

| 参数 | 当前值 | 作用 |
|---|---|---|
| `DEBUG` | `false` | 关闭自定义调试输出和诊断检查 |
| `url` | `http://cp.cloudflare.com/generate_204` | 健康检查测试地址 |
| `interval` | `300` 秒 | 定期检查间隔，约每 5 分钟一轮 |
| `timeout` | `20000` 毫秒 | 单次健康检查最多等待 20 秒 |
| `tolerance` | `80` 毫秒 | 减少因小幅延迟优势而切换入口 |
| `lazy` | `false` | 自动组未被使用时，也继续定期检查 |
| 住宅节点 `udp` | `true` | 允许尝试使用 UDP，实际支持取决于服务及链路 |

自动组定期检测候选节点访问测试地址的可用性和延迟，再结合当前节点状态与切换容差选择入口。当前入口为 200 ms、另一节点为 170 ms 时，通常会保留当前入口；另一节点明显更快，例如 80 ms 时，才更有理由切换。当前入口不可用时，容差不要求继续使用失败节点。具体选择由内核的健康状态和测速记录决定。

`interval` 控制检查频率，`timeout` 限制单次检查等待时间，两者都不是强制定时断开连接的设置。入口变化主要影响后续新连接，已建立的长连接通常不会自动迁移。前置手动组若选择了某个具体节点，后台测速不会覆盖这项手动选择。

若希望更快更新线路状态，可在自动组定义处改用：

```js
interval: 120,
timeout: 10000,
tolerance: 80,
lazy: false,
```

这表示约每 2 分钟检查一次、单次最多等待 10 秒，同时保留 80 ms 切换容差。缩短间隔会增加探测请求、握手和机场流量开销；它不会保证完整住宅链路更快，也不保证每轮都更换入口。

### 节点筛选与适用范围

前置候选只从顶层 `config.proxies` 提取，排除住宅节点本身，以及名称包含 `官网`、`频道`、`群组`、`流量`、`重置`、`到期`、`SOCKS5` 的节点。名称匹配区分大小写；`SOCKS5` 是名称关键词，不是按协议类型筛选。`0.1倍`、`0.01倍` 不会被单独排除。

只使用 `proxy-providers`、没有可用顶层节点的配置，目前不会被自动展开：筛选结果为空时，脚本直接返回，不创建住宅节点和前置组。

**自动测速测的是“电脑 → 机场 → Cloudflare”，不是“电脑 → 机场 → 住宅 → 目标网站”。** 机场测速正常或最低延迟，不代表它能连接住宅端口，也不代表住宅认证、完整链路或 UDP 可用。若自动入口不能连接住宅服务，可先手动更换前置节点排查。

### 调试日志

将文件顶部改为以下值，再保存并应用配置：

```js
const DEBUG = true;
```

查看入口：**订阅页面 → 全局扩展脚本卡片 → 日志图标**。日志通过单参数 `console` 调用交给 Clash Verge Rev 收集；脚本不直接写文件，也不启动终端。入口位置可能随软件版本变化。

每条日志含本次运行 ID、序号、阶段和耗时。阶段包括 `INPUT`、`FILTER`、`FRONT_AUTO`、`FRONT_SELECT`、`RESIDENTIAL`、`INJECT`、`GLOBAL`、`AUDIT` 和 `FINISH`。

| 状态或字段 | 含义 |
|---|---|
| `EARLY_RETURN` | 没有可用顶层机场节点，按原逻辑提前返回 |
| `CONFIG_RETURNED` | 脚本已返回配置；不代表内核加载成功或网络连通 |
| `failedStage` | 原逻辑执行异常时所在的阶段，异常仍继续抛给宿主 |
| `logTruncated` | 明细因日志预算而被截断 |

诊断涵盖输入类型、筛选原因、同名组复用、参数格式、重复项、缺失引用、显式依赖回环和动态节点引入提示。已知住宅地址和凭据会在自定义输出中脱敏，完整配置及订阅地址不会被直接打印。日志预算为最多 180 条、累计 20000 个 UTF-16 字符，样本最多展示 12 项；超限时保留最终状态。

关闭 `DEBUG` 后，自定义日志与审计停止，代理配置逻辑继续运行。脚本本身没有网络或文件 IO，不能通过日志主动检测住宅端口、读取实际选中项或验证 SOCKS5 认证；这些问题需要结合 Mihomo 连接日志。语法解析错误也无法由脚本内部的日志函数捕获。

### 故障排查

| 现象 | 优先检查 |
|---|---|
| 住宅节点或前置组没有出现 | 脚本是否应用；是否仅有 provider；是否发生 `EARLY_RETURN` 或脚本异常 |
| 机场正常，住宅超时 | 机场到住宅服务器端口的连通性、住宅账户、来源 IP 白名单；手动换一个前置节点 |
| 出口仍是机场 IP | 实际模式、规则命中的策略组、保存的节点选择；使用新连接复测 |
| 修改测速参数后未生效 | 输入配置是否已有同名前置组；当前逻辑会直接复用旧组 |
| 自动测速正常，入口没有变化 | 80 ms 容差、前置手动组是否选中自动优选、内核健康记录 |
| 只有部分 UDP 应用失败 | 住宅 SOCKS5、前置协议及服务端是否支持对应 UDP 链路 |

### 参考

- [Clash Verge Rev 自定义脚本](https://www.clashverge.dev/guide/script.html)
- [Mihomo dialer-proxy](https://wiki.metacubex.one/config/proxies/dialer-proxy/)
- [Mihomo 策略组通用字段](https://wiki.metacubex.one/config/proxy-groups/)

## English

A global extension script for Clash Verge Rev that uses an airport/subscription proxy as the upstream hop and a residential SOCKS5 proxy as the exit. It supports automatic upstream selection, manual selection, and optional diagnostic logging.

Script: [clash-chain-auto-switch.js](./clash-chain-auto-switch.js).

### Traffic path and behavior

```text
Your computer
  → Upstream selection group
      → Automatic selection, or a manually selected subscription proxy
  → Residential SOCKS5 proxy
  → Destination
```

The residential proxy uses `dialer-proxy` to connect through the upstream selection group. Destinations normally see the residential service's exit IP for traffic using this chain. Whether that IP remains static depends on the provider; the script does not turn a rotating service into a static one.

The script creates two upstream groups, places the residential proxy first in the top-level proxy list, and prepends it to eligible manual selection groups and `GLOBAL`. Groups with excluded names, such as advertising, rejection, direct, or domestic groups, are skipped. Existing groups of other types are not injected.

**Being first in a candidate list does not mean being selected.** Saved selections may take precedence. The script does not change the operating mode, and only traffic actually selecting the residential proxy uses this chain.

### Setup

1. Prepare Clash Verge Rev, a Mihomo core supporting `dialer-proxy`, a working proxy subscription, and residential SOCKS5 credentials.
2. Edit `RESIDENTIAL` at the top of the script. Set the host, integer port, username, and password. Use a hostname or IP without a `socks5://` prefix.
3. Paste the entire file into the global extension script editor, save, and apply the configuration.
4. In `🔗 前置节点选择`, select `🔗 前置节点 (自动优选)` for automatic selection, or choose a specific upstream proxy.
5. In rule mode, select `🏠 静态住宅 IP - 链式` in the group handling the desired traffic. In global mode, select it in `GLOBAL`.
6. Make a new request and verify the exit IP and connection logs.

Example credentials block; `1080` is an example port and must match your service:

```js
const RESIDENTIAL = {
  server: "YOUR_RESIDENTIAL_HOST",
  port: 1080,
  username: "YOUR_USERNAME",
  password: "YOUR_PASSWORD"
};
```

Keep real credentials in your local copy. Remove them before committing, and exclude temporary files containing account information. Log redaction does not remove credentials from source files.

### Current settings and selection mechanism

These values apply when the script creates a new automatic group. If an input group already has the same name, the script reuses it without refreshing its settings or candidate list.

| Setting | Current value | Purpose |
|---|---|---|
| `DEBUG` | `false` | Disables custom logs and diagnostic audits |
| `url` | `http://cp.cloudflare.com/generate_204` | Health-check target |
| `interval` | `300` seconds | Periodic check interval, approximately five minutes |
| `timeout` | `20000` milliseconds | Maximum wait for an individual health check |
| `tolerance` | `80` milliseconds | Avoids switching for small latency improvements |
| `lazy` | `false` | Continues periodic checks while the automatic group is unused |
| Residential `udp` | `true` | Allows UDP attempts; actual support depends on the service and chain |

The automatic group checks candidate availability and latency, then selects an upstream using the current health state and switching tolerance. If the current proxy measures 200 ms and another measures 170 ms, it will generally retain the current proxy. A candidate measuring 80 ms gives a stronger reason to switch. Tolerance does not require retaining an unavailable proxy. Exact decisions depend on the core's health state and measurement history.

`interval` controls check frequency; `timeout` limits an individual check. Neither forces connections to close on a timer. Changes primarily affect new connections; established connections are generally not migrated. Selecting a specific upstream manually prevents automatic results from overriding that manual choice.

For more frequent updates, an optional configuration is:

```js
interval: 120,
timeout: 10000,
tolerance: 80,
lazy: false,
```

This checks approximately every two minutes, waits up to ten seconds per check, and retains the 80 ms tolerance. More frequent checks increase probe requests, handshakes, and subscription traffic. They neither guarantee a faster residential chain nor force a switch after every check.

### Candidate filtering and limits

Candidates come only from top-level `config.proxies`. The script excludes the residential proxy itself and names containing `官网`, `频道`, `群组`, `流量`, `重置`, `到期`, or `SOCKS5`. Matching is case-sensitive. `SOCKS5` is a name filter, not a protocol-type filter. Low multipliers such as `0.1倍` and `0.01倍` are not excluded on their own.

Provider-only configurations are not expanded into candidates. If no eligible top-level proxies remain, the script returns early without creating the residential proxy or upstream groups.

**Health checks measure computer → upstream proxy → Cloudflare, not the complete residential chain.** A healthy, low-latency upstream may still fail to reach the residential port. Residential authentication, end-to-end connectivity, and UDP support require separate verification. Try a manually selected upstream when diagnosing failures.

### Diagnostic logs

Set the top-level switch to `const DEBUG = true;`, then save and apply the configuration. Open **Subscriptions → Global extension script card → Log icon**. The location may differ by application version.

Logs use single-argument `console` calls collected by Clash Verge Rev. The script does not write log files or launch a terminal. Each entry includes a run ID, sequence number, stage, and elapsed time. Stages cover input, filtering, upstream groups, residential settings, injection, `GLOBAL`, auditing, and completion.

| Status or field | Meaning |
|---|---|
| `EARLY_RETURN` | No eligible top-level upstream proxies; original early-return behavior preserved |
| `CONFIG_RETURNED` | The script returned a configuration; core acceptance and connectivity are not confirmed |
| `failedStage` | Stage where the original operation failed; the exception is rethrown |
| `logTruncated` | Detail was omitted because the log budget was reached |

Audits cover input types, filtering reasons, reused groups, parameter formats, duplicates, unresolved references, explicit dependency cycles, and dynamic inclusion. Known residential addresses and credentials are redacted from custom logs. Full configurations and subscription URLs are not directly printed. The budget is 180 entries and 20000 UTF-16 characters, with up to 12 samples per collection; the final status is retained when details are truncated.

Setting `DEBUG` to `false` disables custom output and audits while retaining the proxy configuration logic. The script has no network or file IO: it cannot probe the residential port, read live selections, or authenticate SOCKS5 connections. Use Mihomo connection logs for runtime failures. Script-internal logging cannot catch syntax parsing errors.

### Troubleshooting

| Symptom | Check first |
|---|---|
| Residential proxy or upstream groups are missing | Script application, provider-only inputs, `EARLY_RETURN`, or script exceptions |
| Upstream works but residential connections time out | Upstream-to-residential reachability, credentials, source IP allowlists; try another upstream manually |
| Exit IP still belongs to the upstream | Mode, matched rule group, and saved selections; retry with a new connection |
| Changed test settings have no effect | An existing group with the same name may have been reused |
| Checks succeed but the upstream does not change | Tolerance, manual selection, and the core's health history |
| Only some UDP applications fail | UDP support across the residential service, upstream protocol, and server |

### References

- [Clash Verge Rev scripting](https://www.clashverge.dev/guide/script.html)
- [Mihomo dialer-proxy](https://wiki.metacubex.one/config/proxies/dialer-proxy/)
- [Mihomo proxy group fields](https://wiki.metacubex.one/config/proxy-groups/)
