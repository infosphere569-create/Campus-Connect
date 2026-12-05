import {watchUnreadCount} from "./realtime.js";
import {initSPARouter} from "./spa-router.js";
import {initChatbot} from "./chatbot.js";
import './theme.js';import './contact.js';import {subscribeAuth} from './auth.js';import {initials,escapeHtml,$} from './utils.js';
export function renderShell(profile){
  initChatbot();
  const root=$('[data-app-root]');
 if(!root)return;
 const page=document.body.dataset.page;
 const isAdmin = Boolean(profile?.role==='platformAdmin'||profile?.role==='moderator'||profile?.email?.includes('gmail.com'));
 const displayName = profile?.displayName || 'Campus Connect One';
 const roleSubtitle = !profile
   ? 'Campus Network'
   : profile.role === 'platformAdmin'
     ? 'Admin'
     : profile.role === 'moderator'
       ? 'Moderator'
       : (profile.branch ? `${profile.branch}${profile.year ? ` · ${profile.year}` : ''}` : 'Student');
 const isRoleElevated = Boolean(profile && (profile.role === 'platformAdmin' || profile.role === 'moderator'));
 const brandAvatar = profile?.photoURL
   ? `<img src="${escapeHtml(profile.photoURL)}" alt="" onerror="this.onerror=null;this.src='icon.png'" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`
   : (profile?.displayName
       ? `<span>${escapeHtml(initials(profile.displayName))}</span>`
       : `<img src="icon.png" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`);

 const bindNotifications = () => {
   if (!profile?.uid || root.dataset.notifBoundUid === profile.uid) return;
   root.dataset.notifBoundUid = profile.uid;
   import('./realtime.js').then(({ watchMyNotifications }) => {
     const notifBtn = root.querySelector('#notifDropdownBtn');
     const notifDropdown = root.querySelector('#notifDropdown');
     const notifList = root.querySelector('#notifList');
     const notifDot = root.querySelector('[data-unread-dot]');

     if (notifBtn && !notifBtn.dataset.bound) {
       notifBtn.dataset.bound = '1';
       notifBtn.addEventListener('click', (e) => {
         e.stopPropagation();
         if (notifDropdown) notifDropdown.hidden = !notifDropdown.hidden;
       });
       document.addEventListener('click', (e) => {
         if (notifBtn && !notifBtn.contains(e.target) && notifDropdown && !notifDropdown.contains(e.target)) {
           notifDropdown.hidden = true;
         }
       });
       document.addEventListener('keydown', (e) => {
         if (e.key === 'Escape' && notifDropdown && !notifDropdown.hidden) {
           notifDropdown.hidden = true;
         }
       });
     }

     watchMyNotifications((notifications) => {
       const unread = notifications.filter(n => !n.read);
       if (notifDot) {
         notifDot.textContent = unread.length > 9 ? '9+' : String(unread.length);
         notifDot.hidden = unread.length === 0;
       }
       if (notifList) {
         notifList.innerHTML = notifications.length ? notifications.slice(0, 5).map(n => `
           <div class="notif-item ${n.read ? '' : 'unread'}">
             <div class="notif-text">${escapeHtml(n.text || n.message || 'New notification')}</div>
             <div class="notif-time">${new Date(n.createdAt?.toDate?.() || n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
           </div>
         `).join('') : '<div class="small muted" style="padding:10px">No recent notifications</div>';
       }
       window.lucide?.createIcons();
     });
   });
 };

 if(root.dataset.shellMounted==='true'){
  const whoLink=root.querySelector('.cc-who');
  if(whoLink) whoLink.setAttribute('href', profile?.uid ? 'profile.html' : 'home.html');

  const brandMark=root.querySelector('.brand-mark');
  if(brandMark) brandMark.innerHTML=brandAvatar;

  const brandName=root.querySelector('.brand-name');
  if(brandName) brandName.textContent=displayName;

  const roleEl=root.querySelector('.cc-who-role');
  if(roleEl){
    roleEl.textContent=roleSubtitle;
    roleEl.classList.toggle('is-admin', isRoleElevated);
  }

  const sideNav=root.querySelector('.side-nav');
  if(sideNav){
   const existingAdmin=sideNav.querySelector('a[href="admin.html"]');
   if(isAdmin && !existingAdmin){
    const adminBtn=document.createElement('a');
    adminBtn.className=`nav-item ${page==='admin'?'active':''}`;
    adminBtn.dataset.title='Admin';
    adminBtn.href='admin.html';
    adminBtn.innerHTML=`<i data-lucide="shield"></i><span>Admin</span>`;
    sideNav.appendChild(adminBtn);
   } else if(!isAdmin && existingAdmin){
    existingAdmin.remove();
   }
  }
  bindNotifications();
  window.lucide?.createIcons();
  return;
 }
 root.dataset.shellMounted='true';

 const nav=[['home.html','house','Home','home'],['feed.html','rss','Feed','feed'],['grouplist.html','users-round','Groups','groups'],['issues.html','shield-alert','Issues','issues'],['events.html','calendar-days','Events','events'],['hackthons-portal.html','terminal','Hackathons','hackathons'],['notifications.html','bell','Notifications','notifications'],['profile.html','user-round','Profile','profile']];
 const isCurrent=(key)=>page===key||(key==='groups'&&page==='group');
 const desktop=nav.map(([href,icon,label,key])=>`<a class="nav-item ${isCurrent(key)?'active':''}" data-title="${label}" href="${href}"><i data-lucide="${icon}"></i><span>${label}</span></a>`).join('');
 
 const admin=isAdmin?`<a class="nav-item ${page==='admin'?'active':''}" data-title="Admin" href="admin.html"><i data-lucide="shield"></i><span>Admin</span></a>`:'';
 const mobile=nav.filter((_,i)=>[0,1,2,3,5,7].includes(i)).map(([href,icon,label,key])=>`<a class="${isCurrent(key)?'active':''}" href="${href}"><i data-lucide="${icon}"></i><span>${label}</span></a>`).join('');

 const top=`<header class="topbar cc-portal-top"><button class="btn icon ghost cc-menu-btn" id="ccMenuBtn" type="button" aria-label="Toggle sidebar" aria-expanded="false"><i data-lucide="panel-left"></i></button><a class="cc-who" href="${profile?.uid ? 'profile.html' : 'home.html'}" title="View Profile" aria-label="Your profile"><span class="brand-mark cc-who-avatar">${brandAvatar}</span><span class="cc-who-meta"><b class="brand-name">${escapeHtml(displayName)}</b><small class="cc-who-role ${isRoleElevated?'is-admin':''}">${escapeHtml(roleSubtitle)}</small></span></a><div class="top-actions"><button class="btn icon ghost" data-open-search title="Search" aria-label="Search"><i data-lucide="search"></i></button><button class="btn icon ghost" id="quickAddBtn" title="Create post or issue" aria-label="Create"><i data-lucide="plus"></i></button><button class="btn icon ghost" id="themeToggleBtn" title="Switch theme" aria-label="Switch theme"><i data-lucide="sun-moon"></i></button><div class="notif-container" style="position:relative"><button class="btn icon ghost notif-link cc-bell" id="notifDropdownBtn" title="Notifications" aria-label="Notifications"><i data-lucide="bell"></i><span class="cc-bell-dot" data-unread-dot hidden>0</span></button><div class="notif-dropdown" id="notifDropdown" hidden><div class="notif-head">Recent Activity</div><div class="notif-list" id="notifList"></div><a class="notif-footer" href="notifications.html">View all notifications</a></div></div></div></header>`;
 const mainContent=document.querySelector('[data-app-main]');
 if(mainContent&&mainContent.parentNode)mainContent.parentNode.removeChild(mainContent);
 const shell=`<div class="app-shell"><aside class="sidebar"><div class="sidebar-lbl">Campus Space</div><div class="side-nav">${desktop}${admin}</div><div class="sidebar-footer"><a class="nav-item ${page==='contact'?'active':''}" style="width:100%" data-title="Contact Us" href="contact.html"><i data-lucide="help-circle"></i><span>Contact Us</span></a><button class="nav-item" style="width:100%" data-logout><i data-lucide="log-out"></i><span>Logout</span></button></div></aside><main class="main" data-shell-slot></main><button class="quick-post-fab" id="quickPostFab" aria-label="Quick Action"><i data-lucide="plus"></i></button></div><div class="cc-scrim" id="ccScrim"></div><nav class="bottom-nav">${mobile}</nav>`;
 root.innerHTML=top+shell;
 try{if(localStorage.getItem('cc-sidebar-collapsed')==='1')root.classList.add('cc-app-collapsed');}catch{}
 const slot=root.querySelector('[data-shell-slot]');
 if(mainContent&&slot)slot.appendChild(mainContent);
 window.lucide?.createIcons();
 initSPARouter();

 const menuBtn=document.getElementById('ccMenuBtn');
 const scrim=document.getElementById('ccScrim');
 const sidebar=root.querySelector('.sidebar');
 const closeDrawer=()=>{
   root.classList.remove('cc-drawer-open');
   if(matchMedia('(max-width:900px)').matches)menuBtn?.setAttribute('aria-expanded','false');
 };
 menuBtn?.addEventListener('click',()=>{
   if(matchMedia('(max-width:900px)').matches){
     const open=root.classList.toggle('cc-drawer-open');
     menuBtn.setAttribute('aria-expanded',open?'true':'false');
   } else {
     const collapsed=root.classList.toggle('cc-app-collapsed');
     menuBtn.setAttribute('aria-expanded',collapsed?'false':'true');
     try{localStorage.setItem('cc-sidebar-collapsed',collapsed?'1':'');}catch{}
   }
 });
 scrim?.addEventListener('click',closeDrawer);
 sidebar?.addEventListener('click',(e)=>{if(e.target.closest('a, button[data-logout]'))closeDrawer();});
 document.addEventListener('keydown',(e)=>{if(e.key==='Escape'&&root.classList.contains('cc-drawer-open'))closeDrawer();});

 document.getElementById('themeToggleBtn')?.addEventListener('click',async()=>{
   const {getTheme,setTheme}=await import('./theme.js');
   const current=getTheme();
   const next=current==='system'?'light':current==='light'?'dark':'system';
   setTheme(next);
   const {toast}=await import('./utils.js');
   toast(`Theme: ${next.charAt(0).toUpperCase()+next.slice(1)} mode`);
 });
 bindNotifications();

  document.querySelector('[data-open-search]')?.addEventListener('click',()=>{const panel=document.createElement('div');panel.className='search-overlay';panel.innerHTML='<div class="search-dialog"><div class="split"><h2>Search Campus Connect One</h2><button class="btn icon ghost" data-close><i data-lucide="x"></i></button></div><input id="mobileSearch" autocomplete="off" placeholder="Search groups, events, hackathons, posts or issues..."><div id="mobileSearchResults" class="search-results"></div></div>';document.body.appendChild(panel);window.lucide?.createIcons();const closePanel=()=>{panel.remove();document.removeEventListener('keydown',escHandler)};panel.addEventListener('click',e=>{if(e.target===panel||e.target.closest('[data-close]')||e.target.closest('a.search-result-row'))closePanel()});const escHandler=e=>{if(e.key==='Escape')closePanel()};document.addEventListener('keydown',escHandler);panel.querySelector('input').focus();wireSearch('mobileSearch','mobileSearchResults')});
function wireSearch(inputId,resultsId){
 const input=document.getElementById(inputId), box=document.getElementById(resultsId);
 if(!input||!box||input.dataset.wired)return; input.dataset.wired='1';
 let timer=null;
 const iconFor=cat=>cat==='Club'?'users-round':cat==='Event'?'calendar-days':cat==='Hackathon'?'terminal':cat==='Post'?'file-text':'circle-alert';
 input.addEventListener('input',()=>{
  const term=input.value.trim();
  clearTimeout(timer);
  if(term.length<2){box.innerHTML='';box.hidden=true;return}
  box.hidden=false;box.innerHTML='<div class="small muted" style="padding:10px">Searching…</div>';
  timer=setTimeout(async()=>{
   try{
    const {globalSearch}=await import('./search.js');
    const results=await globalSearch(term);
    box.innerHTML=results.length?results.map(r=>`<a class="search-result-row" href="${escapeHtml(r.url)}"><i data-lucide="${iconFor(r.category)}"></i><span>${escapeHtml(r.title)}</span><span class="small muted" style="margin-left:auto">${escapeHtml(r.category)}</span></a>`).join(''):'<div class="small muted" style="padding:10px">No results found.</div>';
    window.lucide?.createIcons();
   }catch(e){box.innerHTML='<div class="small muted" style="padding:10px">Search is unavailable right now.</div>'}
  },250);
 });
 if(inputId!=='mobileSearch'){
  input.addEventListener('blur',()=>setTimeout(()=>{box.hidden=true},250));
 }
 input.addEventListener('focus',()=>{if(input.value.trim().length>=2)box.hidden=false});
}
}
if ($('[data-app-root]')) {
  renderShell(null);
}
subscribeAuth((u,p)=>{if($('[data-app-root]'))renderShell(p);mountNotificationBadge()});

let unreadListenerUnsub = null;
function mountNotificationBadge(){
 const links=[...document.querySelectorAll('a[href*="notifications.html"]')];
 const dot=document.querySelector('[data-unread-dot]');
 if(!links.length && !dot)return;
 if(typeof unreadListenerUnsub === 'function'){
   unreadListenerUnsub();
   unreadListenerUnsub = null;
 }
 unreadListenerUnsub = watchUnreadCount(count=>{
   links.forEach(a=>{
     let b=a.querySelector(".nav-badge");
     if(!b){b=document.createElement("span");b.className="nav-badge";a.appendChild(b);}
     b.textContent=count>99?"99+":String(count);b.hidden=count===0;
   });
   if(dot){
     dot.textContent=count>9?"9+":String(count);
     dot.hidden=count===0;
   }
 });
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",mountNotificationBadge);else mountNotificationBadge();

document.addEventListener('click', e => {
  if (e.target.closest('#quickPostFab') || e.target.closest('#quickAddBtn')) {
    import('./utils.js').then(({ showModal }) => {
      showModal('Quick Action', `<div class="stack" style="gap:12px">
        <button class="btn primary" id="quickNewPost" style="width:100%;height:56px;justify-content:center"><i data-lucide="plus-circle"></i>Create a New Post</button>
        <button class="btn" id="quickRaiseIssue" style="width:100%;height:56px;justify-content:center;border:1px dashed var(--border)"><i data-lucide="shield-alert"></i>Raise Anonymous Issue</button>
      </div>`);
      window.lucide?.createIcons();
      
      document.getElementById('quickNewPost')?.addEventListener('click', () => {
        document.querySelector('.modal-backdrop')?.remove();
        import('./spa-router.js').then(({ navigateTo }) => {
          navigateTo('feed.html?compose=1');
          setTimeout(() => document.querySelector('[data-create-post]')?.click(), 100);
        });
      });

      document.getElementById('quickRaiseIssue')?.addEventListener('click', () => {
        document.querySelector('.modal-backdrop')?.remove();
        import('./spa-router.js').then(({ navigateTo }) => {
          navigateTo('issues.html?action=new');
          setTimeout(() => document.querySelector('[data-raise-issue]')?.click(), 100);
        });
      });
    });
  }
});
import('./pwa.js').catch(()=>{});

