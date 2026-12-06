import {watchMyNotifications} from "./realtime.js";
import './theme.js';
import {db} from './firebase.js';
import {subscribeAuth,requireAuth,currentUser} from './auth.js';
import {getNotifications,markNotificationRead} from './services.js';
import { $, escapeHtml, timeAgo, toast } from './utils.js';

function icon(type){
  return {like:'heart',comment:'message-circle',group:'users-round',event:'calendar-days',issue:'circle-alert',system:'bell'}[type]||'bell';
}

export async function load(){
  if(document.body.dataset.page && document.body.dataset.page !== 'notifications') return;
  const box = $('#notificationList');
  if(!box) return;

  if(!db || !currentUser?.uid){
    box.innerHTML = '<div class="card empty"><i data-lucide="bell"></i><h3>All caught up</h3><p class="muted">You have no notifications right now.</p></div>';
    window.lucide?.createIcons();
    return;
  }

  let items = [];
  try{
    items = await getNotifications(currentUser.uid);
  }catch(e){
    box.innerHTML = '<div class="card empty"><i data-lucide="alert-triangle"></i><h3>Could not load notifications</h3><p class="muted">Please check your connection and try again.</p><button class="btn sm primary" id="retryNotifsBtn" type="button">Retry</button></div>';
    window.lucide?.createIcons();
    return;
  }

  if(!items.length){
    box.innerHTML = '<div class="card empty"><i data-lucide="bell"></i><h3>All caught up</h3><p class="muted">New activity from your communities and campus will appear here.</p></div>';
    window.lucide?.createIcons();
    return;
  }

  box.innerHTML = items.map(n => `<button class="notification-item ${n.read?'read':''}" data-notification="${escapeHtml(n.id)}" data-type="${escapeHtml(n.type||'')}" data-target="${escapeHtml(n.targetId||'')}">
    <span class="notif-icon"><i data-lucide="${icon(n.type)}"></i></span>
    <span class="notification-copy">
      <strong>${escapeHtml(n.title||'Campus Connect One')}</strong>
      <span>${escapeHtml(n.body||n.text||'')}</span>
      <small>${timeAgo(n.createdAt)}</small>
    </span>
    ${n.read?'':'<span class="unread-dot"></span>'}
  </button>`).join('');
  window.lucide?.createIcons();
}

document.addEventListener('click', async e => {
  if(e.target.closest('#retryNotifsBtn')){ load(); return; }
  const n = e.target.closest('[data-notification]');
  if(!n) return;
  const id = n.dataset.notification;
  n.classList.add('read');
  n.querySelector('.unread-dot')?.remove();

  if(db && currentUser?.uid && id){
    try{
      await markNotificationRead(currentUser.uid, id);
    }catch(err){
      toast(err.message || 'Could not mark notification read.', 'error');
    }
  }

  // Optional navigation to target
  const targetId = n.dataset.target;
  const type = n.dataset.type;
  if (targetId && type === 'group') {
    location.href = `group.html?id=${encodeURIComponent(targetId)}`;
  } else if (targetId && type === 'event') {
    location.href = `events.html`;
  } else if (targetId && type === 'issue') {
    location.href = `issues.html`;
  }
});

subscribeAuth((u,p)=>{if(document.body.dataset.page && document.body.dataset.page !== 'notifications') return;if(!requireAuth())return;load()});

export function startLiveNotifications(render){
  return watchMyNotifications(items=>render(items));
}
