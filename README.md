# 喜加一助手（free-games-claimer-app）

每天自动领取 Epic Games 限时免费游戏与 Steam 限免/免费内容。Electron 桌面应用，
支持 Windows / macOS，图形界面配置，无需命令行。

## 功能

- **Epic**：设备码授权（免账号密码），自动刷新 token；自动发现 100% 限免游戏并领取
- **Steam**：粘贴浏览器 Cookie 即可；自动搜索当前限免（含 Keep Forever 限时入库），逐个领取
- **定时**：应用内配置每天领取时间；启动时若当天未跑过会自动补检一次
- **去重**：本地记录已领取游戏（`claimed.json`），避免重复请求
- **开机自启**：应用内一键开关（Windows 注册启动项 / macOS 登录项）
- **日志**：界面实时显示领取结果与错误（如 Cookie 过期、Epic 人机验证）

## 开发运行

```bash
npm install          # 若下载 electron 超时: ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install
npm start
```

## 打包

```bash
npm run dist:win     # Windows: dist/ 下生成 NSIS 安装包 + 便携版 exe
npm run dist:mac     # macOS:   dist/mac/ 下生成 .app
```

## 配置说明

数据保存在系统应用数据目录：
- Windows: `%APPDATA%/free-games-claimer-app/`
- macOS: `~/Library/Application Support/free-games-claimer-app/`
- `data.json`：Epic refresh token、Steam Cookie、定时设置
- `claimed.json`：已领取记录

### Steam Cookie 获取方法
1. 浏览器登录 `store.steampowered.com`
2. F12 打开开发者工具 → Network → 点任意请求 → Request Headers → 复制整段 `Cookie:`
3. 粘贴到应用 Steam 输入框保存。Cookie 约 1 年过期，应用会在过期前提示

## 风险与限制

- Epic/Steam 接口为非官方公开接口，平台改版后可能需要小更新
  （接口调用集中在 `src/epic.js` / `src/steam.js`）
- Epic 偶尔要求人机验证(captcha)，日志会提示，重试即可
- Steam Cookie 属敏感凭据，仅保存在本机，请勿外泄

## 参考项目

- [Revadike/epicgames-freebies-claimer](https://github.com/Revadike/epicgames-freebies-claimer)
- [epicgames-client 的购买流程](https://www.npmjs.com/package/epicgames-client)
- [claabs/epicgames-freegames-node](https://github.com/claabs/epicgames-freegames-node)（设备码授权凭据）
- [vogler/free-games-claimer](https://github.com/vogler/free-games-claimer)
- [ArchiSteamFarm FreeGames 插件](https://github.com/maxisoft/ASFFreeGames)（Steam 领取思路）
