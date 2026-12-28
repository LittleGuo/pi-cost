#!/usr/bin/env node
/**
 * 刷新 pi-cost 用的千问 AI 平台 Cookie：从本机 Brave 读取 qianwenai.com 的 Cookie，
 * 写入 ~/.pi/agent/qwen-token-plan-cookie.txt。
 *
 * 用法：先完全退出 Brave，然后
 *   node tools/refresh-qwen-cookie.mjs [--profile Default]
 *
 * 原理：Brave 的 Cookie 在磁盘上是 v20（app-bound）加密，外部解不开；这里无头启动
 * Brave 并把同一 profile 挂到 CDP 调试端口，让 Brave 自己解密后通过 Storage.getCookies 读出。
 * 需要 Node 22+（自带 WebSocket）。
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PORT = 9333;
const args = process.argv.slice(2);
const profileArg = args.indexOf("--profile");
const profile = profileArg >= 0 && args[profileArg + 1] ? args[profileArg + 1] : "Default";

function bravePaths() {
	if (process.platform === "win32") {
		const base = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
		return {
			exe: [
				join(base, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
				join(process.env.PROGRAMFILES ?? "", "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
			],
			userData: join(base, "BraveSoftware", "Brave-Browser", "User Data"),
			image: "brave.exe",
		};
	}
	if (process.platform === "darwin") {
		return {
			exe: ["/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"],
			userData: join(homedir(), "Library", "Application Support", "BraveSoftware", "Brave-Browser"),
			image: "Brave Browser",
		};
	}
	return {
		exe: ["/usr/bin/brave-browser", "/usr/bin/brave", "/snap/bin/brave"],
		userData: join(homedir(), ".config", "BraveSoftware", "Brave-Browser"),
		image: "brave",
	};
}

function braveRunning(image) {
	try {
		if (process.platform === "win32") {
			return new RegExp(`\\b${image}\\b`, "i").test(
				execFileSync("tasklist", ["/FI", `IMAGENAME eq ${image}`, "/NH"], { encoding: "utf8" }),
			);
		}
		return execFileSync("pgrep", ["-x", image], { encoding: "utf8" }).trim() !== "";
	} catch {
		return false;
	}
}

function killTree(pid) {
	try {
		if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
		else process.kill(-pid, "SIGKILL");
	} catch {
		// 已经退出
	}
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForVersion() {
	for (let i = 0; i < 40; i++) {
		try {
			const r = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) });
			if (r.ok) return await r.json();
		} catch {
			// 还没起来
		}
		await sleep(500);
	}
	throw new Error("Brave 调试端口没起来（可能 Brave 没退干净，或 profile 被占用）");
}

async function getAllCookies(wsUrl) {
	const ws = new WebSocket(wsUrl);
	await new Promise((resolve, reject) => {
		ws.onopen = resolve;
		ws.onerror = () => reject(new Error("CDP WebSocket 连接失败"));
	});
	const message = await new Promise((resolve) => {
		ws.onmessage = (e) => {
			const m = JSON.parse(e.data);
			if (m.id === 1) resolve(m);
		};
		ws.send(JSON.stringify({ id: 1, method: "Storage.getCookies", params: {} }));
	});
	ws.close();
	return message.result?.cookies ?? [];
}

const paths = bravePaths();
const exe = paths.exe.find((p) => existsSync(p));
if (!exe) {
	console.error("找不到 Brave 可执行文件，检查路径：\n  " + paths.exe.join("\n  "));
	process.exit(1);
}
if (braveRunning(paths.image)) {
	console.error("Brave 还在运行。请完全退出 Brave（含托盘/后台进程），再重新执行本脚本。");
	process.exit(1);
}

const child = spawn(
	exe,
	[
		"--headless=new",
		`--remote-debugging-port=${PORT}`,
		`--user-data-dir=${paths.userData}`,
		`--profile-directory=${profile}`,
		"--no-first-run",
		"--no-default-browser-check",
		"about:blank",
	],
	{ stdio: "ignore", detached: process.platform !== "win32" },
);

try {
	const version = await waitForVersion();
	const cookies = (await getAllCookies(version.webSocketDebuggerUrl)).filter(
		(c) => c.domain.endsWith("qianwenai.com") && c.value,
	);
	// 同一名字可能同时出现在 www/platform 和 .qianwenai.com 域上，按域长度升序保留父域那条
	cookies.sort((a, b) => a.domain.length - b.domain.length);
	const seen = new Set();
	const picked = cookies.filter((c) => !seen.has(c.name) && seen.add(c.name));
	if (!cookies.some((c) => c.name === "login_qianwenai_ticket")) {
		console.error("没找到登录态 Cookie（login_qianwenai_ticket）。请先在 Brave 里登录 https://platform.qianwenai.com 再试。");
		process.exitCode = 1;
	} else {
		const header = picked.map((c) => `${c.name}=${c.value}`).join("; ");
		const dir = join(homedir(), ".pi", "agent");
		const target = join(dir, "qwen-token-plan-cookie.txt");
		mkdirSync(dir, { recursive: true });
		writeFileSync(target, header, { mode: 0o600 });
		console.log(`已写入 ${target}（${picked.length} 个 cookie，${header.length} 字符）`);
		console.log("在 pi 里 /reload 后生效。");
	}
} catch (error) {
	console.error(String(error?.message ?? error));
	process.exitCode = 1;
} finally {
	killTree(child.pid);
}
