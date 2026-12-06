// Campus Connect One - Single Page App (SPA) Router
import { resetRealtimeTitle } from './realtime.js';

export const VIEW_TEMPLATES = {
  'home.html': `
    <div class="content-grid">
      <section>
        <div class="page-head">
          <div>
            <div class="kicker">Campus overview</div>
            <h1 data-greeting>Good day</h1>
            <p class="muted" id="homeCampusSub">Here's what's happening around your campus.</p>
          </div>
        </div>
        <div class="quick-grid">
          <a class="quick-action primary" href="feed.html?compose=1">
            <i data-lucide="pen-line"></i>
            <span><strong>Share a post</strong><small>Start a discussion or update your campus.</small></span>
          </a>
          <a class="quick-action" href="issues.html?action=new">
            <i data-lucide="shield-plus"></i>
            <span><strong>Raise anonymous issue</strong><small>Your identity stays private from peers.</small></span>
          </a>
          <a class="quick-action" href="events.html">
            <i data-lucide="calendar-days"></i>
            <span><strong>Campus events</strong><small>Discover upcoming sessions and RSVP.</small></span>
          </a>
          <a class="quick-action" href="grouplist.html">
            <i data-lucide="users-round"></i>
            <span><strong>Explore groups</strong><small>Find clubs, study circles &amp; teams.</small></span>
          </a>
        </div>
        <div id="homeNudgeSlot"></div>
        <div class="mobile-event-preview" data-home-event-mobile></div>
        <div data-home-content>
          <div class="stack" style="margin-top:16px">
            <div class="skeleton" style="height:120px"></div>
            <div class="skeleton" style="height:170px"></div>
          </div>
        </div>
      </section>
      <aside class="desktop-aside">
        <div class="card">
          <div class="section-title" style="margin-top:0">
            <h2>Upcoming</h2>
            <a class="muted-link small" href="events.html">See all</a>
          </div>
          <div data-event-list class="stack"></div>
        </div>
        <div class="card pulse-card" style="margin-top:14px;overflow:hidden">
          <div class="kicker">Campus pulse</div>
          <h3 style="margin-bottom:12px">Weekly activity trends</h3>
          <div id="campusPulseChart" style="width:100%;height:180px;position:relative">
            <div class="skeleton" style="height:100%;border-radius:8px"></div>
          </div>
        </div>
        <div class="card" style="margin-top:14px">
          <div class="kicker">Anonymous reporting</div>
          <h3>Spotted a problem?</h3>
          <p class="small muted">Report campus concerns — your identity stays private.</p>
          <a class="btn sm" href="issues.html">Raise an issue</a>
        </div>
      </aside>
    </div>
  `,

  'feed.html': `
    <div class="content-grid">
      <section>
        <div class="page-head">
          <div>
            <div class="kicker">Community pulse</div>
            <h1>Campus Feed</h1>
            <p class="muted">What students are talking about right now.</p>
          </div>
          <button type="button" class="btn primary" data-create-post><i data-lucide="pen-line"></i>Create post</button>
        </div>
        <div class="card feed-toolbar" style="display:flex;justify-content:space-between;align-items:center;padding:12px 16px;margin-bottom:14px">
          <div class="tabs" style="display:flex;gap:8px">
            <button type="button" class="tab active" data-feed-tab="For You">For You</button>
            <button type="button" class="tab" data-feed-tab="My campus">My campus</button>
            <button type="button" class="tab" data-feed-tab="Latest">Latest</button>
          </div>
          <div style="display:flex;align-items:center;gap:12px">
            <span class="small muted hide-mobile"><i data-lucide="sparkles"></i> Personalized</span>
            <button type="button" class="btn icon ghost sm" id="refreshFeedBtn" title="Refresh Feed"><i data-lucide="refresh-cw"></i></button>
          </div>
        </div>
        <div class="mobile-event-preview" data-feed-event-mobile></div>
        <div class="stack" data-feed>
          <div class="card empty">
            <div class="btn-spinner"></div>
            <h3>Loading campus feed…</h3>
            <p class="muted">Connecting to Campus Connect One network</p>
          </div>
        </div>
        <button type="button" class="btn" id="loadMoreFeed" style="width:100%;margin-top:14px">Load more</button>
      </section>
      <aside class="desktop-aside">
        <div class="card" style="margin-bottom:14px">
          <div class="section-title" style="margin-top:0">
            <div>
              <div class="kicker">Campus calendar</div>
              <h3 style="margin:2px 0 0">Upcoming events</h3>
            </div>
            <a class="muted-link small" href="events.html">See all</a>
          </div>
          <div data-feed-event-list class="stack">
            <div class="skeleton" style="height:74px"></div>
            <div class="skeleton" style="height:74px"></div>
          </div>
        </div>
        <div class="card">
          <div class="kicker">Discover</div>
          <h3>Trending communities</h3>
          <div class="link-grid">
            <a href="grouplist.html">Campus Coders <i data-lucide="arrow-right"></i></a>
            <a href="grouplist.html">Placement Prep <i data-lucide="arrow-right"></i></a>
            <a href="grouplist.html">Music Society <i data-lucide="arrow-right"></i></a>
          </div>
        </div>
        <div class="card" style="margin-top:14px">
          <div class="kicker">Community note</div>
          <p class="small muted">A good feed is useful, diverse and respectful. You can report content anytime.</p>
          <a class="btn sm" href="report.html">Report content</a>
        </div>
      </aside>
    </div>
  `,

  'grouplist.html': `
    <div class="content-grid no-aside">
      <section>
        <div class="page-head">
          <div>
            <div class="kicker">Communities</div>
            <h1>Find your people.</h1>
            <p class="muted">Discover student groups built around interests, goals and campus life.</p>
          </div>
          <button type="button" class="btn primary" data-create-group><i data-lucide="plus"></i>Create group</button>
        </div>
        <div class="search-card">
          <i data-lucide="search"></i>
          <input id="groupSearch" autocomplete="off" placeholder="Search groups, interests or topics..." aria-label="Search groups">
        </div>
        <div class="chips" style="margin:14px 0">
          <button type="button" class="chip active" data-category="All">All</button>
          <button type="button" class="chip" data-category="Coding">Coding</button>
          <button type="button" class="chip" data-category="Placement">Placement</button>
          <button type="button" class="chip" data-category="Study">Study</button>
          <button type="button" class="chip" data-category="Music">Music</button>
          <button type="button" class="chip" data-category="Sports">Sports</button>
          <button type="button" class="chip" data-category="Gaming">Gaming</button>
          <button type="button" class="chip" data-category="Clubs">Clubs</button>
          <button type="button" class="chip" data-category="Department">Departments</button>
        </div>
        <div class="split section-title">
          <div>
            <h2>Discover communities</h2>
            <span class="small muted" data-group-count></span>
          </div>
        </div>
        <div class="grid grid-3" data-groups>
          <div class="skeleton" style="height:310px"></div>
          <div class="skeleton" style="height:310px"></div>
          <div class="skeleton" style="height:310px"></div>
        </div>
      </section>
    </div>
  `,

  'group.html': `
    <div class="content-grid">
      <section>
        <div class="group-hero card">
          <div class="group-hero-cover" data-group-cover>
            <label class="cover-label" id="coverUploadLabel" hidden>
              <input id="coverInput" type="file" accept="image/*" hidden>
              <span class="btn sm ghost" style="background:rgba(0,0,0,.45);color:#fff"><i data-lucide="camera"></i>Change cover</span>
            </label>
          </div>
          <div class="group-hero-body">
            <div class="group-avatar large" data-group-avatar>CC</div>
            <div class="split" style="align-items:flex-end;gap:12px;flex-wrap:wrap">
              <div>
                <div class="kicker" data-group-category>Community</div>
                <h1 data-group-name>Community</h1>
                <p class="muted" data-group-description></p>
                <div class="small muted" data-member-count></div>
              </div>
              <div class="toolbar">
                <button type="button" class="btn" data-group-invite hidden><i data-lucide="link"></i>Invite</button>
                <button type="button" class="btn" data-group-manage hidden><i data-lucide="settings"></i>Manage</button>
                <button type="button" class="btn primary" data-group-join><i data-lucide="user-plus"></i>Join group</button>
              </div>
            </div>
          </div>
        </div>
        <div class="tabs card-tabs" data-group-tabs>
          <button type="button" class="tab active" data-gtab="chat">Chat</button>
          <button type="button" class="tab" data-gtab="discussion">Discussion</button>
          <button type="button" class="tab" data-gtab="members">Members</button>
          <button type="button" class="tab" data-gtab="about">About</button>
        </div>
        <div data-gtab-panel="chat">
          <div id="pinnedMessageBar" hidden></div>
          <div class="chat-window" id="chatWindow">
            <div class="skeleton" style="height:200px"></div>
          </div>
          <form id="chatForm" class="chat-composer">
            <input id="chatInput" maxlength="2000" autocomplete="off" placeholder="Message this group...">
            <button type="submit" class="btn icon primary" aria-label="Send"><i data-lucide="send"></i></button>
          </form>
          <label class="row small muted" id="broadcastOption" hidden style="gap:6px;margin-top:6px">
            <input type="checkbox" id="broadcastCheck"> Send as announcement to all members (notifies everyone)
          </label>
        </div>
        <div data-gtab-panel="discussion" hidden>
          <div class="section-title">
            <h2>Discussion</h2>
            <button type="button" class="btn sm" data-group-post><i data-lucide="pen-line"></i>Post</button>
          </div>
          <div class="stack" data-group-posts>
            <div class="skeleton" style="height:180px"></div>
          </div>
        </div>
        <div data-gtab-panel="members" hidden>
          <div id="leaderRequestsBox" hidden>
            <div class="section-title"><h2>Pending requests</h2></div>
            <div class="stack" data-group-pending-requests></div>
          </div>
          <div class="section-title"><h2>Members</h2></div>
          <div class="stack" data-members-main></div>
        </div>
        <div data-gtab-panel="about" hidden>
          <div class="card">
            <div class="kicker">Community rules</div>
            <h3>Keep it useful.</h3>
            <p class="small muted" data-group-rules>Be useful, respectful and on-topic.</p>
          </div>
        </div>
      </section>
      <aside class="desktop-aside">
        <div class="card">
          <div class="kicker">Community rules</div>
          <h3>Keep it useful.</h3>
          <p class="small muted" data-group-rules-aside>Be useful, respectful and on-topic.</p>
        </div>
        <div class="card" style="margin-top:14px">
          <div class="kicker">Members</div>
          <div class="stack" data-members></div>
        </div>
      </aside>
    </div>
  `,

  'events.html': `
    <div class="content-grid no-aside">
      <section>
        <div class="page-head">
          <div>
            <div class="kicker">Campus calendar</div>
            <h1>What's happening?</h1>
            <p class="muted">Discover workshops, clubs, competitions and campus moments.</p>
          </div>
          <div class="toolbar">
            <button type="button" class="btn primary" id="proposeEventBtn"><i data-lucide="calendar-plus"></i>Propose an event</button>
          </div>
        </div>
        <div class="split" style="margin-bottom:14px;flex-wrap:wrap;gap:10px">
          <div class="chips">
            <button type="button" class="chip active" data-event-filter="upcoming">Upcoming</button>
            <button type="button" class="chip" data-event-filter="past">Past events</button>
            <button type="button" class="chip" data-event-filter="mine">My proposals</button>
          </div>
        </div>
        <div class="stack" id="eventList">
          <div class="skeleton" style="height:180px"></div>
          <div class="skeleton" style="height:180px"></div>
        </div>
      </section>
    </div>
  `,

  'issues.html': `
    <div class="content-grid">
      <section>
        <div class="issue-hero">
          <div class="eyebrow">CAMPUS ISSUE HUB</div>
          <div class="issue-hero-layout">
            <div>
              <h2>Something on campus needs fixing?</h2>
              <p class="muted">Raise a concern. Your identity stays private from the public community.</p>
              <button type="button" class="btn primary" data-raise-issue><i data-lucide="shield-plus"></i>Raise an anonymous issue</button>
            </div>
          </div>
        </div>
        <div class="section-title">
          <div>
            <div class="kicker">Community reports</div>
            <h2>Campus issues</h2>
          </div>
        </div>
        <div class="issue-filter-row">
          <div class="chips">
            <button type="button" class="chip issue-filter active" data-status="All">All</button>
            <button type="button" class="chip issue-filter" data-status="Open">Open</button>
            <button type="button" class="chip issue-filter" data-status="Under Review">Under Review</button>
            <button type="button" class="chip issue-filter" data-status="In Progress">In Progress</button>
            <button type="button" class="chip issue-filter" data-status="Resolved">Resolved</button>
          </div>
          <div class="issue-search">
            <i data-lucide="search"></i>
            <input id="issueSearch" autocomplete="off" placeholder="Search issues...">
          </div>
          <select id="issueCategory">
            <option>All</option><option>Classroom</option><option>Faculty</option><option>Hostel</option><option>Library</option>
            <option>Wi-Fi</option><option>Infrastructure</option><option>Transport</option><option>Safety</option><option>Canteen</option><option>Academic</option>
          </select>
        </div>
        <div class="stack" style="margin-top:14px" data-issues>
          <div class="skeleton" style="height:220px"></div>
          <div class="skeleton" style="height:220px"></div>
        </div>
      </section>
      <aside class="desktop-aside">
        <div class="card">
          <div class="kicker">Privacy by design</div>
          <h2>Anonymous means anonymous.</h2>
          <p class="muted small">The public issue feed never requests private author metadata.</p>
          <div class="danger-box small">Avoid putting your own name or identifying details inside the issue description.</div>
        </div>
      </aside>
    </div>
  `,

  'notifications.html': `
    <div class="content-grid no-aside">
      <section>
        <div class="page-head">
          <div>
            <div class="kicker">Stay in the loop</div>
            <h1>Notifications</h1>
            <p class="muted">Updates from your communities and Campus Connect One.</p>
          </div>
          <div class="toolbar">
            <button type="button" class="btn sm" id="markAllReadBtn">Mark all read</button>
            <button type="button" class="btn sm ghost" id="clearReadBtn">Clear read</button>
          </div>
        </div>
        <div class="card notification-tabs">
          <button type="button" class="tab active" data-ntab="All">All</button>
          <button type="button" class="tab" data-ntab="Mentions">Mentions</button>
          <button type="button" class="tab" data-ntab="Groups">Groups</button>
          <button type="button" class="tab" data-ntab="System">System</button>
        </div>
        <div class="notification-list" id="notificationList">
          <div class="skeleton" style="height:80px"></div>
          <div class="skeleton" style="height:80px"></div>
        </div>
        <div id="loadMoreNotifsWrap" hidden style="margin-top:14px">
          <button type="button" class="btn sm" id="loadMoreNotifsBtn" style="width:100%">Load more</button>
        </div>
      </section>
    </div>
  `,

  'profile.html': `
    <div class="content-grid">
      <section>
        <div class="surface" style="overflow:hidden">
          <div class="profile-cover"></div>
          <div class="profile-main">
            <div class="row" style="align-items:flex-end;flex-wrap:wrap;gap:12px">
              <div class="avatar profile-avatar-lg" data-profile-avatar>CC</div>
              <div style="padding-bottom:2px;min-width:0;flex:1">
                <h1 style="margin:0" data-profile-name>Student</h1>
                <div class="muted small" data-profile-academic>Student</div>
                <div class="muted small" id="profileCollege"></div>
                <div class="muted small" id="profileSection"></div>
                <div class="muted small" id="profileEmailRow" hidden></div>
              </div>
              <button type="button" class="btn" data-edit-profile style="margin-left:auto"><i data-lucide="pencil"></i>Edit profile</button>
            </div>
            <p class="muted" data-profile-bio style="margin-bottom:0"></p>
            <div id="profileLinksRow" class="toolbar" style="margin-top:10px" hidden></div>
          </div>
        </div>
        <div class="profile-stat-grid">
          <div class="stat"><span class="muted small">Posts</span><strong data-stat-posts>—</strong></div>
          <div class="stat"><span class="muted small">Groups</span><strong data-stat-groups>—</strong></div>
          <div class="stat" data-stat-saved-wrap><span class="muted small">Saved</span><strong data-stat-saved>—</strong></div>
        </div>
        <div class="card profile-logout-card" style="margin-top:14px;display:flex;align-items:center;justify-content:space-between">
          <div>
            <strong>Session &amp; Account</strong>
            <div class="small muted">Sign out of Campus Connect One on this device</div>
          </div>
          <button type="button" class="btn danger sm" data-logout><i data-lucide="log-out"></i>Log out</button>
        </div>
        <div class="card-tabs" data-profile-tabs style="margin-top:14px">
          <button type="button" class="tab active" data-ptab="posts">Posts</button>
          <button type="button" class="tab" data-ptab="groups">Groups</button>
          <button type="button" class="tab" data-ptab="saved">Saved</button>
          <button type="button" class="tab" data-ptab="events">Events</button>
        </div>
        <div data-ptab-panel="posts" class="stack"><div class="skeleton" style="height:100px"></div></div>
        <div data-ptab-panel="groups" class="stack" hidden><div class="skeleton" style="height:100px"></div></div>
        <div data-ptab-panel="saved" class="stack" hidden><div class="skeleton" style="height:100px"></div></div>
        <div data-ptab-panel="events" class="stack" hidden><div class="skeleton" style="height:100px"></div></div>
      </section>
      <aside class="desktop-aside" id="profileAside">
        <div class="card" data-own-settings-card>
          <div class="section-title" style="margin-top:0"><h2>Settings</h2></div>
          <div class="settings-list">
            <a href="settings.html"><i data-lucide="bell"></i><span>Push &amp; Quiet hours</span></a>
            <a href="settings.html"><i data-lucide="lock"></i><span>Privacy</span></a>
            <a href="saved.html"><i data-lucide="bookmark"></i><span>Saved posts</span></a>
            <button type="button" data-logout><i data-lucide="log-out"></i><span>Log out</span></button>
          </div>
        </div>
        <div class="card" style="margin-top:14px">
          <div class="kicker">Appearance</div>
          <h3>Theme</h3>
          <div class="toolbar">
            <button type="button" class="btn sm" data-theme-choice="system">System</button>
            <button type="button" class="btn sm" data-theme-choice="light">Light</button>
            <button type="button" class="btn sm" data-theme-choice="dark">Dark</button>
          </div>
        </div>
      </aside>
    </div>
  `,

  'saved.html': `
    <div class="content-grid no-aside">
      <section>
        <div class="page-head">
          <div>
            <div class="kicker">Bookmarks</div>
            <h1>Saved Posts</h1>
            <p class="muted">Access and review all discussions and updates you've bookmarked.</p>
          </div>
        </div>
        <div class="stack" id="savedPostsList">
          <div class="skeleton" style="height:100px"></div>
          <div class="skeleton" style="height:100px"></div>
        </div>
      </section>
    </div>
  `,

  'settings.html': `
    <div class="content-grid no-aside">
      <section class="narrow-content">
        <div class="page-head">
          <div>
            <div class="kicker">Preferences</div>
            <h1>Settings</h1>
            <p class="muted">Configure push notifications, quiet hours, privacy and app preferences.</p>
          </div>
        </div>
        <div class="card" style="margin-bottom:16px">
          <div class="split" style="align-items:flex-start;gap:12px">
            <div>
              <div class="kicker">Device alerts</div>
              <h3 style="margin:2px 0 4px">Push notifications</h3>
              <p class="small muted" id="pushStatusHelp" style="margin:0">Checking device notification status…</p>
            </div>
            <span class="badge" id="pushStatusBadge">Checking…</span>
          </div>
          <div class="toolbar" style="margin-top:14px">
            <button type="button" class="btn primary sm" id="enablePushBtn" hidden><i data-lucide="bell-ring"></i>Enable push notifications</button>
            <button type="button" class="btn sm" id="disablePushBtn" hidden><i data-lucide="bell-off"></i>Disable on this device</button>
            <button type="button" class="btn sm ghost" id="testPushBtn" disabled><i data-lucide="send"></i>Send test notification</button>
          </div>
        </div>
        <div class="card">
          <form id="settingsForm" class="stack" style="gap:16px">
            <div>
              <h3 style="margin:0 0 10px">Privacy</h3>
              <div class="field">
                <label for="profileVisibility">Profile visibility</label>
                <select id="profileVisibility">
                  <option value="campus">Campus</option>
                  <option value="private">Private</option>
                </select>
              </div>
              <label class="check-row" style="margin-top:10px"><input type="checkbox" id="showEmail"> Show email on profile</label>
            </div>
            <div>
              <h3 style="margin:0 0 10px">Notification categories</h3>
              <div class="stack" style="gap:8px">
                <label class="check-row"><input type="checkbox" id="likes"> Post reactions</label>
                <label class="check-row"><input type="checkbox" id="comments"> Comments &amp; replies</label>
                <label class="check-row"><input type="checkbox" id="groups"> Groups &amp; announcements</label>
                <label class="check-row"><input type="checkbox" id="events"> Campus events</label>
                <label class="check-row"><input type="checkbox" id="system"> System &amp; platform alerts</label>
                <label class="check-row"><input type="checkbox" id="notifSound"> Subtle chime while app is open</label>
              </div>
            </div>
            <div>
              <h3 style="margin:0 0 8px">Quiet hours</h3>
              <label class="check-row"><input type="checkbox" id="quietHoursEnabled"> Pause non-urgent push notifications overnight</label>
              <div class="grid grid-2" id="quietHoursFields" hidden style="margin-top:10px">
                <div class="field"><label for="quietStart">Start time</label><input type="time" id="quietStart" value="22:00"></div>
                <div class="field"><label for="quietEnd">End time</label><input type="time" id="quietEnd" value="07:00"></div>
              </div>
            </div>
            <div>
              <h3 style="margin:0 0 6px">App &amp; install prompts</h3>
              <p class="small muted" style="margin:0 0 8px">Reset install or notification prompts on this browser.</p>
              <button type="button" class="btn sm" id="resetPWA">Reset prompts</button>
            </div>
            <div class="split" style="margin-top:4px">
              <p id="status" class="small muted" style="margin:0"></p>
              <button type="submit" class="btn primary">Save settings</button>
            </div>
          </form>
        </div>
      </section>
    </div>
  `,

  'contact.html': `
    <div class="content-grid no-aside">
      <div class="contact-container" style="max-width:860px;margin:0 auto;padding-block:16px 40px">
        <div class="page-head" style="margin-bottom:24px">
          <div>
            <div class="kicker">SUPPORT &amp; CAMPUS COMMUNITY</div>
            <h1 style="margin:4px 0 8px">Get in Touch</h1>
            <p class="muted" style="max-width:540px;line-height:1.6;margin:0">
              We're here to help the campus community. Reach out for platform support, bug reports, or student organization partnerships.
            </p>
          </div>
          <a href="mailto:support@campusconnectone.online" class="badge primary" style="padding:10px 18px;font-weight:700;display:inline-flex;align-items:center;gap:10px;text-decoration:none;border-radius:12px">
            <i data-lucide="mail"></i><span>support@campusconnectone.online</span>
          </a>
        </div>
        <div id="contactFormContainer">
          <div class="card" style="padding:32px">
            <form id="contactForm" class="form" style="gap:22px" novalidate>
              <div class="grid grid-2">
                <div class="field">
                  <label for="contactName">Full Name <span style="color:var(--danger)">*</span></label>
                  <input type="text" id="contactName" name="name" required placeholder="e.g. Rahul Sharma" autocomplete="name">
                </div>
                <div class="field">
                  <label for="contactEmail">Student Email <span style="color:var(--danger)">*</span></label>
                  <input type="email" id="contactEmail" name="email" required placeholder="name@college.edu" autocomplete="email">
                </div>
              </div>
              <div class="field">
                <label for="contactCategory">Subject / Category <span style="color:var(--danger)">*</span></label>
                <select id="contactCategory" name="category" required>
                  <option value="Technical Issue">Technical Issue</option>
                  <option value="Campus Community">Campus Community</option>
                  <option value="Bug Report">Bug Report</option>
                  <option value="General Inquiry">General Inquiry</option>
                  <option value="Partnership">Partnership</option>
                </select>
              </div>
              <div class="field">
                <label for="contactMessage"><span>Message <span style="color:var(--danger)">*</span></span> <span class="hint" id="messageCharCount">Min 10 characters</span></label>
                <textarea id="contactMessage" name="message" required minlength="10" rows="5" placeholder="Please describe how we can help you with detail..."></textarea>
              </div>
              <div class="split" style="margin-top:8px;flex-wrap:wrap;gap:14px">
                <span class="small muted"><i data-lucide="info" style="width:16px;height:16px;vertical-align:middle;display:inline-block"></i> Forwards directly to <strong>support@campusconnectone.online</strong></span>
                <button type="submit" class="btn primary" id="contactSubmitBtn"><i data-lucide="send"></i><span>Send Message</span></button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  `
};

const PAGE_TITLES = {
  'home.html': 'Home · Campus Connect One',
  'feed.html': 'Campus Feed · Campus Connect One',
  'grouplist.html': 'Student Groups & Communities · Campus Connect One',
  'group.html': 'Community Group · Campus Connect One',
  'events.html': 'Campus Events & Activities · Campus Connect One',
  'issues.html': 'Campus Issues & Anonymous Reporting · Campus Connect One',
  'notifications.html': 'Notifications · Campus Connect One',
  'profile.html': 'Student Profile · Campus Connect One',
  'settings.html': 'Settings · Campus Connect One',
  'saved.html': 'Saved Posts · Campus Connect One',
  'contact.html': 'Contact Us · Campus Connect One'
};

const SCROLL_MEMORY = new Map();
const LOADED_CONTROLLERS = new Map();
let currentActivePage = 'home.html';
let isNavigating = false;

const CONTROLLERS = {
  'home.html': async () => {
    const m = await import('./home.js');
    LOADED_CONTROLLERS.set('home.html', [m]);
    m.load?.({ force: true });
  },
  'feed.html': async () => {
    const m = await import('./feed.js');
    LOADED_CONTROLLERS.set('feed.html', [m]);
    m.loadPosts?.({ force: true });
  },
  'grouplist.html': async () => {
    const m = await import('./groups.js');
    LOADED_CONTROLLERS.set('grouplist.html', [m]);
    m.load?.();
  },
  'group.html': async () => {
    const [m, chat] = await Promise.all([import('./group.js'), import('./group-chat.js')]);
    LOADED_CONTROLLERS.set('group.html', [m, chat]);
    m.load?.();
    chat.start?.();
  },
  'events.html': async () => {
    const m = await import('./events.js');
    LOADED_CONTROLLERS.set('events.html', [m]);
    m.load?.({ force: true });
  },
  'issues.html': async () => {
    const m = await import('./issues.js');
    LOADED_CONTROLLERS.set('issues.html', [m]);
    m.load?.({ force: true });
  },
  'notifications.html': async () => {
    const m = await import('./notifications.js');
    LOADED_CONTROLLERS.set('notifications.html', [m]);
    m.load?.();
  },
  'profile.html': async () => {
    const m = await import('./profile.js');
    LOADED_CONTROLLERS.set('profile.html', [m]);
    m.load?.();
  },
  'settings.html': async () => {
    const m = await import('./settings-page.js');
    LOADED_CONTROLLERS.set('settings.html', [m]);
    m.load?.();
  },
  'contact.html': async () => {
    const m = await import('./contact.js');
    LOADED_CONTROLLERS.set('contact.html', [m]);
    m.initContactForm?.();
  },
  'saved.html': async () => {
    try {
      const { getSavedPosts } = await import('./data-layer.js');
      const { linkifyHtml, timeAgo, escapeHtml } = await import('./utils.js');
      const box = document.getElementById('savedPostsList');
      if (!box) return;
      const posts = await getSavedPosts();
      if (!posts || !posts.length) {
        box.innerHTML = `<div class="card empty" style="text-align:center;padding:40px 16px">
          <i data-lucide="bookmark"></i>
          <h3>No saved posts</h3>
          <p class="muted">When you see something helpful in your feed, tap "Save" to keep it here.</p>
          <a class="btn primary sm" href="feed.html" style="margin-top:12px">Explore feed</a>
        </div>`;
      } else {
        box.innerHTML = posts.map((p) => `
          <article class="card post-card" data-post-id="${escapeHtml(p.id)}">
            <div class="split" style="margin-bottom:8px">
              <span class="badge primary">${escapeHtml(p.branch || p.college || 'Campus')}</span>
              <span class="small muted">${timeAgo(p.createdAt)}</span>
            </div>
            <div class="post-text">${linkifyHtml(p.text || '')}</div>
            ${p.imageURL ? `<img class="post-media" src="${escapeHtml(p.imageURL)}" alt="Post image" style="border-radius:12px;margin-top:8px;max-height:260px;object-fit:cover">` : ''}
            <div class="toolbar" style="margin-top:12px;justify-content:space-between">
              <span class="small muted">${Number(p.likes || 0)} likes · ${Number(p.comments || 0)} comments</span>
              <a class="btn sm" href="feed.html?post=${encodeURIComponent(p.id)}">Open discussion</a>
            </div>
          </article>
        `).join('');
      }
      window.lucide?.createIcons({ root: box });
    } catch (e) {
      console.warn('Saved posts load notice:', e);
    }
  }
};

function normalizePageName(urlStr) {
  try {
    const url = new URL(urlStr, window.location.href);
    const path = url.pathname.split('/').pop() || 'home.html';
    const page = path.endsWith('.html') ? path : (path ? `${path}.html` : 'home.html');
    return page === '' ? 'home.html' : page;
  } catch {
    return 'home.html';
  }
}

function updateActiveNav(pageName) {
  const mapKey = (s) => s.replace('.html', '').replace('grouplist', 'groups').replace('hackthons-portal', 'hackathons').replace('hackthons', 'hackathons');
  const pageKey = mapKey(pageName);
  const isMatch = (key) => pageKey === key || (key === 'groups' && pageKey === 'group');

  document.querySelectorAll('.side-nav .nav-item').forEach((el) => {
    const href = el.getAttribute('href') || '';
    el.classList.toggle('active', isMatch(mapKey(href)));
  });

  document.querySelectorAll('.bottom-nav a').forEach((el) => {
    const href = el.getAttribute('href') || '';
    el.classList.toggle('active', isMatch(mapKey(href)));
  });
}

export async function navigateTo(urlStr, pushHistory = true) {
  if (isNavigating) return;

  const targetUrl = new URL(urlStr, window.location.href);
  const targetPage = normalizePageName(urlStr);

  const EXTERNAL_PAGES = [
    'index.html', 'login.html', 'onboarding.html', 'about.html', 'privacy.html',
    'terms.html', 'safety.html', 'institutional.html', 'student-life.html',
    'admin.html', 'report.html',
    'hackathons.html', 'hackthons.html', 'hackthons-portal.html',
    'hackthons-admin.html', 'login-hackthons.html', 'hackathon.html', 'hackathon-certificate.html'
  ];
  if (EXTERNAL_PAGES.includes(targetPage) || targetUrl.origin !== window.location.origin) {
    window.location.href = urlStr;
    return;
  }

  const slot = document.querySelector('[data-shell-slot]');
  if (!slot) {
    window.location.href = urlStr;
    return;
  }

  isNavigating = true;

  try {
    SCROLL_MEMORY.set(currentActivePage, window.scrollY);

    // Unmount previous view's listeners/observers cleanly
    const prevMods = LOADED_CONTROLLERS.get(currentActivePage) || [];
    for (const mod of prevMods) {
      if (typeof mod?.unmount === 'function') {
        try { mod.unmount(); } catch {}
      }
    }

    let template = VIEW_TEMPLATES[targetPage];
    if (!template) {
      try {
        const resp = await fetch(targetUrl.pathname, { credentials: 'same-origin' });
        if (resp.ok) {
          const text = await resp.text();
          const doc = new DOMParser().parseFromString(text, 'text/html');
          const extracted = doc.querySelector('[data-app-main]') || doc.querySelector('main');
          if (extracted) {
            template = extracted.innerHTML;
            VIEW_TEMPLATES[targetPage] = template;
          }
        }
      } catch {}
    }

    if (!template) {
      window.location.href = urlStr;
      return;
    }

    if (pushHistory) {
      history.pushState({ page: targetPage }, '', targetUrl.pathname + targetUrl.search);
    }

    document.title = PAGE_TITLES[targetPage] || 'Campus Connect One';
    resetRealtimeTitle();
    const pageKey = targetPage.replace('.html', '').replace('grouplist', 'groups');
    document.body.dataset.page = pageKey;
    currentActivePage = targetPage;

    updateActiveNav(targetPage);

    slot.innerHTML = template;
    slot.classList.remove('spa-view-enter');
    void slot.offsetWidth;
    slot.classList.add('spa-view-enter');

    window.lucide?.createIcons({ root: slot });

    const savedScroll = SCROLL_MEMORY.get(targetPage);
    if (savedScroll !== undefined && targetPage === 'feed.html') {
      window.scrollTo({ top: savedScroll, behavior: 'instant' });
    } else {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }

    const controller = CONTROLLERS[targetPage];
    if (controller) {
      controller().catch((err) => console.warn(`[SPA Controller] ${targetPage} load warning:`, err));
    }
  } catch (err) {
    console.warn('[SPA Navigation] Error during transition, fallback to link:', err);
    window.location.href = urlStr;
  } finally {
    isNavigating = false;
  }
}

export function initSPARouter() {
  if (window.__spaRouterInitialized) return;
  window.__spaRouterInitialized = true;

  currentActivePage = normalizePageName(window.location.href);
  updateActiveNav(currentActivePage);

  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const link = e.target.closest('a[href]');
    if (!link) return;
    const href = link.getAttribute('href');
    if (!href || href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
    if (link.hasAttribute('download') || link.getAttribute('target') === '_blank') return;

    try {
      const url = new URL(href, window.location.href);
      if (url.origin !== window.location.origin) return;
      const pageName = normalizePageName(url.pathname);
      if (pageName in VIEW_TEMPLATES) {
        e.preventDefault();
        navigateTo(href, true);
      }
    } catch {}
  });

  window.addEventListener('popstate', () => {
    navigateTo(window.location.href, false);
  });
}
