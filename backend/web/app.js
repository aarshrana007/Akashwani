/* Teams Clone web app v2 — vanilla JS, Socket.IO realtime, LiveKit calls */
let pipWin = null; // pop-out call window (Document Picture-in-Picture) — the call UI lives there while it is open
const $ = (id) => document.getElementById(id) || pipWin?.document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = (n) => (n || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const fmtDay = (ts) => { const d = new Date(ts), t = new Date(); return d.toDateString() === t.toDateString() ? 'Today' : d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }); };
const toast = (msg) => { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 3500); };
const avatarHtml = (name, color, { sq = false, online, avatar } = {}) => `<div class="avatar${sq ? ' sq' : ''}" style="background:${color || 'var(--accent)'}">${esc(initials(name))}${avatar ? `<img src="${esc(avatar)}" alt="">` : ''}${online === undefined ? '' : `<span class="dot${online ? ' on' : ''}"></span>`}</div>`;
const fmtSize = (b) => b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : b > 1e3 ? Math.round(b / 1e3) + ' KB' : b + ' B';
const fmtDur = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const fileUrl = (f) => `${f}?token=${token}`;
const fileKind = (name, mime) => { const e = (name || '').split('.').pop().toLowerCase(); if ((mime || '').startsWith('image/')) return 'img'; if (e === 'pdf') return 'pdf'; if (['doc', 'docx'].includes(e)) return 'doc'; if (['xls', 'xlsx', 'csv'].includes(e)) return 'xls'; return 'file'; };

let token = localStorage.getItem('token'), me = JSON.parse(localStorage.getItem('me') || 'null');
let socket, chats = [], people = [], cur = null, msgs = [], editing = null, typingTimer, typers = {}, tab = 'chats';

// ---------- API ----------
async function api(path, { method = 'GET', body, raw } = {}) {
  const headers = { 'ngrok-skip-browser-warning': '1', Authorization: 'Bearer ' + token };
  if (body && !raw) headers['Content-Type'] = 'application/json';
  const r = await fetch(path, { method, headers, body: raw ? body : body ? JSON.stringify(body) : undefined });
  if (r.status === 401 && token) { logout(); throw new Error('Session expired'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
}

// ---------- auth ----------
let authMode = 'login'; // 'login' | 'register' | 'reset'
const registering = () => authMode === 'register';
function setAuthMode(mode) {
  authMode = mode; const reg = mode === 'register', reset = mode === 'reset';
  $('nameField').classList.toggle('hidden', !reg); $('aName').required = reg;
  $('codeRow').classList.toggle('hidden', !reg && !reset); $('aCode').required = reg || reset; $('codeHint').classList.add('hidden'); $('aCode').value = '';
  $('aPass').placeholder = reset ? 'New password' : 'Password'; $('aPass').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  $('authTitle').textContent = { login: 'Sign in', register: 'Create account', reset: 'Reset password' }[mode];
  $('aBtn').innerHTML = { login: 'Login', register: 'Create Account', reset: 'Set new password' }[mode] + ' <svg class="i"><use href="#i-right"/></svg>'; $('authTitle').classList.toggle('hidden', mode === 'login');
  $('aSwitchText').textContent = mode === 'login' ? 'New to Akashwani?' : 'Back to'; $('aSwitch').textContent = mode === 'login' ? 'Create Account' : 'Login';
  $('aSwitch').onclick = () => setAuthMode(mode === 'login' ? 'register' : 'login');
  $('forgotRow').classList.toggle('hidden', mode !== 'login'); $('aErr').textContent = '';
}
function toggleAuth() { setAuthMode(authMode === 'login' ? 'register' : 'login'); }
let tmp2fa = null;
async function submitAuth(e) {
  e.preventDefault(); $('aErr').textContent = ''; $('aBtn').disabled = true;
  try {
    if (tmp2fa) {
      const r = await fetch('/auth/2fa', { method: 'POST', headers: { 'Content-Type': 'application/json', 'ngrok-skip-browser-warning': '1' }, body: JSON.stringify({ tmp: tmp2fa, code: $('aTotp').value.trim() }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error);
      token = j.token; me = j.user; localStorage.setItem('token', token); localStorage.setItem('me', JSON.stringify(me)); tmp2fa = null; boot(); return false;
    }
    const r = await fetch({ login: '/auth/login', register: '/auth/register', reset: '/auth/reset' }[authMode], { method: 'POST', headers: { 'Content-Type': 'application/json', 'ngrok-skip-browser-warning': '1' },
      body: JSON.stringify({ email: $('aEmail').value.trim(), password: $('aPass').value, name: $('aName').value.trim(), code: $('aCode').value.trim() }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error);
    if (j.pending) { $('aErr').style.color = 'var(--ok)'; $('aErr').textContent = 'Account created — an admin needs to approve it before you can sign in.'; setAuthMode('login'); $('aErr').textContent = 'Account created — waiting for admin approval.'; return false; }
    if (j.need2fa) { tmp2fa = j.tmp; $('totpRow').classList.remove('hidden'); $('aTotp').required = true; $('aTotp').focus(); $('aBtn').innerHTML = 'Verify'; return false; }
    token = j.token; me = j.user; localStorage.setItem('token', token); localStorage.setItem('me', JSON.stringify(me));
    boot();
  } catch (err) { $('aErr').textContent = err.message; } finally { $('aBtn').disabled = false; }
  return false;
}
async function sendCode() {
  const email = $('aEmail').value.trim(); $('aErr').textContent = '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return $('aErr').textContent = 'Enter a valid email address first';
  $('sendCodeBtn').disabled = true;
  try {
    const r = await fetch('/auth/send-code', { method: 'POST', headers: { 'Content-Type': 'application/json', 'ngrok-skip-browser-warning': '1' }, body: JSON.stringify({ email, purpose: authMode === 'reset' ? 'reset' : 'register' }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error);
    $('codeHint').textContent = j.sent ? `Code sent to ${email} — check your inbox (and spam).` : 'Email sending is not configured: the code is shown in the backend window on the laptop.';
    $('codeHint').classList.remove('hidden'); $('aCode').focus();
    let n = 60; $('sendCodeBtn').textContent = `Resend (${n})`; const iv = setInterval(() => { if (--n <= 0) { clearInterval(iv); $('sendCodeBtn').textContent = 'Resend'; $('sendCodeBtn').disabled = false; } else $('sendCodeBtn').textContent = `Resend (${n})`; }, 1000);
  } catch (e) { $('aErr').textContent = e.message; $('sendCodeBtn').disabled = false; }
}
function logout() { try { fetch('/auth/logout', { method: 'POST', keepalive: true, headers: { Authorization: 'Bearer ' + token, 'ngrok-skip-browser-warning': '1' } }); } catch {} saveCallState(null); localStorage.removeItem('token'); localStorage.removeItem('me'); token = null; me = null; socket?.disconnect(); location.reload(); }

// ---------- boot ----------
async function boot() {
  $('auth').classList.add('hidden'); $('app').classList.remove('hidden');
  renderMe();
  document.querySelectorAll('.adminOnly').forEach(b => b.classList.toggle('hidden', me.role !== 'admin'));
  connectSocket();
  await Promise.all([loadChats(), loadPeople()]); loadAdminBadge(); api('/api/files').then(f => allFiles = f).catch(() => {});
  api('/config').then(c => { if (!c.recording) $('recBtn').classList.add('hidden'); });
  resumeCall();
  if ('Notification' in window && Notification.permission === 'default') setTimeout(() => Notification.requestPermission(), 3000);
}
function renderMe() {
  for (const id of ['meAvatar', 'meAvatar2', 'meAvatarTop']) { const el = $(id); if (el) el.outerHTML = avatarHtml(me.name, me.color, { avatar: me.avatar }).replace('class="avatar"', `class="avatar" id="${id}"`); }
  $('meName').textContent = me.name; $('meNameRail').textContent = me.name; $('meTitle').textContent = me.title || 'Set your title in profile';
}
async function loadAdminBadge() { if (me.role !== 'admin') return; try { const a = await api('/api/admin'); const n = a.pending.length; $('railPending').textContent = n; $('railPending').classList.toggle('hidden', !n); } catch {} }
async function openProfile() {
  $('profAvatar').outerHTML = avatarHtml(me.name, me.color, { avatar: me.avatar }).replace('class="avatar"', 'class="avatar" id="profAvatar" style="width:72px;height:72px;font-size:26px;background:' + me.color + '"');
  $('profName').value = me.name; $('profTitle').value = me.title || ''; $('profBio').value = me.bio || ''; $('profPhone').value = me.phone || ''; $('profEmail').textContent = me.email;
  $('profileDlg').classList.add('on'); renderSecurity();
}
async function renderSecurity() {
  $('twofaBox').innerHTML = me.totp
    ? `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span>✅ Two-step verification is <b>on</b></span><input id="totpOff" placeholder="Code" inputmode="numeric" maxlength="6" style="width:90px"><button class="btn ghost" onclick="disable2fa()">Turn off</button></div>`
    : `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span>Two-step verification is <b>off</b></span><button class="btn ghost" onclick="setup2fa()">Set up with authenticator app</button></div><div id="totpSetup"></div>`;
  try { const ss = await api('/api/me/sessions'); $('sessList').innerHTML = ss.map(x => `<div class="sessRow"><div class="grow"><b>${esc(x.device)}</b>${x.current ? ' <span class="muted">(this device)</span>' : ''}<div class="muted small">${esc(x.ip || '')} · last active ${fmtDay(x.last_seen)} ${fmtTime(x.last_seen)}</div></div>${x.current ? '' : `<button class="btn ghost" onclick="revokeSession('${x.id}')">Sign out</button>`}</div>`).join(''); } catch {}
}
async function setup2fa() {
  try { const r = await api('/api/me/2fa/setup', { method: 'POST' });
    $('totpSetup').innerHTML = `<div style="margin-top:10px;display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap"><img src="${r.qr}" style="width:150px;height:150px;border-radius:8px;background:#fff"><div class="small"><div>1. Open Google/Microsoft Authenticator and scan this code.<br>Or enter the key: <code>${r.secret}</code></div><div style="margin-top:8px;display:flex;gap:6px"><input id="totpOn" placeholder="6-digit code" inputmode="numeric" maxlength="6" style="width:120px"><button class="btn" onclick="enable2fa()">Turn on</button></div></div></div>`;
  } catch (e) { toast(e.message); }
}
async function enable2fa() { try { await api('/api/me/2fa/enable', { method: 'POST', body: { code: $('totpOn').value } }); me.totp = true; localStorage.setItem('me', JSON.stringify(me)); toast('Two-step verification is on'); renderSecurity(); } catch (e) { toast(e.message); } }
async function disable2fa() { try { await api('/api/me/2fa/disable', { method: 'POST', body: { code: $('totpOff').value } }); me.totp = false; localStorage.setItem('me', JSON.stringify(me)); toast('Two-step verification is off'); renderSecurity(); } catch (e) { toast(e.message); } }
async function revokeSession(id) { await api(`/api/me/sessions/${id}`, { method: 'DELETE' }).catch(e => toast(e.message)); renderSecurity(); }
async function revokeAll() { await api('/api/me/sessions/revoke-all', { method: 'POST' }).catch(e => toast(e.message)); toast('Signed out everywhere else'); renderSecurity(); }
async function saveProfile() {
  try { me = await api('/api/me', { method: 'PATCH', body: { name: $('profName').value, title: $('profTitle').value, bio: $('profBio').value, phone: $('profPhone').value } }); localStorage.setItem('me', JSON.stringify(me)); renderMe(); closeDlg('profileDlg'); toast('Profile saved'); }
  catch (e) { toast(e.message); }
}
async function uploadAvatar(file) {
  if (!file) return;
  try {
    const r = await fetch('/api/me/avatar', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': file.type || 'image/jpeg', 'ngrok-skip-browser-warning': '1' }, body: file });
    const j = await r.json(); if (!r.ok) throw new Error(j.error); me = j; localStorage.setItem('me', JSON.stringify(me)); renderMe(); openProfile();
  } catch (e) { toast('Photo: ' + e.message); }
}
function connectSocket() {
  socket = io({ auth: { token }, extraHeaders: { 'ngrok-skip-browser-warning': '1' } });
  socket.on('connect_error', (e) => { if (e.message === 'unauthorised') logout(); });
  socket.on('chats:changed', () => { loadChats(); loadPeople(); });
  socket.on('users:changed', async () => { await loadPeople(); try { me = await api('/api/me'); localStorage.setItem('me', JSON.stringify(me)); renderMe(); } catch {} loadChats(); });
  socket.on('members:changed', ({ chatId }) => { loadChats(); if (cur?.id === chatId) refreshHeader(); });
  socket.on('presence', ({ userId, online }) => { people.forEach(p => { if (p.id === userId) p.online = online; }); chats.forEach(c => { if (c.otherId === userId) c.online = online; }); renderPeople(); renderChats(); if (cur) refreshHeader(); });
  socket.on('message', (m) => {
    if (cur?.id === m.chat_id) { msgs.push(m); renderMsgs(); markRead(); }
    else { const c = chats.find(x => x.id === m.chat_id); if (c && m.user_id !== me.id) { c.unread++; c.last = m; renderChats(); notify(c, m); } }
    loadChats();
  });
  socket.on('message:edit', (d) => { const m = msgs.find(x => x.id === d.id); if (m) { m.text = d.text; m.edited = d.edited; renderMsgs(); } });
  socket.on('message:delete', (d) => { const m = msgs.find(x => x.id === d.id); if (m) { m.deleted = 1; m.text = ''; renderMsgs(); } });
  socket.on('message:react', (d) => { const m = msgs.find(x => x.id === d.id); if (m) { m.reactions = d.reactions; renderMsgs(); } });
  socket.on('read', ({ chatId, userId, messageId }) => { if (cur?.id === chatId) { const mem = cur.members.find(x => x.id === userId); if (mem) mem.last_read = Math.max(mem.last_read, messageId); renderSeen(); } });
  socket.on('typing', ({ chatId, userId, name, typing }) => { if (cur?.id !== chatId) return; if (typing) typers[userId] = name; else delete typers[userId]; renderTyping(); });
  socket.on('call:incoming', showIncoming);
  socket.on('call:cancelled', ({ chatId }) => { if (incomingCall?.chatId === chatId) dismissIncoming(); });
  socket.on('admin:pending', () => { if (me.role === 'admin') { toast('New sign-up waiting for approval'); loadAdminBadge(); } });
  socket.on('call:declined', ({ by }) => toast(`${by} declined the call`));
  socket.on('call:state', ({ chatId, count }) => { const c = chats.find(x => x.id === chatId); if (c) { c.inCall = count; renderChats(); } if (cur?.id === chatId) refreshHeader(); });
}
function notify(c, m) {
  if (document.hasFocus() || !('Notification' in window) || Notification.permission !== 'granted') return;
  try { new Notification(c.kind === 'dm' ? m.user_name : `${m.user_name} · ${c.name}`, { body: m.text, tag: 'chat-' + c.id }); } catch {}
}

// ---------- lists ----------
let nav = 'chats', filter = 'all';
function setNav(n) {
  nav = n; document.querySelectorAll('[data-nav]').forEach(b => b.classList.toggle('on', b.dataset.nav === n));
  if (n === 'recordings') return openRecordings();
  if (document.body.classList.contains('inchat') && !cur) closeChat();
  $('sideTitle').textContent = { chats: 'Chat', teams: 'Teams', people: 'People', meetings: 'Meetings', files: 'Files', admin: 'Admin' }[n];
  for (const [id, show] of [['chatList', n === 'chats' || n === 'teams'], ['peopleList', n === 'people'], ['meetList', n === 'meetings'], ['fileList', n === 'files'], ['adminList', n === 'admin']]) $(id).classList.toggle('hidden', !show);
  $('chips').classList.toggle('hidden', n !== 'chats');
  $('sideSearch').placeholder = { people: 'Search people…', files: 'Search files…', meetings: 'Search meetings…' }[n] || 'Search conversations…';
  if (n === 'people') renderPeople(); else if (n === 'meetings') renderMeetings(); else if (n === 'files') renderFiles(); else if (n === 'admin') renderAdmin(); else renderChats();
  if (window.innerWidth < 800) { document.body.classList.remove('inchat'); }
}
function setFilter(f, btn) { filter = f; document.querySelectorAll('#chips button').forEach(b => b.classList.toggle('on', b === btn)); renderChats(); }
function renderMeetings() {
  const q = ($('sideSearch')?.value || '').trim().toLowerCase();
  const live = chats.filter(c => c.inCall && (!q || c.name.toLowerCase().includes(q)));
  const teams = chats.filter(c => c.kind === 'team' && !c.inCall && (!q || c.name.toLowerCase().includes(q)));
  $('meetList').innerHTML = `
    <div class="sec" style="padding:8px 20px 2px;font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.6px">Happening now</div>
    ${live.length ? live.map(c => `<div class="meetcard"><div class="mt">${esc(c.name)}</div><div class="ms">● ${c.inCall} in the call</div><button class="btn saffron" onclick="startCall(${c.id}, false, true)">Join</button></div>`).join('') : '<div class="muted small" style="padding:8px 20px 14px">No live meetings right now.</div>'}
    <div class="sec" style="padding:8px 20px 2px;font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.6px">Start a meeting</div>
    ${teams.map(c => `<div class="row" onclick="startCall(${c.id}, true, true)">${avatarHtml(c.name, c.color, { sq: true })}<div class="grow"><div class="name">${esc(c.name)}</div><div class="sub">${c.members.length} members · tap to start and ring everyone</div></div><svg class="i" style="color:var(--navy)"><use href="#i-video"/></svg></div>`).join('') || '<div class="muted small" style="padding:8px 20px">Create a team first (pencil icon in Chat).</div>'}`;
}
async function renderAdmin() {
  let a; try { a = await api('/api/admin'); } catch (e) { return $('adminList').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  const tag = (u) => `<span class="tag ${u.status !== 'active' ? u.status : u.role}">${u.status !== 'active' ? u.status : u.role}</span>`;
  $('adminList').innerHTML = `
    <div class="card2" style="margin:12px"><h4>Sign-ups</h4>
      <label class="chk"><input type="radio" name="su" value="open" ${a.signup === 'open' ? 'checked' : ''} onchange="setSignup('open')"> Open — anyone with the link can create an account</label>
      <label class="chk"><input type="radio" name="su" value="approval" ${a.signup === 'approval' ? 'checked' : ''} onchange="setSignup('approval')"> Approval — new accounts wait for an admin</label></div>
    ${a.pending.length ? `<div class="sec" style="padding:8px 20px 2px;font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.6px">Waiting for approval (${a.pending.length})</div>` + a.pending.map(u => `<div class="adminRow">${avatarHtml(u.name, u.color)}<div class="grow"><div style="font-weight:600">${esc(u.name)}</div><div class="muted small">${esc(u.email)} · ${fmtDay(u.created)}</div></div><button class="btn" onclick="adminAct(${u.id},'approve')">Approve</button><button class="btn danger" onclick="adminAct(${u.id},'delete')">Reject</button></div>`).join('') : ''}
    <div class="sec" style="padding:8px 20px 2px;font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.6px">All users (${a.users.length})</div>
    ${a.users.map(u => `<div class="adminRow">${avatarHtml(u.name, u.color, { online: u.online })}<div class="grow" style="min-width:0"><div style="font-weight:600">${esc(u.name)} ${tag(u)}</div><div class="muted small">${esc(u.email)}</div></div>
      ${u.id === me.id ? '<span class="muted small">you</span>' : `<button class="btn ghost" onclick="adminAct(${u.id},'role','${u.role === 'admin' ? 'member' : 'admin'}')">${u.role === 'admin' ? 'Make member' : 'Make admin'}</button>
      ${u.status === 'disabled' ? `<button class="btn ghost" onclick="adminAct(${u.id},'enable')">Enable</button>` : u.status === 'active' ? `<button class="btn ghost" onclick="adminAct(${u.id},'disable')">Disable</button>` : ''}
      <button class="btn danger" onclick="if(confirm('Delete this user and everything they sent?'))adminAct(${u.id},'delete')">Delete</button>`}</div>`).join('')}`;
}
async function setSignup(v) { await api('/api/admin/settings', { method: 'POST', body: { signup: v } }).catch(e => toast(e.message)); toast(v === 'approval' ? 'New sign-ups now need your approval' : 'Sign-ups are open'); }
async function adminAct(uid, act, role) {
  try { if (act === 'delete') await api(`/api/admin/users/${uid}`, { method: 'DELETE' }); else await api(`/api/admin/users/${uid}/${act}`, { method: 'POST', body: { role } }); renderAdmin(); loadAdminBadge(); loadPeople(); }
  catch (e) { toast(e.message); }
}
let allFiles = [];
async function renderFiles() {
  try { allFiles = await api('/api/files'); } catch { allFiles = []; }
  const q = ($('sideSearch')?.value || '').trim().toLowerCase();
  const list = q ? allFiles.filter(f => f.file_name.toLowerCase().includes(q) || f.chat_name.toLowerCase().includes(q)) : allFiles;
  $('fileList').innerHTML = list.length ? list.map(f => fileRow(f, true)).join('') : '<div class="empty">No files shared yet.<br>Use the paperclip in a chat.</div>';
}
function fileRow(f, withChat) {
  const k = fileKind(f.file_name, f.file_mime); const isVoice = (f.file_mime || '').startsWith('audio/') && f.duration;
  return `<a class="row" href="${fileUrl(f.file)}" target="_blank" style="text-decoration:none;color:inherit" onclick="${k === 'img' ? `event.preventDefault();viewImage('${fileUrl(f.file)}')` : ''}">
    <div class="fi filecard-icon ${k}" style="width:40px;height:40px;border-radius:10px;display:grid;place-items:center;color:#fff;font-weight:700;font-size:11px;background:${{ pdf: '#c43d3d', doc: '#2b579a', xls: '#217346', img: 'var(--saffron)' }[k] || 'var(--navy)'}">${isVoice ? '🎙' : k === 'img' ? 'IMG' : k === 'file' ? 'FILE' : k.toUpperCase()}</div>
    <div class="grow"><div class="name" style="font-size:14px">${esc(f.file_name)}</div><div class="sub">${fmtSize(f.file_size)} · ${esc(f.user_name)}${withChat ? ' · ' + esc(f.chat_name) : ''} · ${fmtDay(f.ts)}</div></div>
    <svg class="i" style="color:var(--navy)"><use href="#i-download"/></svg></a>`;
}
function viewImage(src) { $('imgViewImg').src = src; $('imgView').classList.add('on'); }
function updateUnread() { const n = chats.reduce((a, c) => a + (c.unread || 0), 0); ['railUnread', 'navUnread', 'chipUnread', 'bellUnread'].forEach(id => { const e = $(id); if (!e) return; e.textContent = n; e.classList.toggle('hidden', !n); }); }
async function loadChats() { chats = await api('/api/chats'); renderChats(); }
async function loadPeople() { people = await api('/api/users'); renderPeople(); }
function renderChats() {
  updateUnread();
  const q = ($('sideSearch')?.value || '').trim().toLowerCase();
  const isReq = (c) => c.status === 'pending' && c.requestedBy !== me.id;
  const nReq = chats.filter(isReq).length; $('reqChip').classList.toggle('hidden', !nReq); $('chipReq').textContent = nReq; $('chipReq').classList.toggle('hidden', !nReq);
  let list = chats.filter(c => !c.guest && (filter === 'requests' ? isReq(c) : !isReq(c)));
  if (nav === 'teams') list = list.filter(c => c.kind === 'team');
  if (filter === 'unread') list = list.filter(c => c.unread > 0);
  if (filter === 'groups') list = list.filter(c => c.kind === 'team');
  if (q) list = list.filter(c => c.name.toLowerCase().includes(q) || (c.last?.text || '').toLowerCase().includes(q));
  $('chatList').innerHTML = list.length ? list.map(c => `
    <div class="row${cur?.id === c.id ? ' on' : ''}" onclick="openChat(${c.id})">
      ${avatarHtml(c.name, c.color, { sq: c.kind === 'team', online: c.kind === 'dm' ? c.online : undefined, avatar: c.avatar })}
      <div class="grow"><div class="name">${esc(c.name)}${c.inCall ? ' <span class="badge" style="background:var(--ok)">● ' + c.inCall + ' in call</span>' : ''}</div>
        <div class="sub">${c.status === 'pending' ? (c.requestedBy === me.id ? '<i>Request sent</i>' : '<b style="color:var(--saffron-2)">Message request</b>') : ''}${c.status === 'pending' ? ' · ' : ''}${c.last ? (c.last.deleted ? '<i>message deleted</i>' : isCallLog(c.last.text) ? callLogPreview(c.last) : esc((c.last.user_id === me.id ? 'You: ' : (c.kind === 'team' && c.last.user_name ? c.last.user_name + ': ' : '')) + (c.last.text || (c.last.duration ? '🎙 Voice note' : c.last.file_name ? '📎 ' + c.last.file_name : '')))) : (c.kind === 'team' ? c.members.length + ' members' : 'Say hi')}</div></div>
      <div class="meta">${c.last ? fmtTime(c.last.ts) : ''}${c.unread ? `<span class="badge">${c.unread}</span>` : ''}</div>
    </div>`).join('') : `<div class="empty">${filter === 'requests' ? 'No message requests.' : nReq && chats.length === nReq ? `${nReq} message request${nReq > 1 ? 's' : ''} waiting — see Requests.` : chats.length ? 'Nothing matches.' : (nav === 'teams' ? 'No teams yet.<br>Tap the pencil to create one.' : 'No chats yet.<br>Tap the pencil to start one.')}</div>`;
}
// Anyone registered, by part of their email or name (people you already chat with come from `people`)
let searchSeq = 0;
async function searchUsers(q) {
  q = q.trim(); if (q.length < 2) return [];
  const seq = ++searchSeq; const r = await api('/api/users/search?q=' + encodeURIComponent(q)).catch(() => []);
  return seq === searchSeq ? r.filter(u => !people.some(p => p.id === u.id)) : null; // null = a newer search replaced this one
}
const personRow = (p, sub) => `<div class="row" onclick="openDm(${p.id})">${avatarHtml(p.name, p.color, { online: p.online, avatar: p.avatar })}
      <div class="grow"><div class="name">${esc(p.name)}</div><div class="sub">${sub}</div></div></div>`;
async function renderPeople() {
  const q = ($('sideSearch')?.value || '').trim().toLowerCase();
  const list = q ? people.filter(p => p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q)) : people;
  const mine = list.map(p => personRow(p, (p.online ? '<span style="color:var(--ok)">● Online</span>' : 'Offline') + (p.title ? ' · ' + esc(p.title) : ''))).join('');
  const hint = '<div class="empty">Search by name or email to find anyone on Akashwani.</div>';
  $('peopleList').innerHTML = mine || (q.length < 2 ? (people.length ? '' : hint) : '<div class="muted small" style="padding:12px 20px">Searching…</div>');
  if (q.length < 2) return;
  const others = await searchUsers(q); if (others === null) return;
  $('peopleList').innerHTML = mine + (others.length ? '<div class="sec" style="padding:8px 20px 2px;font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.6px">Others on Akashwani</div>' + others.map(p => personRow(p, esc(p.email))).join('') : '')
    || '<div class="empty">Nobody found for “' + esc(q) + '”.</div>';
}
async function openDm(userId) { const c = await api('/api/chats/dm', { method: 'POST', body: { userId } }); await Promise.all([loadChats(), loadPeople()]); openChat(c.id); }

// ---------- chat view ----------
async function openChat(id) {
  cur = chats.find(c => c.id === id); if (!cur) return;
  document.body.classList.add('inchat'); $('mainEmpty').classList.add('hidden'); $('recView').classList.add('hidden'); $('chatView').classList.remove('hidden');
  socket.emit('join', id); typers = {}; renderTyping(); cancelEdit(); if (window.innerWidth < 800) togglePanel(false);
  refreshHeader(); renderChats();
  msgs = await api(`/api/chats/${id}/messages`); renderMsgs(true); markRead();
}
function togglePanel(force) {
  const on = force === undefined ? !$('panel').classList.contains('on') : force;
  $('panel').classList.toggle('on', on); if (on) renderPanel();
}
let panelTab = 'about';
function setPanelTab(t, btn) { panelTab = t; document.querySelectorAll('#panel .ptabs button').forEach(b => b.classList.toggle('on', b === btn)); ['about', 'files', 'links'].forEach(x => $('p' + x[0].toUpperCase() + x.slice(1)).classList.toggle('hidden', x !== t)); renderPanel(); }
async function renderPanel() {
  if (!cur) return; const c = cur;
  const other = c.kind === 'dm' ? c.members.find(m => m.id !== me.id) : null;
  $('pAvatar').outerHTML = avatarHtml(c.name, c.color, { sq: c.kind === 'team', online: c.kind === 'dm' ? c.online : undefined, avatar: other?.avatar }).replace('class="avatar', 'id="pAvatar" class="avatar');
  $('pAvatar').style.width = $('pAvatar').style.height = '56px'; $('pAvatar').style.fontSize = '20px';
  $('pName').textContent = c.name;
  $('pSub').textContent = c.kind === 'dm' ? (other?.title || (c.online ? 'Online' : 'Offline')) : `${c.members.length} members`;
  
  $('pBlockBtn').classList.toggle('hidden', c.kind !== 'dm'); $('pBlockText').textContent = c.blocked ? 'Unblock' : 'Block';
  // profile card
  const kv = (icon, k, v) => v ? `<div class="kv"><svg class="i"><use href="#${icon}"/></svg><div><div class="k">${k}</div><div class="v">${esc(v)}</div></div></div>` : '';
  if (other) {
    $('pProfileCard').classList.remove('hidden'); $('pEditBtn').classList.add('hidden');
    $('pProfile').innerHTML = `<div class="prof">${avatarHtml(other.name, other.color, { avatar: other.avatar })}<div><div class="pn">${esc(other.name)}</div><div class="pt">${esc(other.title || '')}</div><div class="pb">${esc(other.bio || '')}</div></div></div>${kv('i-mail', 'Email', other.email)}${kv('i-phone', 'Phone', other.phone)}`;
    $('pMembersCard').classList.add('hidden');
  } else {
    $('pProfileCard').classList.add('hidden'); $('pMembersCard').classList.remove('hidden');
    $('pMembersTitle').textContent = `Members (${c.members.length})`;
    $('pMembers').innerHTML = c.members.map(m => `<div class="mrow">${avatarHtml(m.name, m.color, { online: m.id === me.id ? true : (people.find(p => p.id === m.id)?.online), avatar: m.avatar })}<div class="grow"><div style="font-weight:600">${esc(m.name)}${m.id === me.id ? ' (you)' : ''}</div><div class="muted small">${esc(m.title || '')}</div></div></div>`).join('');
  }
  // files
  let files = []; try { files = await api(`/api/chats/${c.id}/files`); } catch {}
  const frow = (f) => { const k = fileKind(f.file_name, f.file_mime); return `<a class="frow" href="${fileUrl(f.file)}" target="_blank" style="text-decoration:none;color:inherit" onclick="${k === 'img' ? `event.preventDefault();viewImage('${fileUrl(f.file)}')` : ''}"><div class="fi ${k}" style="width:34px;height:34px;border-radius:8px;display:grid;place-items:center;color:#fff;font-weight:700;font-size:10px;background:${{ pdf: '#c43d3d', doc: '#2b579a', xls: '#217346', img: 'var(--saffron)' }[k] || 'var(--navy)'}">${(f.file_mime || '').startsWith('audio/') ? '🎙' : k === 'img' ? 'IMG' : k === 'file' ? 'FILE' : k.toUpperCase()}</div><div class="grow" style="min-width:0"><div class="fn">${esc(f.file_name)}</div><div class="fs">${fmtSize(f.file_size)} · ${fmtDay(f.ts)}</div></div></a>`; };
  $('pFilesShort').innerHTML = files.length ? files.slice(0, 3).map(frow).join('') + (files.length > 3 ? `<button class="action" onclick="setPanelTab('files',document.querySelector('#panel .ptabs button:nth-child(2)'))">See all ${files.length} files <svg class="i"><use href="#i-right"/></svg></button>` : '') : '<div class="muted small">No files shared yet.</div>';
  $('pFiles').innerHTML = `<div class="card2"><h4>Shared files (${files.length})</h4>${files.length ? files.map(frow).join('') : '<div class="muted small">No files shared yet.</div>'}</div>`;
  // linked channels: teams this person shares with you / members' other teams
  const linked = chats.filter(x => x.kind === 'team' && x.id !== c.id && (other ? x.members.some(m => m.id === other.id) : true));
  $('pLinks').innerHTML = `<div class="card2"><h4>${other ? 'Teams in common' : 'Other teams'}</h4>${linked.length ? linked.map(x => `<button class="action" onclick="openChat(${x.id})">${avatarHtml(x.name, x.color, { sq: true })}<div><div style="font-weight:600">${esc(x.name)}</div><div class="muted small">${x.members.length} members</div></div></button>`).join('') : '<div class="muted small">None yet.</div>'}</div>`;
}
function closeChat() { togglePanel(false); document.body.classList.remove('inchat'); cur = null; $('chatView').classList.add('hidden'); $('recView').classList.add('hidden'); $('mainEmpty').classList.remove('hidden'); if (nav === 'recordings') { nav = 'chats'; document.querySelectorAll('[data-nav]').forEach(b => b.classList.toggle('on', b.dataset.nav === 'chats')); } renderChats(); }
function refreshHeader() {
  const c = chats.find(x => x.id === cur.id) || cur; cur = c;
  const other = c.kind === 'dm' ? c.members.find(m => m.id !== me.id) : null;
  $('chatAvatar').outerHTML = avatarHtml(c.name, c.color, { sq: c.kind === 'team', online: c.kind === 'dm' ? c.online : undefined, avatar: other?.avatar }).replace('class="avatar', 'id="chatAvatar" class="avatar');
  $('chatTitle').textContent = c.name;
  $('chatSub').textContent = c.kind === 'dm' ? [other?.title, c.online ? 'Online' : 'Offline'].filter(Boolean).join(' · ') : c.members.map(m => m.name).join(', ');
  
  if (c.inCall) $('chatSub').textContent = `● ${c.inCall} in call · ` + $('chatSub').textContent;
  if ($('panel').classList.contains('on')) renderPanel();
  const bar = $('reqbar'); bar.classList.add('hidden'); document.querySelector('#chatView .composer').classList.remove('hidden');
  if (c.kind === 'dm' && c.blocked) { bar.innerHTML = `You blocked ${esc(c.name)}. <button class="btn ghost" onclick="toggleBlock()">Unblock</button>`; bar.classList.remove('hidden'); document.querySelector('#chatView .composer').classList.add('hidden'); }
  else if (c.status === 'pending' && c.requestedBy !== me.id) { bar.innerHTML = `<b>${esc(c.name)}</b> wants to chat with you. Accept to let them see you're online and to reply. <button class="btn" onclick="acceptRequest()">Accept</button><button class="btn danger" onclick="toggleBlock()">Block</button>`; bar.classList.remove('hidden'); document.querySelector('#chatView .composer').classList.add('hidden'); }
  else if (c.status === 'pending') { bar.innerHTML = `Request sent — ${esc(c.name)} will see your messages once they accept.`; bar.classList.remove('hidden'); }
}
async function acceptRequest() { await api(`/api/chats/${cur.id}/accept`, { method: 'POST' }).catch(e => toast(e.message)); await Promise.all([loadChats(), loadPeople()]); refreshHeader(); }
async function toggleBlock() {
  const other = cur.members.find(m => m.id !== me.id); if (!other) return;
  const c = chats.find(x => x.id === cur.id);
  try { await api(`/api/users/${other.id}/block`, { method: c.blocked ? 'DELETE' : 'POST' }); await Promise.all([loadChats(), loadPeople()]); refreshHeader(); toast(c.blocked ? 'Unblocked' : 'Blocked'); } catch (e) { toast(e.message); }
}
function renderMsgs(scrollHard) {
  const el = $('msgs'); const atBottom = scrollHard || el.scrollTop + el.clientHeight >= el.scrollHeight - 80;
  let lastDay = '', html = '';
  for (const m of msgs) {
    const day = fmtDay(m.ts); if (day !== lastDay) { html += `<div class="day">${day}</div>`; lastDay = day; }
    const mine = m.user_id === me.id;
    if (!m.deleted && isCallLog(m.text)) { html += callLogHtml(m, mine); continue; }
    const rx = {}; for (const r of m.reactions || []) (rx[r.emoji] ||= []).push(r.user_id);
    let body = '';
    if (m.deleted) body = '<div class="t del">Message deleted</div>';
    else {
      if (m.text) body += `<div class="t">${esc(m.text)}</div>`;
      if (m.file) {
        const k = fileKind(m.file_name, m.file_mime);
        if ((m.file_mime || '').startsWith('audio/') && m.duration) body += voiceHtml(m);
        else if (k === 'img') body += `<img class="imgmsg" src="${fileUrl(m.file)}" alt="" onclick="viewImage(this.src)">`;
        else body += `<a class="filecard" href="${fileUrl(m.file)}" target="_blank" download="${esc(m.file_name)}"><div class="fi ${k}">${k === 'file' ? 'FILE' : k.toUpperCase()}</div><div style="min-width:0"><div class="fn">${esc(m.file_name)}</div><div class="fs">${fmtSize(m.file_size)}</div></div><svg class="i dl"><use href="#i-download"/></svg></a>`;
      }
    }
    html += `<div class="m${mine ? ' me' : ''}" id="m${m.id}">
      <div class="avatar" style="background:${mine ? me.color : m.user_color};width:34px;height:34px;font-size:12px;align-self:flex-start;margin-top:18px">${esc(initials(mine ? me.name : m.user_name))}${(mine ? me.avatar : m.user_avatar) ? `<img src="${esc(mine ? me.avatar : m.user_avatar)}" alt="">` : ''}</div>
      <div class="col"><div class="f">${mine ? 'You' : esc(m.user_name)}<span>${fmtTime(m.ts)}</span></div>
      <div class="b">${body}
        ${Object.keys(rx).length ? `<div class="rx">${Object.entries(rx).map(([e, u]) => `<button class="${u.includes(me.id) ? 'mine' : ''}" onclick="react(${m.id},'${e}')" title="${esc(u.map(id => id === me.id ? 'You' : (cur.members.find(x => x.id === id)?.name || '?')).join(', '))}">${e} ${u.length}</button>`).join('')}</div>` : ''}
        ${m.edited ? '<div class="ts"><span class="ed">edited</span></div>' : ''}</div></div>
      ${m.deleted ? '' : `<div class="act">${['👍', '❤️', '😂', '🎉'].map(e => `<button onclick="react(${m.id},'${e}')">${e}</button>`).join('')}${mine && !m.file ? `<button onclick="startEdit(${m.id})" title="Edit">✏️</button>` : ''}${mine ? `<button onclick="delMsg(${m.id})" title="Delete">🗑</button>` : ''}</div>`}
    </div>`;
  }
  el.innerHTML = html || '<div class="empty">No messages yet. Say hello 👋</div>';
  renderSeen();
  if (atBottom) el.scrollTop = el.scrollHeight;
  // long-press / tap to open actions on touch
  el.querySelectorAll('.m .b').forEach(b => b.onclick = (e) => { if (e.target.tagName === 'BUTTON') return; const m = b.closest('.m'); const was = m.classList.contains('open'); el.querySelectorAll('.m.open').forEach(x => x.classList.remove('open')); if (!was) m.classList.add('open'); });
}
function voiceHtml(m) {
  const bars = Array.from({ length: 28 }, (_, i) => `<i style="height:${6 + Math.abs(Math.sin(i * 1.7 + m.id)) * 20}px"></i>`).join('');
  return `<div class="voice" data-src="${fileUrl(m.file)}"><button class="pl" onclick="playVoice(this)"><svg><use href="#i-play"/></svg></button><div class="wave">${bars}</div><div class="dur">${fmtDur(m.duration)}</div></div>`;
}
let voiceAudio = null;
function playVoice(btn) {
  const box = btn.closest('.voice'); const src = box.dataset.src;
  if (voiceAudio && voiceAudio.src.endsWith(src.split('?')[0]) === false) { voiceAudio.pause(); }
  if (voiceAudio && !voiceAudio.paused && voiceAudio._box === box) { voiceAudio.pause(); btn.innerHTML = '<svg><use href="#i-play"/></svg>'; return; }
  document.querySelectorAll('.voice .pl').forEach(b => b.innerHTML = '<svg><use href="#i-play"/></svg>');
  voiceAudio = new Audio(src); voiceAudio._box = box; btn.innerHTML = '<svg><use href="#i-pause"/></svg>';
  const bars = box.querySelectorAll('.wave i');
  voiceAudio.ontimeupdate = () => { const p = voiceAudio.currentTime / (voiceAudio.duration || 1); bars.forEach((b, i) => b.classList.toggle('p', i / bars.length < p)); };
  voiceAudio.onended = () => { btn.innerHTML = '<svg><use href="#i-play"/></svg>'; bars.forEach(b => b.classList.remove('p')); };
  voiceAudio.play();
}
function renderSeen() {
  document.querySelectorAll('.seen').forEach(e => e.remove());
  const lastMine = [...msgs].reverse().find(m => m.user_id === me.id); if (!lastMine || !cur) return;
  const seenBy = cur.members.filter(m => m.id !== me.id && m.last_read >= lastMine.id).map(m => m.name);
  if (!seenBy.length) return;
  const d = document.createElement('div'); d.className = 'seen'; d.textContent = cur.kind === 'dm' ? 'Seen' : 'Seen by ' + seenBy.join(', ');
  $('m' + lastMine.id)?.after(d);
}
function markRead() { const last = msgs[msgs.length - 1]; if (!last) return; api(`/api/chats/${cur.id}/read`, { method: 'POST', body: { messageId: last.id } }).catch(() => {}); const c = chats.find(x => x.id === cur.id); if (c && c.unread) { c.unread = 0; renderChats(); } }
function renderTyping() { const n = Object.values(typers); $('typing').textContent = n.length ? `${n.join(', ')} ${n.length > 1 ? 'are' : 'is'} typing…` : ''; }

// composer
const input = $('msgIn');
input.addEventListener('input', () => {
  input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 120) + 'px';
  if (!cur) return; socket.emit('typing', { chatId: cur.id, typing: true });
  clearTimeout(typingTimer); typingTimer = setTimeout(() => socket.emit('typing', { chatId: cur.id, typing: false }), 1500);
});
input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } if (e.key === 'Escape') cancelEdit(); });
async function send() {
  const text = input.value.trim(); if (!text || !cur) return;
  input.value = ''; input.style.height = 'auto'; socket.emit('typing', { chatId: cur.id, typing: false });
  try {
    if (editing) { const id = editing; cancelEdit(); await api(`/api/messages/${id}`, { method: 'PATCH', body: { text } }); }
    else await api(`/api/chats/${cur.id}/messages`, { method: 'POST', body: { text } });
  } catch (e) { toast(e.message); }
}
function startEdit(id) { const m = msgs.find(x => x.id === id); if (!m) return; editing = id; input.value = m.text; $('editbar').classList.add('on'); input.focus(); }
function cancelEdit() { if (editing) { input.value = ''; input.style.height = 'auto'; } editing = null; $('editbar').classList.remove('on'); }
async function delMsg(id) { if (confirm('Delete this message?')) await api(`/api/messages/${id}`, { method: 'DELETE' }).catch(e => toast(e.message)); }
async function react(id, emoji) { await api(`/api/messages/${id}/react`, { method: 'POST', body: { emoji } }).catch(e => toast(e.message)); }

async function sendFiles(files) {
  if (!cur || !files?.length) return;
  for (const f of files) {
    if (f.size > 100e6) { toast(`${f.name} is over 100 MB`); continue; }
    toast(`Uploading ${f.name}…`);
    try {
      const r = await fetch(`/api/chats/${cur.id}/upload?name=${encodeURIComponent(f.name)}&mime=${encodeURIComponent(f.type || 'application/octet-stream')}`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/octet-stream', 'ngrok-skip-browser-warning': '1' }, body: f });
      if (!r.ok) throw new Error((await r.json()).error);
    } catch (e) { toast('Upload failed: ' + e.message); }
  }
}
const voice = (() => {
  let rec, chunks, start, timer, stream, cancelled;
  async function begin() {
    if (!cur) return;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return toast('Microphone access is needed for voice notes'); }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(m => window.MediaRecorder?.isTypeSupported(m)) || '';
    rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); chunks = []; cancelled = false; start = Date.now();
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach(t => t.stop()); clearInterval(timer); $('recbar').classList.add('hidden'); $('voiceBtn').classList.remove('on');
      if (cancelled) return;
      const dur = Math.max(1, Math.round((Date.now() - start) / 1000)); const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      const ext = (rec.mimeType || 'audio/webm').includes('mp4') ? 'm4a' : (rec.mimeType || '').includes('ogg') ? 'ogg' : 'webm';
      try {
        const r = await fetch(`/api/chats/${cur.id}/upload?name=${encodeURIComponent('Voice note.' + ext)}&mime=${encodeURIComponent(blob.type)}&duration=${dur}`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/octet-stream', 'ngrok-skip-browser-warning': '1' }, body: blob });
        if (!r.ok) throw new Error((await r.json()).error);
      } catch (e) { toast('Voice note failed: ' + e.message); }
    };
    rec.start(250); $('recbar').classList.remove('hidden'); $('voiceBtn').classList.add('on');
    timer = setInterval(() => $('recTime').textContent = fmtDur((Date.now() - start) / 1000), 500);
  }
  return { toggle: () => (rec && rec.state === 'recording' ? rec.stop() : begin()), stop: () => rec?.state === 'recording' && rec.stop(), cancel: () => { cancelled = true; rec?.state === 'recording' && rec.stop(); } };
})();
const EMOJIS = ['😀', '😂', '😊', '😍', '🤔', '😎', '😢', '😡', '👍', '👎', '🙏', '👏', '🎉', '❤️', '🔥', '✅', '❌', '⭐', '☕', '🍕', '🎂', '🚀', '💡', '📌', '📎', '🙌', '🤝', '😴', '🥳', '😅', '🤩', '👀'];
function toggleEmoji() { const p = $('emojiPick'); if (!p.innerHTML) p.innerHTML = EMOJIS.map(e => `<button type="button" onclick="insertEmoji('${e}')">${e}</button>`).join(''); p.classList.toggle('hidden'); }
function insertEmoji(e) { const i = input; const a = i.selectionStart ?? i.value.length; i.value = i.value.slice(0, a) + e + i.value.slice(i.selectionEnd ?? a); i.focus(); i.selectionStart = i.selectionEnd = a + e.length; $('emojiPick').classList.add('hidden'); }
async function globalSearch(q) {
  q = q.trim().toLowerCase(); const box = $('gResults'); if (!q) return box.classList.add('hidden');
  const others = await searchUsers(q); if (others === null) return; // a newer keystroke is already searching
  const cs = chats.filter(c => c.name.toLowerCase().includes(q)).slice(0, 5), ps = people.filter(p => p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q)).slice(0, 5), fs = allFiles.filter(f => f.file_name.toLowerCase().includes(q)).slice(0, 5);
  box.innerHTML = (cs.length ? '<div class="sec">Conversations</div>' + cs.map(c => `<div class="row" onclick="openChat(${c.id});$('gSearch').value='';$('gResults').classList.add('hidden')">${avatarHtml(c.name, c.color, { sq: c.kind === 'team', avatar: c.avatar })}<div class="grow"><div class="name">${esc(c.name)}</div></div></div>`).join('') : '')
    + (ps.length ? '<div class="sec">People</div>' + ps.map(p => `<div class="row" onclick="openDm(${p.id});$('gSearch').value='';$('gResults').classList.add('hidden')">${avatarHtml(p.name, p.color, { online: p.online, avatar: p.avatar })}<div class="grow"><div class="name">${esc(p.name)}</div><div class="sub">${esc(p.email)}</div></div></div>`).join('') : '')
    + (others.length ? '<div class="sec">Others on Akashwani</div>' + others.slice(0, 8).map(p => `<div class="row" onclick="openDm(${p.id});$('gSearch').value='';$('gResults').classList.add('hidden')">${avatarHtml(p.name, p.color, { avatar: p.avatar })}<div class="grow"><div class="name">${esc(p.name)}</div><div class="sub">${esc(p.email)}</div></div></div>`).join('') : '')
    + (fs.length ? '<div class="sec">Files</div>' + fs.map(f => fileRow(f, true)).join('') : '')
    || '<div class="muted small" style="padding:12px">No results</div>';
  box.classList.remove('hidden');
}
document.addEventListener('click', (e) => { if (!e.target.closest('.gsearch')) $('gResults')?.classList.add('hidden'); if (!e.target.closest('.inputwrap')) $('emojiPick')?.classList.add('hidden'); });

// ---------- new chat / members ----------
function pickList(el, list) { el.innerHTML = list.length ? list.map(p => `<label><input type="checkbox" value="${p.id}">${avatarHtml(p.name, p.color, { online: p.online })}<span>${esc(p.name)}</span></label>`).join('') : '<div class="muted" style="padding:10px">Nobody else has signed up yet.</div>'; }
let found = [];
function openNew() { $('newTeamName').value = ''; $('newEmail').value = ''; $('newFound').innerHTML = ''; found = []; pickList($('newPick'), people); $('newDlg').classList.add('on'); }
async function lookupEmail() {
  const email = $('newEmail').value.trim(); if (!email) return;
  try { const u = await api('/api/users/lookup', { method: 'POST', body: { email } }); if (!found.some(f => f.id === u.id)) found.push(u); $('newEmail').value = '';
    $('newFound').innerHTML = found.map(u => `<label style="display:flex;align-items:center;gap:10px;padding:6px 0"><input type="checkbox" value="${u.id}" checked>${avatarHtml(u.name, u.color, { avatar: u.avatar })}<span>${esc(u.name)}</span></label>`).join('');
  } catch (e) { toast(e.message); }
}
// "📵 Missed video call" messages are posted by the server when a ring goes unanswered
const isCallLog = (t) => /^📵 (Missed|Declined) (video|voice) call$/.test(t || '');
const missedSvg = '<svg class="i"><use href="#i-missed"/></svg>';
function callLogPreview(m) {
  const video = m.text.includes('video'), mine = m.user_id === me.id;
  return mine ? `${missedSvg} ${video ? 'Video' : 'Voice'} call · no answer` : `<span class="missed">${missedSvg} ${esc(m.text.slice(3))}</span>`;
}
function callLogHtml(m, mine) {
  const video = m.text.includes('video'), what = m.text.slice(3);
  const label = mine ? `${video ? 'Video' : 'Voice'} call · ${what.startsWith('Declined') ? 'declined' : 'no answer'}` : (cur?.kind === 'team' ? `${what} from ${esc(m.user_name)}` : what);
  return `<div class="calllog${mine ? '' : ' missed'}" id="m${m.id}">${missedSvg}<span>${label}</span><span class="ts">${fmtTime(m.ts)}</span><button onclick="startCall(${m.chat_id}, true, ${video})">Call back</button></div>`;
}
function closeDlg(id) { $(id).classList.remove('on'); }
async function createNew() {
  const ids = [...$('newPick').querySelectorAll('input:checked'), ...$('newFound').querySelectorAll('input:checked')].map(i => +i.value); const name = $('newTeamName').value.trim();
  try {
    let c;
    if (name) c = await api('/api/chats/team', { method: 'POST', body: { name, memberIds: ids } });
    else if (ids.length === 1) c = await api('/api/chats/dm', { method: 'POST', body: { userId: ids[0] } });
    else return toast('Enter a team name, or pick exactly one person for a direct chat');
    closeDlg('newDlg'); await Promise.all([loadChats(), loadPeople()]); openChat(c.id);
  } catch (e) { toast(e.message); }
}
let memberFound = [], memberMode = 'chat';
function openAddMember(mode = 'chat') {
  memberMode = mode; memberFound = []; $('memberFound').innerHTML = ''; $('memberEmail').value = '';
  const c = mode === 'call' ? callChat : cur;
  $('memberTitle').textContent = mode === 'call' ? 'Add people to this call' : 'Add people';
  $('memberHint').textContent = mode === 'call' ? 'They will be rung and join this call.' : c.kind === 'dm' ? 'This starts a new group chat with everyone.' : '';
  pickList($('memberPick'), people.filter(p => !c.members.some(m => m.id === p.id))); $('memberDlg').classList.add('on');
}
async function lookupMemberEmail() {
  const email = $('memberEmail').value.trim(); if (!email) return;
  try { const u = await api('/api/users/lookup', { method: 'POST', body: { email } }); if (!memberFound.some(f => f.id === u.id)) memberFound.push(u); $('memberEmail').value = '';
    $('memberFound').innerHTML = memberFound.map(u => `<label style="display:flex;align-items:center;gap:10px;padding:6px 0"><input type="checkbox" value="${u.id}" checked>${avatarHtml(u.name, u.color, { avatar: u.avatar })}<span>${esc(u.name)}</span></label>`).join('');
  } catch (e) { toast(e.message); }
}
async function addMembers() {
  const ids = [...$('memberPick').querySelectorAll('input:checked'), ...$('memberFound').querySelectorAll('input:checked')].map(i => +i.value);
  closeDlg('memberDlg'); if (!ids.length) return;
  if (memberMode === 'call') { socket.emit('call:invite', { chatId: callChat.id, userIds: ids }); return toast('Ringing…'); }
  try { const r = await api(`/api/chats/${cur.id}/members`, { method: 'POST', body: { userIds: ids } }); await Promise.all([loadChats(), loadPeople()]); if (r.created) openChat(r.chatId); else refreshHeader(); }
  catch (e) { toast(e.message); }
}
function openCallInvite() { openAddMember('call'); }

// ---------- calls ----------
const LK = window.LivekitClient;
let room = null, callChat = null, recording = false, handUp = false, facing = 'user', ring = null, incomingCall = null;
async function startCall(chatId, ringOthers, withVideo = true) {
  if (room) { expandCall(); return toast('Already in a call'); }
  callChat = chats.find(c => c.id === chatId); if (!callChat) return;
  saveCallState({ chatId, video: withVideo, name: callChat.name, kind: callChat.kind, guest: !!callChat.guest });
  $('callTitle').textContent = callChat.name; $('grid').innerHTML = ''; $('grid').classList.remove('stage'); layout = 'auto'; $('call').classList.add('on'); $('call').classList.remove('mini'); setRec(false); handUp = false; $('handBtn').classList.remove('on');
  $('callChatBtn').classList.toggle('hidden', !!callChat.guest); $('audioUnlock').classList.remove('on');
  if (ringOthers) socket.emit('call:ring', { chatId, video: withVideo });
  try {
    const { token: t, url } = await api(`/api/chats/${chatId}/call-token`);
    room = new LK.Room({ adaptiveStream: true, dynacast: true });
    room.on(LK.RoomEvent.TrackSubscribed, (track, pub, p) => attach(track, p, pub.source))
        .on(LK.RoomEvent.TrackUnsubscribed, (track, pub, p) => detach(track, p, pub.source))
        .on(LK.RoomEvent.LocalTrackPublished, (pub) => { if (pub.track?.kind !== 'video') return; attach(pub.track, room.localParticipant, pub.source); if (pub.source === LK.Track.Source.Camera) applyBackground(); })
        .on(LK.RoomEvent.LocalTrackUnpublished, (pub) => pub.track && detach(pub.track, room.localParticipant, pub.source))
        .on(LK.RoomEvent.TrackMuted, (pub, p) => pub.source === LK.Track.Source.Camera && camTile(p).classList.remove('vid'))
        .on(LK.RoomEvent.TrackUnmuted, (pub, p) => pub.source === LK.Track.Source.Camera && pub.track && attach(pub.track, p, pub.source))
        .on(LK.RoomEvent.ActiveSpeakersChanged, (ps) => { const ids = new Set(ps.map(p => p.identity)); $('grid').querySelectorAll('.tile.cam').forEach(t => t.classList.toggle('speaking', ids.has(t.dataset.p))); })
        .on(LK.RoomEvent.ParticipantConnected, (p) => { camTile(p); updateCount(); callNotice(p, true); })
        .on(LK.RoomEvent.ParticipantDisconnected, (p) => { updateCount(); callNotice(p, false); document.querySelectorAll(`audio[data-p="${p.identity}"]`).forEach(e => e.remove()); $('grid').querySelectorAll(`[data-p="${p.identity}"]`).forEach(e => e.remove()); applyLayout(); })
        .on(LK.RoomEvent.AudioPlaybackStatusChanged, () => $('audioUnlock').classList.toggle('on', !room?.canPlaybackAudio))
        .on(LK.RoomEvent.DataReceived, (payload, p) => { try { onData(JSON.parse(new TextDecoder().decode(payload)), p); } catch {} })
        .on(LK.RoomEvent.Disconnected, (reason) => onDisconnected(reason, chatId, withVideo));
    await room.connect(url, t);
    if (!room.canPlaybackAudio) $('audioUnlock').classList.add('on'); // e.g. rejoined after a refresh: the browser needs one tap before it plays sound
    camTile(room.localParticipant); room.remoteParticipants.forEach(p => camTile(p));
    if (withVideo) await room.localParticipant.enableCameraAndMicrophone().catch(e => toast('Camera/mic: ' + e.message));
    else { await room.localParticipant.setMicrophoneEnabled(true).catch(e => toast('Mic: ' + e.message)); $('camBtn').classList.remove('on'); $('camBtn').firstChild.textContent = '🚫'; }
    updateCount(); socket.emit('call:joined', { chatId }); reconnectTries = 0; setupAutoPip();
  } catch (e) { toast('Could not join: ' + e.message); endCall(); }
}
// Everyone gets a camera tile as soon as they join; it shows their initials until (and whenever) their camera is off
const callPerson = (p) => [...(callChat?.members || []), ...people].find(m => String(m.id) === p.identity) || (p.isLocal ? me : {});
function camTile(p) {
  let tile = $('grid').querySelector(`.tile.cam[data-p="${p.identity}"]`); if (tile) return tile;
  const who = callPerson(p), name = p.name || who.name || p.identity;
  tile = $('grid').ownerDocument.createElement('div'); tile.className = 'tile cam' + (p.isLocal ? ' local' : ''); tile.dataset.p = p.identity;
  tile.innerHTML = `<div class="ph">${avatarHtml(name, who.color, { avatar: who.avatar })}</div><div class="lbl">${esc(name)}${p.isLocal ? ' (you)' : ''}</div><div class="hand hidden">✋</div><button class="pin" title="Pin" onclick="togglePin(this, event)">📌</button>`;
  ($('grid').querySelector('.strip') || $('grid')).appendChild(tile); applyLayout();
  return tile;
}
function attach(track, p, source) {
  if (track.kind === 'audio') { const a = track.attach(); a.dataset.p = p.identity; document.body.appendChild(a); return; }
  if (source !== LK.Track.Source.ScreenShare) {
    const tile = camTile(p); tile.querySelector('video')?.remove();
    const v = track.attach(); v.setAttribute('playsinline', ''); tile.prepend(v); tile.classList.toggle('vid', !track.isMuted); return;
  }
  const tile = $('grid').ownerDocument.createElement('div'); tile.className = 'tile share' + (p.isLocal ? ' local selfshare' : ''); tile.dataset.p = p.identity;
  const v = track.attach(); v.setAttribute('playsinline', ''); tile.appendChild(v);
  tile.insertAdjacentHTML('beforeend', `<div class="lbl">${p.isLocal ? 'You are sharing your screen' : esc(p.name || p.identity) + ' — screen'}</div>${p.isLocal ? '' : '<button class="pin" title="Pin" onclick="togglePin(this, event)">📌</button><button class="fit" title="Fit to window (double-click)" onclick="fitShare(this, event)">⛶</button>'}`);
  if (!p.isLocal) tile.ondblclick = () => fitShare(tile);
  $('grid').prepend(tile);
  if (!p.isLocal && layout === 'auto') applyLayout('stage'); else applyLayout();
}
function detach(track, p, source) {
  track.detach(); // LiveKit may already have detached the element, so find tiles by participant
  if (source === LK.Track.Source.ScreenShare) { $('grid').querySelectorAll(`.tile.share[data-p="${p.identity}"]`).forEach(t => t.remove()); exitShareFullscreen(); }
  else if (track.kind === 'video') { const t = $('grid').querySelector(`.tile.cam[data-p="${p.identity}"]`); t?.querySelector('video')?.remove(); t?.classList.remove('vid'); }
  applyLayout();
}
// Shared screen fills the whole window/monitor (Esc or ⛶ again to exit)
function fitShare(el, ev) {
  ev?.stopPropagation(); const tile = el.closest('.tile'), d = tile.ownerDocument; // the call may be in the pop-out window
  if (d.fullscreenElement || d.webkitFullscreenElement) return exitShareFullscreen();
  if (tile.classList.contains('maxi')) return tile.classList.remove('maxi');
  const go = tile.requestFullscreen || tile.webkitRequestFullscreen; // iPhone Safari has neither → fill the app window instead
  if (go) Promise.resolve(go.call(tile)).catch(() => tile.classList.add('maxi')); else tile.classList.add('maxi');
}
function exitShareFullscreen() {
  const d = $('grid')?.ownerDocument || document;
  d.querySelectorAll('.tile.maxi').forEach(t => t.classList.remove('maxi'));
  if (d.fullscreenElement || d.webkitFullscreenElement) Promise.resolve((d.exitFullscreen || d.webkitExitFullscreen).call(d)).catch(() => {});
}
let layout = 'auto'; // 'auto' = stage when someone shares, grid otherwise; user can force 'grid' or 'stage'
function applyLayout(force) {
  const g = $('grid');
  const pinned = g.querySelector('.tile.pinned'), share = g.querySelector('.tile.share:not(.selfshare)');
  const main = pinned || share; // what goes on the stage
  const mode = force || (layout === 'auto' ? (main ? 'stage' : 'grid') : layout);
  let strip = g.querySelector('.strip');
  if ((mode === 'stage' || mode === 'focus') && main) {
    if (!strip) { strip = document.createElement('div'); strip.className = 'strip'; g.appendChild(strip); }
    g.querySelectorAll('.tile.cam, .tile.share:not(.selfshare)').forEach(t => { if (t === main) { t.classList.add('onstage'); g.prepend(t); } else { t.classList.remove('onstage'); strip.appendChild(t); } });
    g.classList.add('stage'); g.classList.toggle('focus', mode === 'focus');
  } else {
    if (strip) { [...strip.children].forEach(t => g.appendChild(t)); strip.remove(); }
    g.querySelectorAll('.onstage').forEach(t => t.classList.remove('onstage'));
    g.classList.remove('stage', 'focus');
  }
  pickMiniTile();
  $('layoutBtn').firstChild.textContent = g.classList.contains('focus') ? '▢' : g.classList.contains('stage') ? '▣' : '▦';
  fitGrid();
}
function fitGrid() {
  const g = $('grid'); if (!g) return;
  if (g.classList.contains('stage')) { g.style.gridTemplateColumns = ''; return; }
  const tiles = [...g.children].filter(t => t.classList.contains('tile') && !t.classList.contains('share'));
  const n = tiles.length; if (!n) return;
  const W = g.clientWidth - 12, H = g.clientHeight - 12, gap = 6;
  let best = { w: 0, cols: 1 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols); const w = Math.min((W - gap * (cols - 1)) / cols, ((H - gap * (rows - 1)) / rows) * 4 / 3);
    if (w > best.w) best = { w, cols };
  }
  const w = Math.max(best.w, 110); // below this, scroll instead of shrinking further
  g.style.gridTemplateColumns = `repeat(${Math.max(1, Math.min(best.cols, Math.floor((W + gap) / (w + gap))))}, ${Math.floor(w)}px)`;
}
new ResizeObserver(() => room && fitGrid()).observe($('grid'));
function toggleLayout() {
  const m = $('layoutMenu'); if (m) return m.remove();
  const menu = document.createElement('div'); menu.id = 'layoutMenu'; menu.className = 'layoutMenu';
  menu.innerHTML = [['auto', '✨ Automatic', 'Stage when someone shares or is pinned'], ['grid', '▦ Gallery', 'Everyone the same size'], ['stage', '▣ Stage', 'Content large, people on the side'], ['focus', '▢ Focus', 'Content only, hide people']]
    .map(([v, t, d]) => `<button class="${layout === v ? 'on' : ''}" onclick="layout='${v}';applyLayout();document.getElementById('layoutMenu')?.remove()"><b>${t}</b><span>${d}</span></button>`).join('');
  $('layoutBtn').appendChild(menu); setTimeout(() => menu.ownerDocument.addEventListener('click', () => menu.remove(), { once: true }), 0);
}
function togglePin(btn, ev) {
  ev?.stopPropagation(); const tile = btn.closest('.tile'); const was = tile.classList.contains('pinned');
  $('grid').querySelectorAll('.tile.pinned').forEach(t => t.classList.remove('pinned'));
  if (!was) tile.classList.add('pinned'); applyLayout(); toast(was ? 'Unpinned' : 'Pinned — only you see this layout');
}
function updateCount() { if (room) $('callCount').textContent = `${room.remoteParticipants.size + 1} in call`; }
function onData(d, p) {
  if (d.type === 'recording') setRec(d.state === 'started', d.by, true);
  if (d.type === 'hand') $('grid').querySelectorAll(`.tile.cam[data-p="${p.identity}"] .hand`).forEach(h => h.classList.toggle('hidden', !d.up));
}
const sendData = (obj) => room?.localParticipant.publishData(new TextEncoder().encode(JSON.stringify(obj)), { reliable: true });
async function toggleMic() { const on = !room.localParticipant.isMicrophoneEnabled; await room.localParticipant.setMicrophoneEnabled(on); $('micBtn').classList.toggle('on', on); $('micBtn').firstChild.textContent = on ? '🎤' : '🔇'; }
async function toggleCam() { const on = !room.localParticipant.isCameraEnabled; await room.localParticipant.setCameraEnabled(on); $('camBtn').classList.toggle('on', on); $('camBtn').firstChild.textContent = on ? '📷' : '🚫'; }
async function flip() { const pub = room.localParticipant.getTrackPublication(LK.Track.Source.Camera); if (!pub?.track) return; facing = facing === 'user' ? 'environment' : 'user'; await pub.track.restartTrack({ facingMode: facing }); $('grid').querySelector('.tile.local.cam')?.classList.toggle('local', facing === 'user'); }
async function toggleShare() { try { const on = !room.localParticipant.isScreenShareEnabled; await room.localParticipant.setScreenShareEnabled(on, { audio: true }); $('shareBtn').classList.toggle('on', room.localParticipant.isScreenShareEnabled); } catch (e) { if (e.name !== 'NotAllowedError') toast('Share: ' + e.message); } }
async function toggleHand() { handUp = !handUp; $('handBtn').classList.toggle('on', handUp); $('grid').querySelector(`.tile.cam[data-p="${room.localParticipant.identity}"] .hand`)?.classList.toggle('hidden', !handUp); await sendData({ type: 'hand', up: handUp }); }
async function hangup() { leaving = true; saveCallState(null); if (recording) await browserRec.stop().catch(() => {}); await room?.disconnect(); endCall(); leaving = false; }
function endCall() { bgProcessor = null; $('bgPanel')?.classList.remove('on'); exitShareFullscreen(); closePip(); $('call').classList.remove('mini'); if (callChat) socket.emit('call:left', { chatId: callChat.id }); if (callChat?.guest) { chats = chats.filter(c => !c.guest); renderChats(); } room = null; callChat = null; $('call').classList.remove('on'); document.querySelectorAll('audio[data-p]').forEach(a => a.remove()); }

// ---------- keep the call alive: mini window, chat while in a call, pop-out, survive refresh ----------
let leaving = false, reconnectTries = 0;
const CALL_KEY = 'akashwani.call';
function saveCallState(st) { try { st ? sessionStorage.setItem(CALL_KEY, JSON.stringify({ ...st, at: Date.now() })) : sessionStorage.removeItem(CALL_KEY); } catch {} }
// After a refresh (or the tab being reloaded by the phone) put the person straight back into the call they were in.
async function resumeCall() {
  let st; try { st = JSON.parse(sessionStorage.getItem(CALL_KEY) || 'null'); } catch {}
  if (!st || room || Date.now() - st.at > 6 * 3600e3) return saveCallState(null);
  if (!chats.find(c => c.id === st.chatId)) chats.push({ id: st.chatId, kind: st.kind, name: st.name, members: [], guest: true });
  toast('Rejoining your call…'); startCall(st.chatId, false, st.video);
}
function onDisconnected(reason, chatId, video) {
  const R = LK.DisconnectReason || {};
  const final = leaving || [R.CLIENT_INITIATED, R.DUPLICATE_IDENTITY, R.PARTICIPANT_REMOVED, R.ROOM_DELETED].includes(reason);
  const guest = callChat?.guest; endCall();
  if (final || reconnectTries >= 3) { saveCallState(null); return; }
  reconnectTries++; toast('Connection lost — rejoining the call…');
  if (guest && !chats.find(c => c.id === chatId)) { const st = JSON.parse(sessionStorage.getItem(CALL_KEY) || '{}'); chats.push({ id: chatId, kind: st.kind, name: st.name, members: [], guest: true }); }
  setTimeout(() => { if (!room) startCall(chatId, false, video); }, 1500 * reconnectTries);
}
// Ask before a refresh / closing the tab drops the call.
window.addEventListener('beforeunload', (e) => { if (room) { e.preventDefault(); e.returnValue = ''; } });
async function unlockAudio() { try { await room?.startAudio(); } catch {} $('audioUnlock').classList.toggle('on', !!room && !room.canPlaybackAudio); }
function pickMiniTile() {
  const g = $('grid'); if (!g) return; g.querySelectorAll('.tile.mm').forEach(t => t.classList.remove('mm'));
  const t = g.querySelector('.tile.onstage') || g.querySelector('.tile.share:not(.selfshare)') || g.querySelector('.tile.cam:not(.local)') || g.querySelector('.tile.cam');
  t?.classList.add('mm');
}
function minimizeCall() { if (!room || pipWin) return; const c = $('call'); c.classList.add('mini'); c.style.left = c.style.top = c.style.right = c.style.bottom = ''; pickMiniTile(); }
function expandCall() { if (pipWin) { pipWin.focus?.(); return; } const c = $('call'); c.classList.remove('mini'); c.style.left = c.style.top = c.style.right = c.style.bottom = ''; }
// Chat in the call: shrink the call to a floating window and open that chat's messages beside it.
function openCallChat() {
  if (!callChat || callChat.guest) return;
  if (!pipWin) minimizeCall();
  if (nav !== 'chats') setNav('chats');
  if (cur?.id !== callChat.id || $('chatView').classList.contains('hidden')) openChat(callChat.id);
  setTimeout(() => $('msgIn')?.focus(), 250);
}
// Drag the mini window around by its title bar.
(() => {
  let d = null;
  document.addEventListener('pointerdown', (e) => {
    const c = $('call'); if (!c?.classList.contains('mini') || !e.target.closest('#callTop') || e.target.closest('button')) return;
    const r = c.getBoundingClientRect(); d = { dx: e.clientX - r.left, dy: e.clientY - r.top, w: r.width, h: r.height }; e.preventDefault();
  });
  document.addEventListener('pointermove', (e) => {
    if (!d) return; const c = $('call');
    const x = Math.max(4, Math.min(innerWidth - d.w - 4, e.clientX - d.dx)), y = Math.max(4, Math.min(innerHeight - d.h - 4, e.clientY - d.dy));
    Object.assign(c.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto' });
  });
  document.addEventListener('pointerup', () => { d = null; });
})();
// Pop-out: move the call into an always-on-top floating window that stays visible when switching tabs or apps.
const CALL_FNS = ['toggleBgPanel', 'pickBg', 'uploadBg', 'toggleMic', 'toggleCam', 'flip', 'toggleShare', 'toggleHand', 'toggleLayout', 'openCallInvite', 'toggleRec', 'hangup', 'togglePin', 'applyLayout', 'unlockAudio', 'openCallChat', 'expandCall'];
async function popOutCall() {
  if (!room) return;
  if (pipWin) return pipWin.focus?.();
  if ('documentPictureInPicture' in window) {
    try {
      const w = await documentPictureInPicture.requestWindow({ width: 420, height: 340 });
      pipWin = w;
      document.querySelectorAll('link[rel="stylesheet"], style').forEach(n => w.document.head.appendChild(n.cloneNode(true)));
      w.document.body.className = 'pip';
      CALL_FNS.forEach(f => { w[f] = (...a) => window[f](...a); });
      w.openCallChat = () => { window.focus(); openCallChat(); };
      Object.defineProperty(w, 'layout', { get: () => layout, set: (v) => { layout = v; } });
      const c = $('call'); c.classList.remove('mini'); c.style.left = c.style.top = c.style.right = c.style.bottom = '';
      w.document.body.appendChild(c);
      c.querySelectorAll('video').forEach(v => v.play().catch(() => {}));
      w.addEventListener('pagehide', () => {
        const el = w.document.getElementById('call'); pipWin = null;
        if (el) { document.body.appendChild(el); el.querySelectorAll('video').forEach(v => v.play().catch(() => {})); if (room && !document.hidden) el.classList.add('mini'); pickMiniTile(); }
      });
      return;
    } catch (e) { pipWin = null; if (e.name !== 'NotAllowedError') console.warn(e); }
  }
  // Fallback (Safari / Firefox): float the main video in the browser's own picture-in-picture.
  const v = $('grid').querySelector('.tile.mm video') || $('grid').querySelector('.tile:not(.local) video') || $('grid').querySelector('video');
  if (v?.requestPictureInPicture) { try { await v.requestPictureInPicture(); minimizeCall(); return; } catch {} }
  minimizeCall(); toast('Your browser cannot pop the call out — it keeps running in the mini window');
}
function closePip() {
  if (!pipWin) { if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {}); return; }
  const w = pipWin, el = w.document.getElementById('call'); pipWin = null;
  if (el) document.body.appendChild(el);
  w.close();
}
// Chrome can pop the call out by itself when you switch to another tab or app.
function setupAutoPip() { try { navigator.mediaSession?.setActionHandler('enterpictureinpicture', () => { if (room && !pipWin) popOutCall(); }); } catch {} }
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !room) return;
  // coming back to the tab: make sure the camera/videos are running again (mobile browsers pause them in the background)
  $('grid')?.querySelectorAll('video').forEach(v => v.paused && v.play().catch(() => {}));
  if (!room.canPlaybackAudio) $('audioUnlock').classList.add('on');
});

// Pop-up when someone joins or leaves the call — shown inside the call (also in the mini / pop-out window),
// with a soft chime, and as a system notification if you are in another tab or app.
function callNotice(p, joined) {
  const name = p.name || p.identity || 'Someone';
  const box = $('callNotices'); if (!box) return;
  const el = box.ownerDocument.createElement('div'); el.className = 'cnotice' + (joined ? '' : ' left');
  el.innerHTML = `<span class="cav">${esc(initials(name))}</span><span><b>${esc(name)}</b> ${joined ? 'joined the call' : 'left the call'}</span>`;
  box.appendChild(el); setTimeout(() => el.classList.add('out'), 4000); setTimeout(() => el.remove(), 4500);
  while (box.children.length > 3) box.firstChild.remove();
  if (joined) {
    chime();
    if (document.hidden && !pipWin && 'Notification' in window && Notification.permission === 'granted') try { new Notification(`${name} joined the call`, { body: callChat?.name || '', tag: 'call-join' }); } catch {}
  }
}
function chime() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)(), g = ctx.createGain(); g.connect(ctx.destination);
    [[523, 0], [784, 0.12]].forEach(([f, t]) => { const o = ctx.createOscillator(); o.frequency.value = f; o.connect(g); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.18); });
    g.gain.setValueAtTime(0.12, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45); setTimeout(() => ctx.close(), 800);
  } catch {}
}

// ---------- background effects: blur, themes, your own picture (runs in the browser, video never leaves the device) ----------
const BG_KEY = 'akashwani.bg', BG_CUSTOM_KEY = 'akashwani.bg.custom';
let bgChoice = (() => { try { return JSON.parse(localStorage.getItem(BG_KEY)) || { id: 'none' }; } catch { return { id: 'none' }; } })();
let bgProcessor = null; const bgCache = {};
const BG_THEMES = [['sunrise', 'Saffron sunrise'], ['night', 'Navy night'], ['mandala', 'Mandala'], ['studio', 'Warm studio'], ['forest', 'Forest'], ['ocean', 'Ocean']];
const BG_BLURS = { blur: 6, blurmax: 16 };
let mandalaImg = null; (() => { const i = new Image(); i.onload = () => { mandalaImg = i; Object.keys(bgCache).forEach(k => k.startsWith('mandala') && delete bgCache[k]); }; i.src = 'mandala.svg'; })();
function drawTheme(id, W, H) {
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'), s = W / 1280;
  const lin = (stops, x0 = 0, y0 = 0, x1 = 0, y1 = H) => { const g = x.createLinearGradient(x0, y0, x1, y1); stops.forEach(([o, col]) => g.addColorStop(o, col)); return g; };
  const rad = (cx, cy, r, stops) => { const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); stops.forEach(([o, col]) => g.addColorStop(o, col)); return g; };
  const dots = (n, seed, col, rMin, rMax) => { let v = seed; const rnd = () => (v = (v * 9301 + 49297) % 233280) / 233280; for (let i = 0; i < n; i++) { x.globalAlpha = 0.15 + rnd() * 0.35; x.fillStyle = col; x.beginPath(); x.arc(rnd() * W, rnd() * H, (rMin + rnd() * (rMax - rMin)) * s, 0, 7); x.fill(); } x.globalAlpha = 1; };
  if (id === 'sunrise') { x.fillStyle = lin([[0, '#f6c66b'], [0.55, '#e8912d'], [1, '#b4532a']]); x.fillRect(0, 0, W, H); x.fillStyle = rad(W * 0.72, H * 0.62, 420 * s, [[0, 'rgba(255,244,214,.95)'], [0.35, 'rgba(255,220,150,.5)'], [1, 'rgba(255,200,120,0)']]); x.fillRect(0, 0, W, H); x.fillStyle = 'rgba(120,50,20,.25)'; x.beginPath(); x.moveTo(0, H); x.quadraticCurveTo(W * 0.3, H * 0.72, W * 0.6, H * 0.86); x.quadraticCurveTo(W * 0.85, H * 0.95, W, H * 0.8); x.lineTo(W, H); x.fill(); }
  else if (id === 'night') { x.fillStyle = lin([[0, '#06152a'], [1, '#123a66']]); x.fillRect(0, 0, W, H); dots(140, 7, '#fff', 0.6, 1.8); x.fillStyle = rad(W * 0.8, H * 0.2, 90 * s, [[0, 'rgba(255,248,225,.95)'], [0.5, 'rgba(255,240,200,.3)'], [1, 'rgba(255,240,200,0)']]); x.fillRect(0, 0, W, H); }
  else if (id === 'mandala') { x.fillStyle = lin([[0, '#0f3b66'], [1, '#0a2747']], 0, 0, W, H); x.fillRect(0, 0, W, H); if (mandalaImg) { x.globalAlpha = 0.22; const m = H * 1.25; x.drawImage(mandalaImg, W * 0.62, H * 0.5 - m / 2, m, m); x.drawImage(mandalaImg, -m * 0.55, -m * 0.45, m * 0.8, m * 0.8); x.globalAlpha = 1; } x.fillStyle = 'rgba(232,145,45,.9)'; x.fillRect(0, H - 8 * s, W, 8 * s); }
  else if (id === 'studio') { x.fillStyle = lin([[0, '#f4ece0'], [0.7, '#e9dcc6'], [0.7, '#c9a77d'], [1, '#a9835a']]); x.fillRect(0, 0, W, H); x.fillStyle = rad(W * 0.3, H * 0.2, W * 0.6, [[0, 'rgba(255,255,255,.55)'], [1, 'rgba(255,255,255,0)']]); x.fillRect(0, 0, W, H * 0.7); x.fillStyle = 'rgba(15,59,102,.08)'; for (let i = 0; i < 3; i++) x.fillRect(W * (0.08 + i * 0.12), H * 0.18, W * 0.08, H * 0.34); x.fillStyle = '#3d7a4a'; x.beginPath(); x.ellipse(W * 0.9, H * 0.52, 60 * s, 110 * s, 0, 0, 7); x.fill(); x.fillStyle = '#8a5a35'; x.fillRect(W * 0.87, H * 0.6, W * 0.06, H * 0.1); }
  else if (id === 'forest') { x.fillStyle = lin([[0, '#a8d5a2'], [0.5, '#3f7d4e'], [1, '#1d3d27']]); x.fillRect(0, 0, W, H); dots(40, 3, '#fffbe0', 20, 70); x.fillStyle = 'rgba(20,50,30,.35)'; for (let i = 0; i < 9; i++) x.fillRect(W * (0.05 + i * 0.11), 0, W * 0.018, H); }
  else if (id === 'ocean') { x.fillStyle = lin([[0, '#bfe9f2'], [0.45, '#3fa7c4'], [1, '#0d5b7c']]); x.fillRect(0, 0, W, H); x.strokeStyle = 'rgba(255,255,255,.25)'; x.lineWidth = 3 * s; for (let r = 0; r < 6; r++) { x.beginPath(); const y = H * (0.5 + r * 0.09); for (let i = 0; i <= 40; i++) x.lineTo((W / 40) * i, y + Math.sin(i * 0.8 + r) * 8 * s); x.stroke(); } }
  return c;
}
function bgUrl(id, small) {
  if (id === 'custom') return localStorage.getItem(BG_CUSTOM_KEY);
  const k = id + (small ? ':s' : ''); return bgCache[k] ||= drawTheme(id, small ? 192 : 1280, small ? 108 : 720).toDataURL('image/jpeg', 0.88);
}
const bgSupported = () => !!window.LKProcessors?.supportsBackgroundProcessors?.();
function bgOptions(ch) {
  if (BG_BLURS[ch.id]) return { mode: 'background-blur', blurRadius: BG_BLURS[ch.id] };
  if (ch.id !== 'none') { const url = bgUrl(ch.id); if (url) return { mode: 'virtual-background', imagePath: url }; }
  return { mode: 'disabled' };
}
async function applyBackground() {
  const track = room?.localParticipant.getTrackPublication(LK.Track.Source.Camera)?.track; if (!track) return;
  const opts = bgOptions(bgChoice);
  try {
    if (opts.mode === 'disabled') { if (track.getProcessor?.()) await track.stopProcessor(); bgProcessor = null; return; }
    if (!bgSupported()) { toast('Background effects are not supported in this browser — try Chrome, Edge or a recent Safari'); return; }
    if (bgProcessor && track.getProcessor?.() === bgProcessor) await bgProcessor.switchTo(opts);
    else { bgProcessor = LKProcessors.BackgroundProcessor({ ...opts, assetPaths: { tasksVisionFileSet: location.origin + '/vendor/mediapipe', modelAssetPath: location.origin + '/vendor/selfie_segmenter.tflite' } }); await track.setProcessor(bgProcessor); }
  } catch (e) { bgProcessor = null; console.warn(e); toast('Background effect: ' + (e.message || e)); }
}
function renderBgPanel() {
  const opt = (id, label, inner) => `<button class="bgopt${bgChoice.id === id ? ' on' : ''}" onclick="pickBg('${id}')" title="${label}">${inner}<span>${label}</span></button>`;
  const custom = localStorage.getItem(BG_CUSTOM_KEY);
  $('bgOpts').innerHTML =
    opt('none', 'None', '<i class="bgic">⊘</i>') + opt('blur', 'Blur', '<i class="bgic blur1">◍</i>') + opt('blurmax', 'Strong blur', '<i class="bgic blur2">◍</i>') +
    BG_THEMES.map(([id, n]) => opt(id, n, `<img src="${bgUrl(id, true)}" alt="">`)).join('') +
    (custom ? opt('custom', 'Your picture', `<img src="${custom}" alt="">`) : '') +
    `<button class="bgopt" onclick="this.ownerDocument.getElementById('bgFile').click()" title="Upload a picture"><i class="bgic">＋</i><span>${custom ? 'Change picture' : 'Upload picture'}</span></button>`;
  $('bgNote').textContent = bgSupported() ? 'Only you see this panel. Effects are applied on your device.' : 'This browser cannot do background effects — try Chrome, Edge or a recent Safari.';
}
function toggleBgPanel(force) { const p = $('bgPanel'); const on = force ?? !p.classList.contains('on'); p.classList.toggle('on', on); $('bgBtn').classList.toggle('on', on || bgChoice.id !== 'none'); if (on) renderBgPanel(); }
async function pickBg(id) {
  bgChoice = { id }; localStorage.setItem(BG_KEY, JSON.stringify(bgChoice)); renderBgPanel(); $('bgBtn').classList.toggle('on', true);
  if (!room?.localParticipant.isCameraEnabled && id !== 'none') toast('Saved — it will be used when your camera is on');
  await applyBackground();
}
// Your own background picture: scaled down to 1280×720 and kept in this browser only.
function uploadBg(input) {
  const f = input.files?.[0]; input.value = ''; if (!f) return;
  if (!/^image\//.test(f.type)) return toast('Pick an image file');
  const img = new Image(), url = URL.createObjectURL(f);
  img.onload = () => {
    const W = 1280, H = 720, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
    const sc = Math.max(W / img.width, H / img.height), w = img.width * sc, h = img.height * sc; x.drawImage(img, (W - w) / 2, (H - h) / 2, w, h); URL.revokeObjectURL(url);
    try { localStorage.setItem(BG_CUSTOM_KEY, c.toDataURL('image/jpeg', 0.82)); } catch { return toast('That picture is too large to save'); }
    if (bgProcessor && bgChoice.id === 'custom') bgProcessor = null; // force reload of the new picture
    pickBg('custom');
  };
  img.onerror = () => toast('Could not read that picture'); img.src = url;
}
$('bgBtn')?.classList.toggle('on', bgChoice.id !== 'none');

// incoming
function showIncoming(d) {
  if (room || incomingCall) return; incomingCall = d;
  $('incAvatar').outerHTML = avatarHtml(d.kind === 'dm' ? d.from : d.name, d.kind === 'dm' ? d.color : undefined, { sq: d.kind === 'team', avatar: d.kind === 'dm' ? d.avatar : undefined }).replace('class="avatar', 'id="incAvatar" class="avatar');
  $('incTitle').textContent = d.kind === 'dm' ? d.from : d.name; $('incSub').textContent = d.kind === 'dm' ? (d.video === false ? 'Incoming audio call…' : 'Incoming video call…') : `${d.from} started a ${d.video === false ? 'call' : 'video call'}`;
  $('incoming').classList.add('on'); startRing(); notifyCall(d);
  setTimeout(() => { if (incomingCall === d) dismissIncoming(); }, 45000);
}
function notifyCall(d) { if (!document.hasFocus() && 'Notification' in window && Notification.permission === 'granted') try { new Notification('Incoming call', { body: d.kind === 'dm' ? d.from : `${d.from} · ${d.name}`, tag: 'call' }); } catch {} }
function dismissIncoming() { incomingCall = null; $('incoming').classList.remove('on'); stopRing(); }
async function acceptCall() { const d = incomingCall; dismissIncoming(); if (!chats.find(c => c.id === d.chatId)) await loadChats(); if (!chats.find(c => c.id === d.chatId)) chats.push({ id: d.chatId, kind: d.kind, name: d.name, members: [], guest: true }); startCall(d.chatId, false, d.video !== false); }
function declineCall() { socket.emit('call:decline', { chatId: incomingCall.chatId, toId: incomingCall.fromId }); dismissIncoming(); }
function startRing() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)(); const g = ctx.createGain(); g.gain.value = 0; g.connect(ctx.destination);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 660; o.connect(g); o.start();
    const beat = () => { const t = ctx.currentTime; g.gain.setValueAtTime(0.25, t); g.gain.setValueAtTime(0, t + 0.4); g.gain.setValueAtTime(0.25, t + 0.6); g.gain.setValueAtTime(0, t + 1.0); };
    beat(); ring = { ctx, iv: setInterval(beat, 2500) }; if (navigator.vibrate) navigator.vibrate([400, 200, 400]);
  } catch {}
}
function stopRing() { if (!ring) return; clearInterval(ring.iv); ring.ctx.close(); ring = null; }

// recording (in-browser: canvas grid + mixed audio → upload)
function setRec(on, by, remote) {
  recording = on; $('recTag').classList.toggle('hidden', !on); $('recBtn').firstChild.textContent = on ? '⏹' : '⏺'; $('recBtn').classList.toggle('d', on);
  if (by !== undefined) { const b = $('banner'); b.textContent = on ? `Recording started by ${by}. Everyone is being recorded.` : 'Recording stopped.'; b.style.display = 'block'; setTimeout(() => b.style.display = 'none', 5000); }
  if (remote) $('recBtn').disabled = on; // only the recorder can stop it
}
let recOpts = { cams: true, share: true, audio: true };
async function toggleRec() { if (recording) { try { await browserRec.stop(); } catch (e) { toast('Recording: ' + e.message); } } else $('recDlg').classList.add('on'); }
async function confirmRec() {
  recOpts = { cams: $('recCams').checked, share: $('recShare').checked, audio: $('recAudio').checked }; closeDlg('recDlg');
  if (!recOpts.cams && !recOpts.share) return toast('Pick cameras and/or shared screen to record');
  try { await browserRec.start(); } catch (e) { toast('Recording: ' + e.message); }
}
const browserRec = (() => {
  let rec, canvas, ctx, raf, audioCtx, chunks, startedAt, mime; const W = 1280, H = 720;
  function draw() {
    const all = [...$('grid').querySelectorAll('video')].filter(v => v.readyState >= 2);
    const share = recOpts.share ? all.find(v => v.closest('.tile.share')) : null; const cams = recOpts.cams ? all.filter(v => !v.closest('.tile.share')) : [];
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    const fit = (v, x, y, bw, bh) => { const ar = v.videoWidth / v.videoHeight || 4 / 3; let w = bw, h = bw / ar; if (h > bh) { h = bh; w = bh * ar; } ctx.drawImage(v, x + (bw - w) / 2, y + (bh - h) / 2, w, h); return [x + (bw - w) / 2, y + (bh - h) / 2, w, h]; };
    const label = (v, x, y, w, h) => { const lbl = v.closest('.tile')?.querySelector('.lbl')?.textContent || ''; ctx.font = '14px sans-serif'; ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.fillRect(x + 8, y + h - 30, ctx.measureText(lbl).width + 16, 22); ctx.fillStyle = '#fff'; ctx.fillText(lbl, x + 16, y + h - 14); };
    if (share) {
      const sideW = cams.length ? 280 : 0; label(share, ...fit(share, 0, 0, W - sideW, H));
      const ch = Math.min(210, H / Math.max(cams.length, 1));
      cams.forEach((v, i) => label(v, ...fit(v, W - sideW, i * ch, sideW, ch)));
    } else {
      const n = cams.length || 1, cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols), cw = W / cols, chh = H / rows;
      cams.forEach((v, i) => label(v, ...fit(v, (i % cols) * cw, Math.floor(i / cols) * chh, cw, chh)));
    }
    raf = requestAnimationFrame(draw);
  }
  function mixAudio() {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)(); const dest = audioCtx.createMediaStreamDestination();
    const add = (t) => { try { audioCtx.createMediaStreamSource(new MediaStream([t.mediaStreamTrack])).connect(dest); } catch {} };
    room.remoteParticipants.forEach(p => p.audioTrackPublications.forEach(pub => pub.track && add(pub.track)));
    room.localParticipant.audioTrackPublications.forEach(pub => pub.track && add(pub.track));
    return dest.stream.getAudioTracks();
  }
  async function start() {
    canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; ctx = canvas.getContext('2d'); draw();
    const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...(recOpts.audio ? mixAudio() : [])]);
    mime = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(m => window.MediaRecorder?.isTypeSupported(m));
    if (!mime) throw new Error('This browser cannot record. Use Chrome/Edge on a laptop.');
    chunks = []; startedAt = Date.now(); rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2_500_000 });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data); rec.start(1000);
    await sendData({ type: 'recording', state: 'started', by: me.name }); setRec(true, me.name);
  }
  async function stop() {
    await new Promise(r => { rec.onstop = r; rec.stop(); }); cancelAnimationFrame(raf); audioCtx?.close();
    await sendData({ type: 'recording', state: 'stopped' }); setRec(false);
    const blob = new Blob(chunks, { type: mime }), ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
    const name = `Akashwani-${(callChat.name || 'call').replace(/[^\w-]+/g, '_')}-${new Date(startedAt).toISOString().slice(0, 16).replace(/[T:]/g, '-')}.${ext}`;
    // Ask where it should go: this device (default) and/or the chat
    const choice = await new Promise(res => {
      const o = document.createElement('div'); o.className = 'overlay on'; o.innerHTML = `<div class="card"><h3>Recording finished</h3><div class="muted small">${(blob.size / 1e6).toFixed(1)} MB · ${fmtDur((Date.now() - startedAt) / 1000)}</div>
        <label class="chk"><input type="checkbox" id="rcDev" checked> Save to this device</label>
        <label class="chk"><input type="checkbox" id="rcChat"> Share to the chat (uploads to the server)</label>
        <div class="actions"><button class="btn ghost" id="rcDiscard">Discard</button><button class="btn" id="rcOk">Done</button></div></div>`;
      document.body.appendChild(o);
      o.querySelector('#rcOk').onclick = () => { res({ dev: o.querySelector('#rcDev').checked, chat: o.querySelector('#rcChat').checked }); o.remove(); };
      o.querySelector('#rcDiscard').onclick = () => { if (confirm('Discard this recording?')) { res(null); o.remove(); } };
    });
    if (!choice) return;
    if (choice.dev) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 10000); toast('Saved to your Downloads as ' + name); }
    if (choice.chat) {
      toast(`Uploading recording (${(blob.size / 1e6).toFixed(1)} MB)…`);
      const r = await fetch(`/api/chats/${callChat.id}/recordings?ext=${ext}&startedAt=${startedAt}`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/octet-stream', 'ngrok-skip-browser-warning': '1' }, body: blob });
      toast(r.ok ? 'Recording shared. See 🎞 Recordings.' : 'Upload failed.');
    }
  }
  return { start, stop };
})();

// ---------- recordings ----------
async function openRecordings() {
  document.body.classList.add('inchat'); $('mainEmpty').classList.add('hidden'); $('chatView').classList.add('hidden'); $('recView').classList.remove('hidden'); togglePanel(false); cur = null; renderChats();
  const recs = await api('/api/recordings');
  $('recList').innerHTML = recs.length ? recs.map(r => `
    <div class="row" onclick="play('${r.url}?token=${token}')"><div class="avatar sq" style="background:var(--navy)"><svg class="i"><use href="#i-rec"/></svg></div>
      <div class="grow"><div class="name">${esc(r.chat_name)}</div><div class="sub">${new Date(r.started).toLocaleString()} · by ${esc(r.user_name)} · ${Math.max(1, Math.round((r.ended - r.started) / 60000))} min</div></div><div class="meta">▶</div></div>`).join('')
    : '<div class="empty">No recordings yet. Start one from a call with ⏺.</div>';
}
function play(url) { $('pv').src = url; $('player').classList.add('on'); }
function closePlayer() { $('pv').pause(); $('pv').src = ''; $('player').classList.remove('on'); }

// ---------- start ----------
if (navigator.mediaDevices?.getDisplayMedia) $('shareBtn').classList.add('cap');
if (window.akashwaniApp) $('appServerBtn').classList.remove('hidden'); // running inside the iPhone/Mac app
// Stay signed in: renew the sign-in (sliding 90 days) or, if this browser lost its saved login, restore it from the session cookie.
function saveLogin(j) { token = j.token; me = j.user; localStorage.setItem('token', token); localStorage.setItem('me', JSON.stringify(me)); }
(async () => {
  const had = !!(token && me); if (had) boot();
  try {
    const r = await fetch('/auth/session', { method: 'POST', headers: { 'ngrok-skip-browser-warning': '1', ...(token ? { Authorization: 'Bearer ' + token } : {}) } });
    if (r.ok) { saveLogin(await r.json()); if (!had) boot(); }
    else if (r.status === 401 && had) logout(); // signed out from another device / password changed
  } catch {} // offline or server restarting: keep the saved login
})();
setTimeout(() => { $('splash').classList.add('off'); setTimeout(() => $('splash').remove(), 400); }, 900);
document.addEventListener('click', (e) => { if (!e.target.closest('.m')) document.querySelectorAll('.m.open').forEach(x => x.classList.remove('open')); });
