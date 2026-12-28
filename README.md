# pi-cost

在 [pi](https://pi.dev) 状态栏显示 **DeepSeek 账户余额 / 千问 Token Plan 额度**和**当前会话花费**。

```
余额 ¥32.94 · 本会话 ¥0.0125
额度 剩余 82% · 本会话 123.0k tokens
```

## 功能

- DeepSeek 余额：用当前供应商解析出的 API key 调 `GET /user/balance`，取 CNY 余额
- DeepSeek 花费：汇总当前分支每条 usage 的费用，按峰谷规则折算（谷时 5 折）
- 千问 Token Plan 额度：读千问 AI 平台控制台的月度额度剩余百分比（需配 Cookie，见下）
- 千问 Token Plan 会话：套餐按 Credits 计费、单价为 0，所以显示本会话总 token 数
- 每次对话结束刷新花费，余额/额度最多每 5 分钟拉一次
- 没配单价时显示 `未配置单价`，不会假装是 0 元

## 安装

```bash
pi install git:github.com/LittleGuo/pi-cost@main
```

装完在会话里 `/reload` 或重启 pi。`pi list` 里能看到 `pi-cost` 即成功。

其它方式：

```bash
# 本地目录（改代码后 /reload 直接生效，不用重装）
pi install /path/to/pi-cost

# 只临时试用一次，不写入配置
pi -e /path/to/pi-cost
```

卸载：`pi remove git:github.com/LittleGuo/pi-cost`

要求：pi 1.6+。

- DeepSeek：供应商为 `deepseek`（`https://api.deepseek.com`），已通过 `DEEPSEEK_API_KEY` 或 `/login deepseek` 配好 key。
- 千问 Token Plan：供应商为 `qwen-token-plan-individual-cn`。会话 token 数不需要额外配置；要在状态栏看剩余额度，还需要设置浏览器 Cookie（见下）。

### 千问 Token Plan 额度 Cookie

Token Plan 的套餐 API Key（`sk-sp-` 开头）查不到额度，只能读控制台接口，所以需要登录 [千问 AI 平台](https://platform.qianwenai.com) 后拿到浏览器的整条 Cookie，放在下面任一位置：

- 文件 `~/.pi/agent/qwen-token-plan-cookie.txt`（推荐，改完 `/reload` 就生效）
- 环境变量 `QWEN_TOKEN_PLAN_COOKIE`（或 `BAILIAN_CONSOLE_COOKIE`），优先级高于文件；用这个需要重启 pi

Cookie 两种拿法：

- 手动：F12 → Network → 任意请求 → Request Headers → 复制以 `login_qianwenai_ticket=` 在内的整条 `cookie:`
- 自动：先**完全退出 Brave**（含后台进程），然后执行：

```bash
node tools/refresh-qwen-cookie.mjs              # 默认 profile：Default
node tools/refresh-qwen-cookie.mjs --profile "Profile 1"
```

  脚本会无头启动 Brave，让它自己解密并读出 `qianwenai.com` 的 Cookie，写入 `~/.pi/agent/qwen-token-plan-cookie.txt`，然后关掉无头 Brave。前提：已在该机器的 Brave 里登录 https://platform.qianwenai.com，Node 22+。做完在 pi 里 `/reload`。

不配也能用，只是状态栏不显示额度，只显示本会话 tokens。Cookie 过期后额度会消失，重新跑一次脚本或手动复制即可。

## 配置单价

pi 的 `cost` 没有时间维度，只能填**峰时价**。本项目统一按**人民币元 / 百万 token** 填（pi 官方定义是 USD，它自己的 footer 会用 `$` 显示同样的数字）。

`~/.pi/agent/models.json`：

```json
{
  "providers": {
    "deepseek": {
      "baseUrl": "https://api.deepseek.com",
      "api": "openai-completions",
      "apiKey": "$DEEPSEEK_API_KEY",
      "models": [
        {
          "id": "deepseek-flash",
          "cost": { "input": 2, "output": 8, "cacheRead": 0.04, "cacheWrite": 0 }
        }
      ],
      "modelOverrides": {
        "deepseek-v4-pro": { "cost": { "input": 9, "output": 27, "cacheRead": 0.3 } }
      }
    }
  }
}
```

官方峰时价（元/百万 token，2026-11 核对，来源 [DeepSeek 价目页](https://api-docs.deepseek.com/zh-cn/quick_start/pricing)）：

| 模型 | 缓存命中 | 缓存未命中 | 输出 |
|---|---|---|---|
| deepseek-flash | 0.04 | 2 | 8 |
| deepseek-v4-pro | 0.30 | 9 | 27 |

谷时价一律是峰时的一半。`cacheWrite` 为 0（DeepSeek 不收缓存写入费）。四项必填，缺字段会导致整个 `models.json` 校验失败。

`modelOverrides` 用来给 catalog 里没被 `models` 覆盖的模型也换成人民币价，否则这些模型仍按 USD 计价，插件会把美元数字当人民币显示。

## 峰谷规则

峰时：北京时间周一至周五 09:00–12:00、14:00–18:00，不含中国法定节假日。其余时间（夜间、午休、周末、节假日）都是谷时。

- 每条 usage 按自己的时间戳判断，不依赖运行时刻
- 内置 2026、2027 年法定节假日（来源 [holiday-cn](https://github.com/NateScarlet/holiday-cn)，原始出处国务院办公厅通知）
- 调休补班的周末算谷时（官方口径是"周一至周五"）
- 跨年后需补充新一年的日期，或用环境变量追加

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `PI_CN_HOLIDAYS` | 空 | 逗号分隔的 `YYYY-MM-DD`，追加到内置节假日表 |
| `QWEN_TOKEN_PLAN_COOKIE` | 读 `~/.pi/agent/qwen-token-plan-cookie.txt` | 千问 AI 平台控制台 Cookie，用于查 Token Plan 剩余额度（也认 `BAILIAN_CONSOLE_COOKIE`） |

## 已知限制

- pi 把 `cost` 当 USD，自带 footer 和 `/session` 会用 `$` 显示人民币数值；本插件固定显示 `¥`
- 只有 `models.json` 里按人民币配了价的模型才准确
- 非 deepseek 供应商只显示会话花费，不显示余额、不做峰谷修正
- Token Plan 额度只读个人版（`qwen-token-plan-individual-cn`）的月度百分比，不含加油包和 5 小时窗口；团队版不支持
- Token Plan 会话只显示 token 数，不折算 Credits
- 花费是本地估算，和 DeepSeek 账单可能有极小差异（并发调用、跨峰谷边界的请求）

## 文件

```
index.ts                        插件本体（单文件，无依赖）
package.json                    pi 包清单
tools/refresh-qwen-cookie.mjs   从本机 Brave 刷新 Token Plan Cookie（Node 22+）
```

## License

MIT
