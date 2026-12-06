import {isGroupMember,hasGroupRequest} from "./data-layer.js";
import './theme.js';import {db} from './firebase.js';import {subscribeAuth,requireAuth,currentProfile,currentUser} from './auth.js';import {doc,getDoc,setDoc,updateDoc,collection,getDocs,query,where,limit,addDoc,serverTimestamp,increment} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';import {getFunctions,httpsCallable} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-functions.js';import { $, getQuery, escapeHtml, linkifyHtml, initials, toast, showModal } from './utils.js';import {uploadImage} from './services.js';
let group=null;

function renderGroupNotFound(title='Group not found',message='This community does not exist or could not be loaded.'){
 const grid=document.querySelector('[data-app-main] .content-grid')||document.querySelector('[data-app-main]');
 if(!grid)return;
 grid.innerHTML=`<section style="grid-column:1 / -1"><div class="card empty"><i data-lucide="users-round"></i><h2>${escapeHtml(title)}</h2><p class="muted">${escapeHtml(message)}</p><a class="btn primary" href="grouplist.html">Browse communities</a></div></section>`;
 window.lucide?.createIcons();
}

export async function load(){
 if(document.body.dataset.page && document.body.dataset.page!=='group')return;
 if(!document.querySelector('[data-group-name]'))return;
 const id=getQuery('id'), inviteCode=getQuery('invite');
 if(!id && !inviteCode){
  location.replace('grouplist.html');
  return;
 }
 let resolvedId=id;

 if(!db){
  renderGroupNotFound('Service unavailable','Please try again shortly.');
  return;
 }

 if(inviteCode&&!id){
  try{
   const inviteSnap=await getDoc(doc(db,'groupInvites',inviteCode));
   if(inviteSnap.exists()){
    resolvedId=inviteSnap.data().groupId;
    const memberRef=doc(db,'groupMembers',`${resolvedId}_${currentUser.uid}`);
    const already=await getDoc(memberRef);
    if(!already.exists()){
     await setDoc(memberRef,{groupId:resolvedId,uid:currentUser.uid,role:'member',joinedAt:serverTimestamp()});
     await updateDoc(doc(db,'groups',resolvedId),{memberCount:increment(1)});
     toast('Joined the group via invite link');
    }
    history.replaceState(null,'',`group.html?id=${encodeURIComponent(resolvedId)}`);
   }
  }catch(err){}
 }

 if(!resolvedId){
  renderGroupNotFound('Invalid invite link','This invite link is expired or could not be verified.');
  return;
 }

 try{
  const s=await getDoc(doc(db,'groups',resolvedId));
  if(s.exists()){
   group={id:s.id,...s.data()};
   renderGroup();
   return;
  }
  renderGroupNotFound('Group not found','This community may have been removed or is unavailable.');
 }catch(e){
  renderGroupNotFound('Could not load group',e?.message||'Please check your connection and try again.');
 }
}

async function refreshJoinButton(){
 const btn=document.querySelector('[data-group-join]');
 if(!btn||!db||!group||!currentUser)return;
 if(group.createdBy===currentUser.uid){btn.innerHTML='<i data-lucide="crown"></i>You lead this group';btn.disabled=true;btn.classList.remove('primary');window.lucide?.createIcons();return}
 try{
  const [isMember,hasRequest]=await Promise.all([isGroupMember(group.id),hasGroupRequest(group.id)]);
  if(isMember){btn.innerHTML='<i data-lucide="check"></i>Joined';btn.disabled=true;btn.classList.remove('primary')}
  else if(hasRequest){btn.innerHTML='<i data-lucide="clock"></i>Request sent';btn.disabled=true;btn.classList.remove('primary')}
  else{btn.innerHTML='<i data-lucide="user-plus"></i>Join group';btn.disabled=false;btn.classList.add('primary')}
  window.lucide?.createIcons();
 }catch(e){}
}

function renderGroup(){
 if(!group)return;
 const setText=(sel,val)=>{const el=document.querySelector(sel);if(el)el.textContent=val;};
 setText('[data-group-name]',group.name||'Community');
 setText('[data-group-category]',group.category||'Community');
 setText('[data-group-description]',group.description||'');
 setText('[data-member-count]',`${group.memberCount||0} members`);
 setText('[data-group-avatar]',initials(group.name||'C'));
 setText('[data-group-rules]',group.rules||'Be respectful and on-topic.');
 setText('[data-group-rules-aside]',group.rules||'Be respectful and on-topic.');
 const cover=document.querySelector('[data-group-cover]');
 if(cover&&group.coverURL)cover.style.backgroundImage=`url("${group.coverURL}")`,cover.style.backgroundSize='cover',cover.style.backgroundPosition='center';
 const isLeader=Boolean(db&&group.createdBy===currentUser?.uid);
 const coverLabel=document.getElementById('coverUploadLabel');if(coverLabel)coverLabel.hidden=!isLeader;
 const inviteBtn=document.querySelector('[data-group-invite]');if(inviteBtn)inviteBtn.hidden=!isLeader;
 const requestsBox=document.getElementById('leaderRequestsBox');if(requestsBox){requestsBox.hidden=!isLeader;if(isLeader)loadLeaderRequests()}
 loadGroupPosts();loadMembers();refreshJoinButton();
}

async function loadLeaderRequests(){
 const box=document.querySelector('[data-group-pending-requests]');if(!box)return;
 try{
  const snap=await getDocs(query(collection(db,'groupRequests'),where('groupId','==',group.id),where('status','==','pending'),limit(20)));
  box.innerHTML=snap.docs.length?snap.docs.map(d=>{const r=d.data();return `<div class="moderation-item"><div><strong>${escapeHtml(r.displayName||'A student')}</strong><div class="small muted">Requested to join</div></div><div class="toolbar"><button class="btn sm primary" data-approve-req="${d.id}">Approve</button><button class="btn sm" data-reject-req="${d.id}">Reject</button></div></div>`}).join(''):'<div class="empty"><h3>No pending requests</h3></div>';
  window.lucide?.createIcons();
 }catch(e){box.innerHTML=`<div class="empty"><i data-lucide="alert-triangle"></i><h3>Could not load requests</h3><p class="muted">${escapeHtml(e.message||'')}</p></div>`;window.lucide?.createIcons()}
}

async function loadGroupPosts(){const box=document.querySelector('[data-group-posts]');
 if(!box)return;
 if(!db||!group){box.innerHTML='<div class="card empty"><i data-lucide="wifi-off"></i><h3>Service unavailable</h3><p class="muted">Could not load posts right now.</p></div>';window.lucide?.createIcons();return}
 let posts=[];try{const snap=await getDocs(query(collection(db,'posts'),where('groupId','==',group.id),limit(15)));posts=snap.docs.map(d=>({id:d.id,...d.data()}))}catch{}
 if(!posts.length){box.innerHTML='<div class="card empty"><i data-lucide="message-circle"></i><h3>No posts yet</h3><p class="muted">Share the first update, question or resource with this group.</p></div>';window.lucide?.createIcons();return}
 box.innerHTML=posts.map(p=>`<article class="card post-card"><div class="post-head"><div class="avatar">${initials(p.authorName)}</div><div class="post-meta"><strong>${escapeHtml(p.authorName)}</strong><span>${escapeHtml(p.branch||'Student')} · ${p.createdAt?.toDate?p.createdAt.toDate().toLocaleString(): 'Just now'}</span></div></div><div class="post-text">${linkifyHtml(p.text)}</div><div class="post-actions"><button class="action"><i data-lucide="heart"></i>${p.likes||0}</button><button class="action"><i data-lucide="message-circle"></i>${p.comments||0}</button></div></article>`).join('');window.lucide?.createIcons()}

async function loadMembers(){
 const targets=[document.querySelector('[data-members]'),document.querySelector('[data-members-main]')].filter(Boolean);
 if(!targets.length)return;
 if(!db||!group){for(const box of targets)box.innerHTML='<div class="empty"><i data-lucide="users"></i><h3>Unavailable</h3><p>Members could not be loaded.</p></div>';window.lucide?.createIcons();return}
 try{
  const snap=await getDocs(query(collection(db,'groupMembers'),where('groupId','==',group.id),limit(50)));
  const html=snap.docs.map(d=>{const m=d.data();const label=m.uid===group.createdBy?'Leader':(m.role==='admin'?'Group leader':m.role==='moderator'?'Moderator':'Member');
   return `<div class="list-row row"><div class="avatar">${initials(m.displayName||'Student')}</div><div><strong>${escapeHtml(m.displayName||'Student')}</strong><div class="small muted">${escapeHtml(label)}</div></div></div>`}).join('')||'<div class="empty"><h3>No members listed yet</h3></div>';
  for(const box of targets)box.innerHTML=html;
 }catch{for(const box of targets)box.innerHTML='<div class="empty"><h3>Members unavailable</h3></div>'}
}

function activateGroupTab(name){
 for(const btn of document.querySelectorAll('[data-group-tabs] .tab'))btn.classList.toggle('active',btn.dataset.gtab===name);
 for(const panel of document.querySelectorAll('[data-gtab-panel]'))panel.hidden=panel.dataset.gtabPanel!==name;
}

function generateInviteCode(){
 if(crypto?.randomUUID)return crypto.randomUUID().replace(/-/g,'').slice(0,10);
 const bytes=new Uint8Array(6);
 crypto.getRandomValues(bytes);
 return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('').slice(0,10);
}

document.addEventListener('click',async e=>{
 const tabBtn=e.target.closest('[data-group-tabs] .tab');if(tabBtn){activateGroupTab(tabBtn.dataset.gtab);return}

 if(e.target.closest('[data-group-join]')){
  if(!db||!group||!currentUser)return toast('Service unavailable. Sign in to join groups.','error');
  const btn=e.target.closest('[data-group-join]');btn.disabled=true;
  try{
   if(group.privacy==='approval'){
    await addDoc(collection(db,'groupRequests'),{groupId:group.id,groupName:group.name,uid:currentUser.uid,displayName:currentProfile?.displayName||'',status:'pending',createdAt:serverTimestamp()});
    toast('Membership request sent');
   }else{
    await setDoc(doc(db,'groupMembers',`${group.id}_${currentUser.uid}`),{groupId:group.id,uid:currentUser.uid,displayName:currentProfile?.displayName||'',role:'member',joinedAt:serverTimestamp()});
    await updateDoc(doc(db,'groups',group.id),{memberCount:increment(1)});
    group.memberCount=(group.memberCount||0)+1;
    const mcEl=document.querySelector('[data-member-count]');if(mcEl)mcEl.textContent=`${group.memberCount} members`;
    toast('Joined the group');
    loadMembers();
   }
   refreshJoinButton();
  }
  catch(err){toast(err.message,'error');btn.disabled=false}
  return;
 }

 if(e.target.closest('[data-group-invite]')){
  if(!db||!group||!currentUser)return toast('Service unavailable. Cannot create invite links.','error');
  try{
   const code=generateInviteCode();
   await setDoc(doc(db,'groupInvites',code),{groupId:group.id,createdBy:currentUser.uid,createdAt:serverTimestamp()});
   const url=`${location.origin}${location.pathname.replace(/[^/]*$/,'')}group.html?invite=${code}`;
   if(navigator.share){await navigator.share({title:`Join ${group.name} on Campus Connect One`,text:'Join our group on Campus Connect One',url})}
   else{await navigator.clipboard.writeText(url);toast('Invite link copied — share it to add members instantly')}
  }catch(err){if(err?.name!=='AbortError')toast(err.message||'Could not create invite link.','error')}
  return;
 }

 if(e.target.closest('[data-group-post]')){
  if(!db||!group||!currentUser)return toast('Service unavailable. Sign in to post.','error');
  showModal('Post in '+group.name,'<form class="form" id="groupPostForm"><div class="field"><textarea id="groupPostText" rows="5" maxlength="2000" required placeholder="Share something with this group..."></textarea></div><div id="groupPostError" class="small" style="color:var(--danger)"></div><div style="text-align:right"><button class="btn primary" type="submit">Post</button></div></form>');
  window.lucide?.createIcons();
  document.getElementById('groupPostForm').addEventListener('submit',async ev=>{
   ev.preventDefault();
   const text=document.getElementById('groupPostText').value.trim();if(!text)return;
   const btn=ev.currentTarget.querySelector('button[type="submit"]');btn.disabled=true;
   try{
    await addDoc(collection(db,'posts'),{text,authorId:currentUser.uid,authorUid:currentUser.uid,authorName:currentProfile?.displayName||'Student',photoURL:currentProfile?.photoURL||'',branch:currentProfile?.branch||'',college:currentProfile?.college||'',groupId:group.id,category:'group',searchText:text.toLowerCase(),likes:0,comments:0,shares:0,saves:0,reportCount:0,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
    document.querySelector('.modal-backdrop')?.remove();
    toast('Posted to the group');
    loadGroupPosts();
   }catch(err){document.getElementById('groupPostError').textContent=err.message||'Could not post.';btn.disabled=false}
  });
  return;
 }

 const approveReq=e.target.closest('[data-approve-req]');if(approveReq){
  approveReq.disabled=true;
  try{await httpsCallable(getFunctions(),'reviewGroupRequest')({requestId:approveReq.dataset.approveReq,decision:'approved'});toast('Request approved');loadLeaderRequests();loadMembers();const s=await getDoc(doc(db,'groups',group.id));if(s.exists()){group=({id:s.id,...s.data()});const mc=document.querySelector('[data-member-count]');if(mc)mc.textContent=`${group.memberCount||0} members`}}
  catch(err){toast(err.message||'Could not approve. Is reviewGroupRequest deployed?','error');approveReq.disabled=false}
  return;
 }
 const rejectReq=e.target.closest('[data-reject-req]');if(rejectReq){
  rejectReq.disabled=true;
  try{await httpsCallable(getFunctions(),'reviewGroupRequest')({requestId:rejectReq.dataset.rejectReq,decision:'rejected'});toast('Request rejected');loadLeaderRequests()}
  catch(err){toast(err.message||'Could not reject. Is reviewGroupRequest deployed?','error');rejectReq.disabled=false}
  return;
 }
});

document.addEventListener('change',async e=>{
 if(e.target?.id!=='coverInput')return;
 const file=e.target.files?.[0];if(!file||!db||!group)return;
 try{
  toast('Uploading cover…');
  const url=await uploadImage(file,`groups/${group.id}/cover-${Date.now()}`);
  await updateDoc(doc(db,'groups',group.id),{coverURL:url});
  group.coverURL=url;
  const cover=document.querySelector('[data-group-cover]');
  if(cover){cover.style.backgroundImage=`url("${url}")`;cover.style.backgroundSize='cover';cover.style.backgroundPosition='center'}
  toast('Cover photo updated');
 }catch(err){toast(err.message||'Could not update cover photo.','error')}
});

subscribeAuth((u,p)=>{if(document.body.dataset.page && document.body.dataset.page!=='group')return;if(!requireAuth())return;load()});

export async function getMembershipState(groupId){
 const [member,request]=await Promise.all([isGroupMember(groupId),hasGroupRequest(groupId)]);
 return member?"member":request?"pending":"none";
}
