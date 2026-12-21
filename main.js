// Electron 主进程：窗口、定时调度、IPC
'use strict';

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const { Store, ClaimHistory, LogBuffer } = require('./src/store');
const { EpicClient } = require('./src/epic');
const { SteamClient } = require('./src/steam');

let win = null;
let store, history, log, epic, steam;
let timer = null;
let running = false;
let pendingDevice = null;

function broadcast(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function pushStatus() {
  broadcast('status', {
    epic: epic ? Boolean(epic.saved && epic.saved.refreshToken) : false,
    epicName: epic && epic.saved ? epic.saved.displayName : null,
    steam: steam ? steam.cookieStatus : { configured: false },
    schedule: store.get('schedule', { enabled: false, time: '10:00' }),
    autoStart: app.getLoginItemSettings().openAtLogin,
    running,
  });
}

function msUntilNextTime(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  const now = new Date();
  const target = new Date();
  target.setHours(h || 0, m || 0, 0, 0);
  if (target <= now) target.setDate(target.getDate() + 1);
  return target - now;
}

function armSchedule() {
  if (timer) clearTimeout(timer);
  timer = null;
  const sched = store.get('schedule', { enabled: false, time: '10:00' });
  if (!sched.enabled) return;
  const ms = msUntilNextTime(sched.time);
  log(`定时任务已设置：每天 ${sched.time} 自动领取（下次 ${Math.round(ms / 60000)} 分钟后）`);
  timer = setTimeout(async () => {
    await claimAll();
    armSchedule();
  }, ms);
}

// 判断今天是否已跑过（避免开机补跑时一天内重复领取——平台侧本身幂等，但日志更清爽）
function alreadyRanToday() {
  const last = store.get('lastRunDate', '');
  return last === new Date().toDateString();
}

async function claimAll(manual = false) {
  if (running) return;
  running = true;
  pushStatus();
  log(manual ? '手动领取开始…' : '定时领取开始…');
  const results = { epic: null, steam: null };

  // Epic
  if (epic && epic.saved && epic.saved.refreshToken) {
    try {
      await epic.ensureLogin();
      const games = await epic.listFreeGames();
      const unclaimed = games.filter((g) => !history.has('epic', g.id));
      log(`Epic：当前限免 ${games.length} 个，未领取 ${unclaimed.length} 个`);
      for (const g of unclaimed) {
        try {
          await epic.claim(g);
          history.add('epic', g.id, g.title);
          log(`Epic：领取成功《${g.title}》`);
        } catch (err) {
          log(`Epic：领取《${g.title}》失败：${err.message}`, 'error');
        }
      }
      results.epic = { total: games.length, unclaimed: unclaimed.length };
    } catch (err) {
      log(`Epic：检查失败：${err.message}`, 'error');
    }
  } else {
    log('Epic：未授权，跳过');
  }

  // Steam
  if (steam && steam.cookieStatus.configured) {
    try {
      results.steam = await steam.claimAllFree();
      log(`Steam：完成，发现 ${results.steam.found}，新领 ${results.steam.claimed}，已拥有 ${results.steam.owned}，失败 ${results.steam.failed}`);
    } catch (err) {
      log(`Steam：领取失败：${err.message}`, 'error');
    }
  } else {
    log('Steam：未配置 Cookie，跳过');
  }

  store.set('lastRunDate', new Date().toDateString());
  running = false;
  pushStatus();
  log('本轮领取结束');
  broadcast('claim-done', results);
  return results;
}

function createWindow() {
  win = new BrowserWindow({
    width: 780,
    height: 680,
    title: '喜加一助手',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  const dir = app.getPath('userData');
  store = new Store(dir);
  history = new ClaimHistory(dir);
  log = new LogBuffer((line) => broadcast('log', line));
  epic = new EpicClient(store, (m) => log(m));
  steam = new SteamClient(
    {
      get: () => store.get('steam', null),
      set: (v) => store.set('steam', v),
    },
    (m) => log(m),
  );

  // IPC
  ipcMain.handle('get-status', () => {
    pushStatus();
    return {
      epic: epic && Boolean(epic.saved && epic.saved.refreshToken),
      epicName: epic && epic.saved ? epic.saved.displayName : null,
      steam: steam.cookieStatus,
      schedule: store.get('schedule', { enabled: false, time: '10:00' }),
      autoStart: app.getLoginItemSettings().openAtLogin,
      running,
      history: history.list(100),
      logs: log.recent(),
    };
  });

  ipcMain.handle('epic-start-login', async () => {
    const d = await epic.startDeviceLogin();
    pendingDevice = { deviceCode: d.deviceCode, interval: d.interval };
    return { userCode: d.userCode, url: d.verificationUri };
  });

  ipcMain.handle('epic-wait-login', async () => {
    if (!pendingDevice) throw new Error('请先点击获取授权码');
    const r = await epic.waitForDeviceLogin(pendingDevice.deviceCode, pendingDevice.interval);
    pendingDevice = null;
    pushStatus();
    return r;
  });

  ipcMain.handle('epic-logout', () => {
    epic.logout();
    pushStatus();
  });

  ipcMain.handle('steam-set-cookie', (_e, header) => {
    steam.setCookie(header);
    pushStatus();
  });

  ipcMain.handle('set-schedule', (_e, sched) => {
    store.set('schedule', sched);
    armSchedule();
    pushStatus();
  });

  ipcMain.handle('set-autostart', (_e, enabled) => {
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
    pushStatus();
  });

  ipcMain.handle('claim-now', async () => {
    claimAll(true); // 异步跑，UI 通过 log/status 更新
  });

  createWindow();
  armSchedule();
  // 启动时若今天没跑过且到过时间点，补跑一次
  if (!alreadyRanToday() && store.get('schedule.enabled', false)) {
    setTimeout(() => claimAll(false), 5000);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
