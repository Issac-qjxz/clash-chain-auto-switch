// Clash Verge Rev 全局扩展脚本。粘贴整个文件，日志见“全局扩展脚本”卡片的日志图标。
const DEBUG = false;

// 填回真实参数；这里的 1080 只是示例端口，请替换。
const RESIDENTIAL = {
  server: "xxxxxxxx",
  port: 1080,
  username: "xx",
  password: "xx"
};

const DEBUG_MAX_ENTRIES = 180;
const DEBUG_MAX_CHARS = 20000; // UTF-16 字符预算；远低于宿主的 1 MiB 限制。
const DEBUG_SAMPLE_SIZE = 12;

function main(config, profileName) {
  const started = Date.now();
  const runId = started.toString(36);
  const residentialProxyName = "🏠 静态住宅 IP - 链式";
  const chainFrontSelectName = "🔗 前置节点选择";
  const chainFrontAutoName = "🔗 前置节点 (自动优选)";
  const testUrl = "http://cp.cloudflare.com/generate_204";
  let stage = "INPUT";
  let entries = 0;
  let chars = 0;
  let truncated = false;
  let sinkFailed = false;

  // 仅向日志函数传入明确列出的诊断字段，禁止传入完整 config/proxy/provider。
  function safeText(value) {
    let text = String(value);
    [RESIDENTIAL.server, RESIDENTIAL.username, RESIDENTIAL.password].forEach(secret => {
      if (typeof secret === "string" && secret.length > 0) {
        text = text.split(secret).join("[REDACTED]");
      }
    });
    text = text
      .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[REDACTED]@")
      .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/gi, "$1?[REDACTED]")
      .replace(/((?:password|passwd|token|secret|authorization)\s*[=:]\s*)[^\s,;]+/gi, "$1[REDACTED]");
    return text.length > 260 ? text.slice(0, 260) + "…[截断]" : text;
  }

  function clean(value, depth) {
    if (typeof value === "string") return safeText(value);
    if (value === null || typeof value === "number" || typeof value === "boolean") return value;
    if (depth > 3) return "[深度截断]";
    if (Array.isArray(value)) {
      const result = value.slice(0, DEBUG_SAMPLE_SIZE).map(v => clean(v, depth + 1));
      if (value.length > DEBUG_SAMPLE_SIZE) result.push("…另有 " + (value.length - DEBUG_SAMPLE_SIZE) + " 项");
      return result;
    }
    if (value && typeof value === "object") {
      const result = {};
      Object.keys(value).slice(0, 24).forEach(key => {
        result[key] = /password|username|token|secret|authorization|subscription/i.test(key)
          ? "[REDACTED]" : clean(value[key], depth + 1);
      });
      return result;
    }
    return safeText(value);
  }

  function emit(level, payload) {
    try {
      if (typeof console === "undefined") { sinkFailed = true; return; }
      const output = typeof console[level] === "function" ? console[level] : console.log;
      if (typeof output !== "function") { sinkFailed = true; return; }
      output.call(console, payload); // Boa 的 console 封装只接收一个参数。
    } catch (_) {
      sinkFailed = true; // 日志通道故障不能改变路由逻辑或覆盖原异常。
    }
  }

  function log(level, message, data, terminal) {
    if (!DEBUG || (truncated && !terminal)) return;
    try {
      const payload = {
        tag: "CHAIN", run: runId, seq: entries + 1,
        elapsedMs: Date.now() - started, level: level.toUpperCase(), stage,
        message: safeText(message), data: clean(data || {}, 0)
      };
      const size = JSON.stringify(payload).length;
      // 为截断通知及最终状态保留两条记录和字符空间。
      if (!terminal && (entries >= DEBUG_MAX_ENTRIES - 2 || chars + size > DEBUG_MAX_CHARS - 2500)) {
        truncated = true;
        entries++;
        const notice = { tag: "CHAIN", run: runId, seq: entries, stage,
          message: "日志预算已达上限，后续明细省略；仍保留最终状态。" };
        chars += JSON.stringify(notice).length;
        emit("warn", notice);
        return;
      }
      entries++;
      chars += size;
      emit(level, payload);
    } catch (_) {
      sinkFailed = true;
    }
  }

  function inspectInput() {
    if (!DEBUG) return;
    const object = config && typeof config === "object" && !Array.isArray(config);
    if (!object) {
      log("error", "config 应为对象；继续执行原逻辑，以保留原始失败行为。", { actualType: typeof config });
      return;
    }
    const providers = config["proxy-providers"];
    log("info", "开始生成配置。", {
      profileName: typeof profileName === "string" ? profileName : "[未提供]",
      mode: config.mode || "[未指定]",
      proxiesType: Array.isArray(config.proxies) ? "array" : typeof config.proxies,
      proxyCount: Array.isArray(config.proxies) ? config.proxies.length : 0,
      groupsType: Array.isArray(config["proxy-groups"]) ? "array" : typeof config["proxy-groups"],
      groupCount: Array.isArray(config["proxy-groups"]) ? config["proxy-groups"].length : 0,
      providerCount: providers && typeof providers === "object" ? Object.keys(providers).length : 0
    });
    ["proxies", "proxy-groups"].forEach(key => {
      if (config[key] && !Array.isArray(config[key])) {
        log("error", "非空字段不是数组，原脚本后续可能发生类型错误。", { field: key, actualType: typeof config[key] });
      }
      if (Array.isArray(config[key])) {
        const bad = [];
        config[key].forEach((item, index) => {
          if (!item || typeof item.name !== "string" || !item.name.trim()) bad.push(index);
        });
        if (bad.length) log("error", "条目缺少有效字符串名称。", { field: key, count: bad.length, indexes: bad });
      }
    });
    log("info", "本日志仅诊断配置生成；实际选择、DNS、端口连接及 SOCKS5 认证由内核运行时验证。");
  }

  function inspectOutput() {
    if (!DEBUG) return;
    const proxies = config.proxies;
    const groups = config["proxy-groups"];
    const builtins = ["DIRECT", "REJECT", "REJECT-DROP", "COMPATIBLE", "PASS", "PASS-RULE", "GLOBAL"];
    const known = new Set(builtins);
    const counts = new Map();
    const graph = new Map();
    const dynamic = [];
    proxies.concat(groups).forEach(item => {
      if (!item || typeof item.name !== "string") return;
      known.add(item.name);
      counts.set(item.name, (counts.get(item.name) || 0) + 1);
      graph.set(item.name, []);
    });
    const duplicates = [];
    counts.forEach((count, name) => { if (count > 1) duplicates.push({ name, count }); });
    if (duplicates.length) log("error", "发现节点或策略组重名。", { count: duplicates.length, samples: duplicates });
    const reserved = proxies.concat(groups).filter(item => item && builtins.indexOf(item.name) >= 0 && item.name !== "GLOBAL");
    if (reserved.length) log("error", "自定义节点或策略组使用了内置名称。", { names: reserved.map(item => item.name) });

    const missing = [];
    const providerNames = new Set(Object.keys(config["proxy-providers"] || {}));
    const invalidProviders = [];
    groups.forEach(group => {
      if (!group || typeof group.name !== "string") return;
      if (group.type === "selector") log("warn", "原逻辑会处理 selector，但 Mihomo 常规手动组类型为 select，请核对内核是否接受。", { group: group.name });
      if (group.proxies && !Array.isArray(group.proxies)) {
        log("error", "策略组 proxies 不是数组。", { group: group.name });
      }
      (Array.isArray(group.proxies) ? group.proxies : []).forEach(target => {
        if (typeof target !== "string") {
          log("error", "策略组含非字符串引用。", { group: group.name, actualType: typeof target });
        } else if (!known.has(target)) missing.push({ from: group.name, to: target });
        else if (graph.has(target)) graph.get(group.name).push(target);
      });
      if (Array.isArray(group.proxies)) {
        const seen = new Set();
        const repeated = [];
        group.proxies.forEach(target => {
          if (seen.has(target)) repeated.push(target);
          seen.add(target);
        });
        if (repeated.length) log("warn", "策略组候选列表含重复引用；原逻辑只移除第一个旧住宅引用。", { group: group.name, count: repeated.length, samples: repeated });
      }
      if (group.use && !Array.isArray(group.use)) log("error", "策略组 use 不是数组。", { group: group.name });
      (Array.isArray(group.use) ? group.use : []).forEach(name => {
        if (!providerNames.has(name)) invalidProviders.push({ group: group.name, provider: name });
      });
      if (group["include-all"] || group["include-all-proxies"] || group["include-all-providers"] ||
          (Array.isArray(group.use) && group.use.length)) dynamic.push(group.name);
      else if (!Array.isArray(group.proxies) || group.proxies.length === 0) {
        log("warn", "策略组没有静态候选或动态节点来源，请核查空组回退行为。", { group: group.name });
      }
    });
    proxies.forEach(proxy => {
      if (!proxy || typeof proxy.name !== "string" || !proxy["dialer-proxy"]) return;
      const target = proxy["dialer-proxy"];
      if (!known.has(target)) missing.push({ from: proxy.name, to: target });
      else if (graph.has(target)) graph.get(proxy.name).push(target);
    });
    if (missing.length) log("warn", "静态配置内未找到部分引用；若来自 provider，还需内核加载后确认。", { count: missing.length, samples: missing });
    if (invalidProviders.length) log("error", "策略组引用了未定义的 provider。", { count: invalidProviders.length, samples: invalidProviders });

    // 迭代 DFS，避免大量节点导致递归调用栈溢出；只分析显式引用。
    const colors = new Map();
    const cycles = [];
    graph.forEach((_, root) => {
      if (colors.has(root)) return;
      const stack = [{ name: root, next: 0 }];
      colors.set(root, 1);
      while (stack.length) {
        const frame = stack[stack.length - 1];
        const edges = graph.get(frame.name) || [];
        if (frame.next >= edges.length) { colors.set(frame.name, 2); stack.pop(); continue; }
        const target = edges[frame.next++];
        if (colors.get(target) === 1) {
          if (cycles.length < DEBUG_SAMPLE_SIZE) cycles.push({ from: frame.name, to: target });
        } else if (!colors.has(target)) { colors.set(target, 1); stack.push({ name: target, next: 0 }); }
      }
    });
    if (cycles.length) log("error", "显式引用存在回环，包含策略组引用和 dialer-proxy 依赖；以下为回边样本。", { samples: cycles });
    if (dynamic.length) log("warn", "存在动态引入节点的策略组，静态审计不能穷举其引用和回环。", { count: dynamic.length, groups: dynamic });
    [chainFrontSelectName, chainFrontAutoName].forEach(name => {
      const group = groups.find(g => g && g.name === name);
      if (group && (group["include-all"] || group["include-all-proxies"])) {
        log("warn", "前置组动态引入全部节点，可能引入住宅节点自身；需结合过滤器核查回环。", { group: name });
      }
    });
    log("info", "静态检查结束；结果只覆盖本脚本返回前的配置，后续扩展或宿主处理仍可能修改配置。", {
      duplicateCount: duplicates.length, unresolvedReferenceCount: missing.length,
      invalidProviderCount: invalidProviders.length, cycleSamples: cycles.length
    });
  }

  // 诊断代码自身的故障只记录告警，不阻止原有逻辑。
  function audit(fn) {
    if (!DEBUG) return;
    try { fn(); }
    catch (error) { log("warn", "诊断检查自身失败；继续原逻辑。", { error: String(error) }); }
  }

  try {
    audit(inspectInput);
    config.proxies = config.proxies || [];
    config["proxy-groups"] = config["proxy-groups"] || [];

    stage = "FILTER";
    const invalidKeywords = ["官网", "频道", "群组", "流量", "重置", "到期", "SOCKS5"];
    const excluded = {};
    const validProxies = config.proxies.filter(p => {
      // 与原脚本相同的筛选条件；不擅自跳过会使原脚本报错的畸形条目。
      if (p.name === residentialProxyName) {
        if (DEBUG) {
          excluded.residential = excluded.residential || { count: 0, samples: [] };
          excluded.residential.count++;
          if (excluded.residential.samples.length < DEBUG_SAMPLE_SIZE) excluded.residential.samples.push(p.name);
        }
        return false;
      }
      const keyword = invalidKeywords.find(k => p.name.includes(k));
      if (keyword !== undefined) {
        if (DEBUG) {
          excluded[keyword] = excluded[keyword] || { count: 0, samples: [] };
          excluded[keyword].count++;
          if (excluded[keyword].samples.length < DEBUG_SAMPLE_SIZE) excluded[keyword].samples.push(p.name);
        }
        return false;
      }
      return true;
    });
    const validProxyNames = validProxies.map(p => p.name);
    log("info", "机场节点筛选完成；0.1倍/0.01倍未作为排除条件。", {
      total: config.proxies.length, retained: validProxyNames.length, retainedSamples: validProxyNames, excluded
    });
    audit(() => {
      const socks = validProxies.filter(p => typeof p.type === "string" && p.type.toLowerCase() === "socks5");
      if (socks.length) log("warn", "前置候选中仍有 SOCKS5 类型节点；原筛选仅按名称匹配大写 SOCKS5，不按协议类型排除。", { count: socks.length, names: socks.map(p => p.name) });
    });
    if (validProxyNames.length === 0) {
      log("warn", "没有可用顶层机场节点；按原逻辑提前返回，不创建住宅节点或前置组。", {
        providerCount: Object.keys(config["proxy-providers"] || {}).length,
        hint: "本脚本未从 proxy-providers 提取机场节点；有 provider 不代表顶层 proxies 非空。"
      });
      stage = "FINISH";
      log("warn", "提前返回。", { status: "EARLY_RETURN", elapsedMs: Date.now() - started }, true);
      return config;
    }

    stage = "FRONT_AUTO";
    if (!config["proxy-groups"].some(g => g.name === chainFrontAutoName)) {
      config["proxy-groups"].push({
        name: chainFrontAutoName, type: "url-test", url: testUrl,
        interval: 300, timeout: 20000, tolerance: 80, lazy: false, proxies: validProxyNames
      });
      log("info", "创建前置自动优选组。", { group: chainFrontAutoName, candidates: validProxyNames.length });
    } else {
      log("warn", "同名前置自动组已存在；按原逻辑复用，不刷新参数或候选列表。", { group: chainFrontAutoName });
    }
    audit(() => {
      const group = config["proxy-groups"].find(g => g.name === chainFrontAutoName);
      log("info", "实际前置自动组参数。", {
        type: group.type, url: group.url, intervalSeconds: group.interval,
        timeoutMilliseconds: group.timeout, tolerance: group.tolerance, lazy: group.lazy,
        candidates: Array.isArray(group.proxies) ? group.proxies.length : "[非数组]"
      });
      if (group.type !== "url-test") log("warn", "同名自动组类型不是 url-test。", { type: group.type });
      if (group.timeout === 70000) log("warn", "timeout=70000 表示70秒，与原注释中的10秒不一致；保留原值。");
      log("warn", "前置测速只验证机场到测速站；不验证机场到住宅服务器端口，也不验证住宅认证。");
    });

    stage = "FRONT_SELECT";
    if (!config["proxy-groups"].some(g => g.name === chainFrontSelectName)) {
      config["proxy-groups"].push({
        name: chainFrontSelectName, type: "select", proxies: [chainFrontAutoName, ...validProxyNames]
      });
      log("info", "创建前置手动选择组。", { group: chainFrontSelectName, firstCandidate: chainFrontAutoName });
    } else {
      log("warn", "同名前置手动组已存在；按原逻辑复用，不刷新候选列表。", { group: chainFrontSelectName });
    }
    audit(() => {
      const group = config["proxy-groups"].find(g => g.name === chainFrontSelectName);
      log("info", "实际前置手动组。", { type: group.type, candidates: group.proxies });
      if (group.type !== "select") log("warn", "同名前置手动组类型不是 select。", { type: group.type });
    });

    stage = "RESIDENTIAL";
    const residentialProxy = {
      name: residentialProxyName, type: "socks5", server: RESIDENTIAL.server, port: RESIDENTIAL.port,
      username: RESIDENTIAL.username, password: RESIDENTIAL.password,
      udp: true, "dialer-proxy": chainFrontSelectName
    };
    audit(() => {
      const server = residentialProxy.server;
      log("info", "住宅参数概览；地址和凭据不输出。", {
        serverPresent: typeof server === "string" && server.trim().length > 0,
        port: residentialProxy.port,
        authUserPresent: typeof RESIDENTIAL.username === "string" && RESIDENTIAL.username.length > 0,
        authPassPresent: typeof RESIDENTIAL.password === "string" && RESIDENTIAL.password.length > 0,
        udp: residentialProxy.udp, dialerProxy: residentialProxy["dialer-proxy"]
      });
      if (typeof server !== "string" || !server.trim() || /\s|:\/\//.test(server)) {
        log("warn", "server 应填写主机名或IP，不应包含协议前缀或空白；请检查原值。");
      }
      if (!Number.isInteger(residentialProxy.port) || residentialProxy.port < 1 || residentialProxy.port > 65535) {
        log("error", "住宅端口应为1到65535的整数。", { actualType: typeof residentialProxy.port });
      }
      if (server === "xxxxxxxx" && RESIDENTIAL.username === "xx" && RESIDENTIAL.password === "xx") {
        log("warn", "检测到交付文件中的示例参数；请填回真实住宅参数，1080也只是示例端口。");
      }
      log("warn", "udp=true 不保证住宅服务或前置链路支持UDP；本次不修改该值。");
    });
    const proxyIndex = config.proxies.findIndex(p => p.name === residentialProxy.name);
    if (proxyIndex > -1) config.proxies.splice(proxyIndex, 1);
    config.proxies.unshift(residentialProxy);
    log("info", "住宅节点已置于节点列表首位。", { replacedFirstMatch: proxyIndex > -1, total: config.proxies.length });

    stage = "INJECT";
    const excludeGroupKeywords = ["拦截", "广告", "直连", "国内", "Direct", "Reject", "AdBlock"];
    config["proxy-groups"].forEach((group, index) => {
      const isTargetSelect = group.type === "select" || group.type === "selector";
      const isExcluded = group.name === chainFrontAutoName || group.name === chainFrontSelectName ||
        group.name === "GLOBAL" || excludeGroupKeywords.some(k => group.name.toLowerCase().includes(k.toLowerCase()));
      if (isTargetSelect && !isExcluded) {
        group.proxies = group.proxies || [];
        const idx = group.proxies.indexOf(residentialProxyName);
        if (idx > -1) group.proxies.splice(idx, 1);
        group.proxies.unshift(residentialProxyName);
        log("info", "住宅节点已加入策略组首位。", { index, group: group.name, removedFirstOldReference: idx > -1, count: group.proxies.length });
      } else {
        log("info", "跳过策略组注入。", {
          index, group: group.name, type: group.type,
          reason: isExcluded ? "前置组、GLOBAL或排除名称（GLOBAL在下一阶段处理）" : "非手动选择组"
        });
      }
    });

    stage = "GLOBAL";
    const allGroupNames = config["proxy-groups"].map(g => g.name).filter(name => name !== "GLOBAL");
    const allProxyNames = config.proxies.map(p => p.name);
    const globalGroup = config["proxy-groups"].find(g => g.name === "GLOBAL");
    if (globalGroup) {
      globalGroup.proxies = globalGroup.proxies || [];
      const idx = globalGroup.proxies.indexOf(residentialProxyName);
      if (idx > -1) globalGroup.proxies.splice(idx, 1);
      globalGroup.proxies.unshift(residentialProxyName);
      log("info", "住宅节点已置于已有 GLOBAL 候选首位。", { type: globalGroup.type, candidates: globalGroup.proxies.length });
      if (globalGroup.type !== "select") log("warn", "已有 GLOBAL 不是 select，原脚本只修改列表而不修改类型。", { type: globalGroup.type });
    } else {
      config["proxy-groups"].push({
        name: "GLOBAL", type: "select",
        proxies: Array.from(new Set([residentialProxyName, ...allGroupNames, "DIRECT", "REJECT", ...allProxyNames]))
      });
      log("info", "创建 GLOBAL 手动选择组。", { groupCount: config["proxy-groups"].length });
    }
    log("warn", "置顶只改变候选顺序；持久化的选择可能覆盖默认项，请在界面确认实际选中项。", { mode: config.mode || "[未指定]" });

    stage = "AUDIT";
    audit(inspectOutput);
    stage = "FINISH";
    log("info", "配置生成完成；不代表内核已接受配置或网络连通。", {
      status: "CONFIG_RETURNED", proxyCount: config.proxies.length, groupCount: config["proxy-groups"].length,
      elapsedMs: Date.now() - started, logTruncated: truncated, logSinkHadFailure: sinkFailed
    }, true);
    return config;
  } catch (error) {
    log("error", "原逻辑执行失败；继续抛出原异常，由 Clash Verge 处理。", {
      failedStage: stage, errorType: error && error.name ? error.name : typeof error,
      message: error && error.message ? String(error.message) : String(error),
      stack: error && typeof error.stack === "string" ? error.stack : "[运行环境未提供]"
    }, true);
    throw error;
  }
}
