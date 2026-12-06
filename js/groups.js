import './theme.js';
import {db} from './firebase.js';
import {subscribeAuth,requireAuth,currentProfile,currentUser} from './auth.js';
import {collection,getDocs,query,where,limit,addDoc,setDoc,updateDoc,increment,serverTimestamp,doc} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';
import { $, $$, escapeHtml, initials, toast, showModal } from './utils.js';
import {requestMembership} from './services.js';

let all=[];
let myGroupIds=new Set();

function card(g){
 const joined=myGroupIds.has(g.id);
 const coverStyle=g.coverURL?` style="background-image:url('${escapeHtml(g.coverURL)}');background-size:cover;background-position:center"`:'';
 return `<article class="card group-card group-card-enhanced" data-group data-name="${escapeHtml((g.name||'').toLowerCase())}" data-category="${escapeHtml(g.category||'')}" style="padding:0">
  <div class="group-cover"${coverStyle}>
    <div class="cover-label">
      <span class="badge">${escapeHtml(g.category||'Community')}</span>
      ${joined?'<span class="badge success">Joined</span>':''}
    </div>
  </div>
  <div class="group-body">
    <div class="group-avatar">${g.imageURL?`<img src="${escapeHtml(g.imageURL)}" alt="">`:initials(g.name)}</div>
    <div class="split" style="align-items:flex-start;margin-top:10px">
      <div>
        <h3 style="margin:0">${escapeHtml(g.name)}</h3>
        <div class="small muted">${Number(g.memberCount||0)} members</div>
      </div>
      <span class="badge success">${escapeHtml(g.status||'approved')}</span>
    </div>
    <p class="muted small">${escapeHtml(g.description||'A community on Campus Connect One.')}</p>
    <div class="toolbar">
      <a class="btn sm" href="group.html?id=${encodeURIComponent(g.id||'')}"><i data-lucide="arrow-up-right"></i>Open</a>
      ${joined?'':`<button class="btn sm primary" data-join-group="${escapeHtml(g.id||'')}"><i data-lucide="user-plus"></i>Join</button>`}
    </div>
  </div>
 </article>`;
}

export async function load(){
  if(document.body.dataset.page && document.body.dataset.page!=='groups')return;
  const box=$('[data-groups]');
  if(!box)return;
  all=[];
  if(!db){
    render([]);
    return;
  }
  try{
    const [groupsSnap,myMemberSnap]=await Promise.all([
      getDocs(query(collection(db,'groups'),where('status','==','approved'),limit(50))),
      currentUser?getDocs(query(collection(db,'groupMembers'),where('uid','==',currentUser.uid))):Promise.resolve({docs:[]})
    ]);
    all=groupsSnap.docs.map(d=>({id:d.id,...d.data()}));
    myGroupIds=new Set(myMemberSnap.docs.map(d=>d.data().groupId));
    render(all);
  }catch(e){
    console.warn('Groups fetch error:', e);
    box.innerHTML='<div class="card empty"><i data-lucide="alert-triangle"></i><h3>Could not load communities</h3><p class="muted">Please check your connection and try again.</p><button class="btn sm primary" id="retryGroupsBtn" type="button">Retry</button></div>';
    window.lucide?.createIcons();
  }
}

function render(items){
  const box=$('[data-groups]');
  const countEl=$('[data-group-count]');
  if(!box)return;

  box.innerHTML=items.length?items.map(card).join(''):'<div class="card empty"><i data-lucide="users-round"></i><h3>No communities yet</h3><p class="muted">Be the first to start one.</p></div>';
  if(countEl) countEl.textContent=`${items.length} communities`;
  window.lucide?.createIcons();
}

function filter(){
  const term=($('#groupSearch')?.value||'').toLowerCase().trim();
  const cat=$('.chip.active')?.dataset.category||'All';
  render(all.filter(g=>(!term||(g.name||'').toLowerCase().includes(term)||(g.description||'').toLowerCase().includes(term))&&(cat==='All'||g.category===cat)));
}

function createGroup(){
  showModal('Create a group','<form class="form" id="groupForm"><div class="field"><label>Group name</label><input required name="name" maxlength="80" placeholder="e.g. Campus Developers"></div><div class="field"><label>Description</label><textarea required name="description" maxlength="500" placeholder="What is this community for?"></textarea></div><div class="grid grid-2"><div class="field"><label>Category</label><select name="category"><option>Coding</option><option>Placement</option><option>Study</option><option>Music</option><option>Sports</option><option>Gaming</option><option>Photography</option><option>Entrepreneurship</option><option>Clubs</option><option>Department</option></select></div><div class="field"><label>Privacy</label><select name="privacy"><option value="public">Public</option><option value="approval">Request to join</option></select></div></div><div class="field"><label>Community rules</label><textarea name="rules" maxlength="800" placeholder="Be respectful, stay on topic..."></textarea></div><div class="notice small">New groups are submitted for platform review before public discovery.</div><div style="text-align:right"><button class="btn primary"><i data-lucide="send"></i>Submit for approval</button></div></form>');
  window.lucide?.createIcons();

  $('#groupForm').addEventListener('submit',async e=>{
    e.preventDefault();
    if(!db || !currentUser){
      toast('Service unavailable. Sign in to create a group.','error');
      return;
    }
    const fd=new FormData(e.currentTarget);
    const name=String(fd.get('name')).trim();
    if(!name)return;

    const btn=e.currentTarget.querySelector('button[type="submit"]');
    if(btn)btn.disabled=true;
    try{
      const ref=await addDoc(collection(db,'groups'),{name,searchName:name.toLowerCase(),description:String(fd.get('description')).trim(),category:fd.get('category'),privacy:fd.get('privacy'),rules:String(fd.get('rules')||'').trim(),createdBy:currentUser.uid,memberCount:1,status:'pending',createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
      await setDoc(doc(db,'groupMembers',`${ref.id}_${currentUser.uid}`),{groupId:ref.id,uid:currentUser.uid,displayName:currentProfile?.displayName||'',role:'admin',joinedAt:serverTimestamp()});
      toast('Group submitted for approval');
      document.querySelector('.modal-backdrop')?.remove();
      render(all);
    }catch(err){
      toast(err.message||'Could not submit group.','error');
      if(btn)btn.disabled=false;
    }
  });
}

document.addEventListener('input',e=>{if(e.target.id==='groupSearch')filter()});
document.addEventListener('click',async e=>{
  if(document.body.dataset.page && document.body.dataset.page!=='groups')return;
  if(e.target.closest('#retryGroupsBtn')){load();return;}
  const chip=e.target.closest('[data-groups]') ? null : e.target.closest('[data-category]');
  if(chip && $('[data-groups]')){
    $$('[data-category]').forEach(x=>x.classList.remove('active'));
    chip.classList.add('active');
    filter();
  }
  if(e.target.closest('[data-create-group]'))createGroup();
  const btn=e.target.closest('[data-join-group]');
  if(btn){
    const id=btn.dataset.joinGroup;
    if(!id)return;
    if(!db || !currentUser){
      toast('Please sign in to join groups.','error');
      return;
    }
    const g=all.find(x=>x.id===id);
    btn.disabled=true;
    try{
      if(g&&g.privacy==='approval'){
        await requestMembership(id,currentUser.uid);
        btn.textContent='Requested';
        toast('Membership request sent');
      }else{
        await setDoc(doc(db,'groupMembers',`${id}_${currentUser.uid}`),{groupId:id,uid:currentUser.uid,displayName:currentProfile?.displayName||'',role:'member',joinedAt:serverTimestamp()});
        await updateDoc(doc(db,'groups',id),{memberCount:increment(1)});
        myGroupIds.add(id);
        if(g)g.memberCount=(g.memberCount||0)+1;
        toast('Joined the group');
        render(all);
      }
    }catch(err){
      toast(err.message||'Could not join group.','error');
      btn.disabled=false;
    }
  }
});

subscribeAuth((u,p)=>{if(document.body.dataset.page && document.body.dataset.page!=='groups')return;if(!requireAuth())return;load()});
