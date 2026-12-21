'use strict';

const $ = (id) => document.getElementById(id);
const logEl = $('log');

function appendLog(line) {
  const div = document.createElement('div');
  if (line.level === 'error') div.className = 'err';
  div.textContent = `[${line.t}] ${line.msg}`;
  logEl.appendChild(div);
  logEl.scrollTop = logEl.scrollHeight;
}

function renderStatus(s) {
  const epicBadge = $('epic-status');
  if (s.epic) {
    epicBadge.className = 'badge ok';
    epicBadge.textContent = `已授权${s.epicName ? '：' + s.epicName : ''}`;
  } else {
    epicBadge.className = 'badge bad';
    epicBadge.textContent = '未授权';
  }

  const st = s.steam || {};
  const steamBadge = $('steam-status');
  if (st.configured) {
    steamBadge.className = 'badge ok';
    steamBadge.textContent = '已配置';
    $('steam-expiry').textContent = st.daysLeft != null
      ? `Cookie 约 ${st.daysLeft} 天后过期（过期后请重新粘贴）`
      : '';
  } else {
    steamBadge.className = 'badge bad';
    steamBadge.textContent = '未配置';
    $('steam-expiry').textContent = '';
  }

  if (s.schedule) {
    $('sched-enabled').checked = Boolean(s.schedule.enabled);
    $('sched-time').value = s.schedule.time || '10:00';
  }
  $('autostart').checked = Boolean(s.autoStart);
  $('claim-btn').disabled = Boolean(s.running);

  if (s.history) {
    $('history').innerHTML =
      '<tr><th>平台</th><th>游戏</th><th>时间</th></tr>' +
      s.history
        .map(
          (h) =>
            `<tr><td>${h.platform === 'epic' ? 'Epic' : 'Steam'}</td><td>${h.title || h.id}</td><td>${h.at}</td></tr>`,
        )
        .join('');
  }
}

async function init() {
  const s = await window.api.getStatus();
  (s.logs || []).forEach(appendLog);
  renderStatus(s);
}

window.api.onLog(appendLog);
window.api.onStatus(renderStatus);

// Epic 登录
$('epic-login-btn').addEventListener('click', async () => {
  try {
    $('epic-login-btn').disabled = true;
    const { userCode, url } = await window.api.epicStartLogin();
    $('epic-code').textContent = userCode;
    const link = $('epic-link');
    link.href = url;
    link.textContent = url;
    $('epic-login').style.display = 'block';
    window.open(url);
    await window.api.epicWaitLogin();
    $('epic-login').style.display = 'none';
    $('epic-login-btn').disabled = false;
  } catch (err) {
    alert('Epic 授权失败：' + (err.message || err));
    $('epic-login').style.display = 'none';
    $('epic-login-btn').disabled = false;
  }
});

$('epic-logout-btn').addEventListener('click', async () => {
  await window.api.epicLogout();
});

// Steam
$('steam-save-btn').addEventListener('click', async () => {
  const v = $('steam-cookie').value.trim();
  if (!v) return alert('请先粘贴 Cookie');
  try {
    await window.api.setSteamCookie(v);
    $('steam-cookie').value = '';
  } catch (err) {
    alert('保存失败：' + (err.message || err));
  }
});

// 设置
$('sched-enabled').addEventListener('change', saveSchedule);
$('sched-time').addEventListener('change', saveSchedule);
function saveSchedule() {
  window.api.setSchedule({
    enabled: $('sched-enabled').checked,
    time: $('sched-time').value || '10:00',
  });
}

$('autostart').addEventListener('change', (e) => window.api.setAutoStart(e.target.checked));

$('claim-btn').addEventListener('click', () => window.api.claimNow());

init();
